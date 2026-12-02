import { sql } from 'kysely'
import { inHousehold, type Db, type Tx } from '../db/db.js'
import { isLanguage } from '../domain/language.js'
import { numericToCents, toCents } from '../domain/money.js'
import { buildSummary, comparedPeriod, dueSummary, SUMMARY_ATTEMPTS, summaryQuestions, type SummaryKind, type SummaryPeriod } from '../domain/summaryEmail.js'
import type { Caller } from './caller.js'
import { listCaps } from './caps.js'
import type { Mailer } from './households.js'
import { listQuestions } from './questions.js'
import { getSummary } from './summary.js'

// The weekly and monthly summary emails (VISION.md §4.C, "Summary emails"), sent by the scheduler.

interface Member { user_id: string; household_id: string; timezone: string; weekly: boolean; monthly: boolean }

export function unsubscribeUrl(publicUrl: string, token: string, kind: SummaryKind): string {
  return `${publicUrl.replace(/\/$/, '')}/unsubscribe/${token}/${kind}`
}

// Sends every summary that is due and not yet handled. One member's failure doesn't stop the others.
export async function sendDueSummaries(db: Db, mailer: Mailer, publicUrl: string, now = new Date()): Promise<{ sent: number; failed: unknown[] }> {
  const members = await sql<Member>`select * from kept_summary_members()`.execute(db)
  let sent = 0
  const failed: unknown[] = []
  for (const member of members.rows) {
    for (const kind of ['week', 'month'] as const) {
      if (!(kind === 'week' ? member.weekly : member.monthly)) continue
      try {
        const period = dueSummary(kind, member.timezone, now)
        if (period && (await sendSummary(db, mailer, publicUrl, member, period, now))) sent++
      } catch (error) {
        failed.push(error)
      }
    }
  }
  return { sent, failed }
}

// The period is claimed and committed before the email goes out, so a send is never repeated, and no transaction stays
// open while Resend answers. A failed send is marked failed and claimed again on the next run while still due, up to SUMMARY_ATTEMPTS sends.
async function sendSummary(db: Db, mailer: Mailer, publicUrl: string, member: Member, period: SummaryPeriod, now: Date): Promise<boolean> {
  const claimed = await inHousehold(db, member.household_id, (tx) => claimSummary(tx, publicUrl, member, period, now))
  if (!claimed) return false
  const mark = (status: 'sent' | 'failed') => inHousehold(db, member.household_id, (tx) => tx.updateTable('summary_emails').set({ status })
    .where('user_id', '=', member.user_id).where('kind', '=', period.kind).where('period', '=', period.key).execute())
  try {
    await mailer.sendSummary(claimed)
  } catch (error) {
    await mark('failed')
    throw error
  }
  await mark('sent')
  return true
}

// What to send, with the period recorded as sending; null when it was handled already or has nothing to tell.
// One statement claims the period: a second run at the same time waits on the row's lock, then finds it taken.
async function claimSummary(tx: Tx, publicUrl: string, member: Member, period: SummaryPeriod, now: Date): Promise<Parameters<Mailer['sendSummary']>[0] | null> {
  const userId = member.user_id
  const claim = await tx.insertInto('summary_emails')
    .values({ household_id: member.household_id, user_id: userId, kind: period.kind, period: period.key, status: 'sending' })
    .onConflict((oc) => oc.columns(['user_id', 'kind', 'period'])
      .doUpdateSet((eb) => ({ status: 'sending', attempts: eb('summary_emails.attempts', '+', 1) }))
      .where('summary_emails.status', '=', 'failed')
      .where('summary_emails.attempts', '<', SUMMARY_ATTEMPTS))
    .returning('status')
    .executeTakeFirst()
  if (!claim) return null
  const user = await tx
    .selectFrom('users')
    .innerJoin('households', 'households.id', 'users.household_id')
    .select(['users.id', 'users.household_id', 'users.name', 'users.email', 'users.role', 'users.language', 'users.unsubscribe_token', 'households.timezone', 'households.currency'])
    .where('users.id', '=', userId)
    .executeTakeFirstOrThrow()
  const caller: Caller = { user_id: user.id, household_id: user.household_id, role: user.role, name: user.name, timezone: user.timezone, currency: user.currency, client_id: null }
  const compared = comparedPeriod(period)
  const byCategory = (p: SummaryPeriod) => getSummary(tx, caller, { from: p.from, to: p.to, group_by: 'category', period: 'total', scope: 'me' }, now)
  const current = await byCategory(period)
  const before = compared && await byCategory(compared)
  const purchases = await tx.selectFrom('transactions').select((eb) => eb.fn.countAll<string>().as('n'))
    .where('spent_by', '=', userId).where('date', '>=', period.from).where('date', '<=', period.to).executeTakeFirstOrThrow()
  const recurring = await tx
    .selectFrom('transactions')
    .leftJoin('categories', 'categories.id', 'transactions.main_category_id')
    .select(['transactions.merchant', 'categories.path', 'transactions.amount', 'transactions.date'])
    .where('transactions.spent_by', '=', userId)
    .where('transactions.repeat_id', 'is not', null)
    .where('transactions.date', '>=', period.from)
    .where('transactions.date', '<=', period.to)
    .execute()
  const caps = await listCaps(tx, caller, now, period.to, period.to)
  const summary = buildSummary({
    period,
    purchases: Number(purchases.n),
    categories: current.totals.map((row) => ({ key: row.key, amount: toCents(row.amount) })),
    previous: before && before.totals.filter((row) => !row.key.includes('/')).reduce((sum, row) => sum + toCents(row.amount), 0),
    recurring: recurring.map((r) => ({ merchant: r.merchant ?? r.path ?? '', amount: numericToCents(r.amount), date: r.date })),
    questions: summaryQuestions((await listQuestions(tx, caller, now)).map((q) => q.kind)),
    caps: caps.map((c) => ({ name: (c.category ?? c.cost_center)!, amount: toCents(c.amount), spent: toCents(c.spent), period: c.period })),
  })
  if (!summary) {
    await tx.updateTable('summary_emails').set({ status: 'empty' }).where('user_id', '=', userId).where('kind', '=', period.kind).where('period', '=', period.key).execute()
    return null
  }
  return {
    to: user.email,
    key: `summary/${userId}/${period.kind}/${period.key}`,
    summary,
    currency: user.currency,
    links: { app: `${publicUrl.replace(/\/$/, '')}/app`, unsubscribe: unsubscribeUrl(publicUrl, user.unsubscribe_token, period.kind) },
    language: isLanguage(user.language) ? user.language : 'en',
  }
}

export type Unsubscribe = 'week' | 'month' | 'all'

// The signed-out unsubscribe link: with `kind`, turns that summary off; without, only reads. Null for an unknown token.
export async function unsubscribe(db: Db, token: string, kind: Unsubscribe | null): Promise<{ language: string | null; weekly: boolean; monthly: boolean } | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) return null
  const rows = await sql<{ language: string | null; weekly: boolean; monthly: boolean }>`select * from kept_unsubscribe(${token}::uuid, ${kind})`.execute(db)
  return rows.rows[0] ?? null
}
