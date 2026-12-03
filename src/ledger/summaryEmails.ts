import { sql } from 'kysely'
import { inHousehold, type Db, type Tx } from '../db/db.js'
import { isLanguage } from '../domain/language.js'
import { numericToCents, toCents } from '../domain/money.js'
import { buildSummary, comparedPeriod, memberSummaries, nextSendAt, SUMMARY_ATTEMPTS, SUMMARY_CONCURRENCY, SUMMARY_STALE_MS, summaryQuestions, type SummaryKind, type SummaryPeriod } from '../domain/summaryEmail.js'
import { yearEmail } from '../domain/yearReview.js'
import type { Caller } from './caller.js'
import { listCaps } from './caps.js'
import { MailRateLimited, type Mailer, type SummarySend, type YearReviewSend } from './households.js'
import { listQuestions } from './questions.js'
import { getSummary } from './summary.js'
import { getYearReview, listReviews } from './yearReview.js'

// The weekly and monthly summary emails and the year in review (VISION.md §4.C, "Summary emails", "Year in review"),
// sent by the scheduler.

interface Member { user_id: string; household_id: string; timezone: string; weekly: boolean; monthly: boolean; yearly: boolean }

export function unsubscribeUrl(publicUrl: string, token: string, kind: SummaryKind): string {
  return `${publicUrl.replace(/\/$/, '')}/unsubscribe/${token}/${kind}`
}

// Sends every summary that is due and not yet handled, SUMMARY_CONCURRENCY at a time. One member's failure, a bad time
// zone included, doesn't stop the others. Once `stop` aborts, nothing more is claimed and the sends in flight finish.
export async function sendDueSummaries(db: Db, mailer: Mailer, publicUrl: string, now = new Date(), stop?: AbortSignal): Promise<{ sent: number; failed: unknown[] }> {
  const members = await sql<Member>`select * from kept_summary_members()`.execute(db)
  const failed: unknown[] = []
  const jobs = members.rows.flatMap((member) => {
    try {
      return memberSummaries(member, now).map((period) => ({ member, period }))
    } catch (error) {
      failed.push(error)
      return []
    }
  })
  // Each send takes the next slot before it waits for it, so the workers together keep to SUMMARY_SENDS_PER_SECOND.
  let slot: number | null = null
  const pace = async () => {
    slot = nextSendAt(slot, Date.now())
    const wait = slot - Date.now()
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  }
  let sent = 0
  let next = 0
  const worker = async () => {
    while (next < jobs.length && !stop?.aborted) {
      const { member, period } = jobs[next++]!
      try {
        if (await sendSummary(db, mailer, publicUrl, member, period, now, pace)) sent++
      } catch (error) {
        failed.push(error)
      }
    }
  }
  await Promise.all(Array.from({ length: SUMMARY_CONCURRENCY }, worker))
  return { sent, failed }
}

// The period is claimed and committed before the email goes out, and no transaction stays open while Resend answers. A
// failed send, or one left `sending` past SUMMARY_STALE_MS, is claimed again while still due (reclaimable). A send Resend
// turned away for going too fast gives its attempt back.
async function sendSummary(db: Db, mailer: Mailer, publicUrl: string, member: Member, period: SummaryPeriod, now: Date, pace: () => Promise<void>): Promise<boolean> {
  const claimed = await inHousehold(db, member.household_id, (tx) => claimSummary(tx, publicUrl, member, period, now))
  if (!claimed) return false
  const mark = (status: 'sent' | 'failed', attemptBack = false) => inHousehold(db, member.household_id, (tx) => tx.updateTable('summary_emails')
    .set((eb) => ({ status, ...(attemptBack && { attempts: eb('attempts', '-', 1) }) }))
    .where('user_id', '=', member.user_id).where('kind', '=', period.kind).where('period', '=', period.key).execute())
  try {
    await pace()
    await ('review' in claimed ? mailer.sendYearReview(claimed) : mailer.sendSummary(claimed))
  } catch (error) {
    await mark('failed', error instanceof MailRateLimited)
    throw error
  }
  await mark('sent')
  return true
}

// What to send, with the period recorded as sending; null when it was handled already or has nothing to tell.
// One statement claims the period: a second run at the same time waits on the row's lock, then finds it taken.
// A retry sends what the first claim built, so Resend meets the idempotency key with the same body every time: it
// returns the first answer when that one was delivered, and sends this one when it wasn't.
async function claimSummary(tx: Tx, publicUrl: string, member: Member, period: SummaryPeriod, now: Date): Promise<SummarySend | YearReviewSend | null> {
  const userId = member.user_id
  const claim = await tx.insertInto('summary_emails')
    .values({ household_id: member.household_id, user_id: userId, kind: period.kind, period: period.key, status: 'sending', claimed_at: now })
    .onConflict((oc) => oc.columns(['user_id', 'kind', 'period'])
      .doUpdateSet((eb) => ({ status: 'sending', attempts: eb('summary_emails.attempts', '+', 1), claimed_at: now }))
      .where('summary_emails.attempts', '<', SUMMARY_ATTEMPTS)
      .where((eb) => eb.or([
        eb('summary_emails.status', '=', 'failed'),
        eb.and([eb('summary_emails.status', '=', 'sending'), eb('summary_emails.claimed_at', '<', new Date(now.getTime() - SUMMARY_STALE_MS))]),
      ])))
    .returning('payload')
    .executeTakeFirst()
  if (!claim) return null
  if (claim.payload) return claim.payload as unknown as SummarySend | YearReviewSend
  const user = await tx
    .selectFrom('users')
    .innerJoin('households', 'households.id', 'users.household_id')
    .select(['users.id', 'users.household_id', 'users.name', 'users.email', 'users.role', 'users.language', 'users.unsubscribe_token', 'households.timezone', 'households.currency'])
    .where('users.id', '=', userId)
    .executeTakeFirstOrThrow()
  const caller: Caller = { user_id: user.id, household_id: user.household_id, role: user.role, name: user.name, timezone: user.timezone, currency: user.currency, client_id: null }
  const row = tx.updateTable('summary_emails').where('user_id', '=', userId).where('kind', '=', period.kind).where('period', '=', period.key)
  const base = {
    to: user.email,
    key: `summary/${userId}/${period.kind}/${period.key}`,
    currency: user.currency,
    links: { app: `${publicUrl.replace(/\/$/, '')}/app`, unsubscribe: unsubscribeUrl(publicUrl, user.unsubscribe_token, period.kind) },
    language: isLanguage(user.language) ? user.language : 'en' as const,
  }
  if (period.kind === 'year') {
    const year = Number(period.key)
    if (!(await listReviews(tx, caller, now)).includes(year)) {
      await row.set({ status: 'empty' }).execute()
      return null
    }
    const send: YearReviewSend = { ...base, review: yearEmail(await getYearReview(tx, caller, year, now)) }
    await row.set({ payload: JSON.stringify(send) }).execute()
    return send
  }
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
    await row.set({ status: 'empty' }).execute()
    return null
  }
  const send: SummarySend = { ...base, summary }
  await row.set({ payload: JSON.stringify(send) }).execute()
  return send
}

export type Unsubscribe = SummaryKind | 'all'
export interface Subscriber { language: string | null; weekly: boolean; monthly: boolean; yearly: boolean }

// The signed-out unsubscribe link: with `kind`, turns that email off; without, only reads. Null for an unknown token.
export async function unsubscribe(db: Db, token: string, kind: Unsubscribe | null): Promise<Subscriber | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) return null
  const rows = await sql<Subscriber>`select * from kept_unsubscribe(${token}::uuid, ${kind})`.execute(db)
  return rows.rows[0] ?? null
}
