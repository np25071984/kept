import { sql } from 'kysely'
import type { Tx } from '../db/db.js'
import { computeCoverage, type CoverageTransaction } from '../domain/coverage.js'
import { todayIn } from '../domain/dates.js'
import { numericToCents } from '../domain/money.js'
import { buildReview, openReviewYear, reviewYears, type YearReview } from '../domain/yearReview.js'
import type { Caller } from './caller.js'
import { notFound } from './errors.js'
import { loadLines } from './lines.js'
import { watchedGroups } from './watches.js'

// The year in review (VISION.md §4.C, "Year in review"): the caller's own purchases only, private ones included.

// The caller's open review: the year just ended, during the review's days, when the caller has enough of it. Empty
// otherwise. Nothing is stored for a review, so closing it takes nothing away from the purchases it was built from.
export async function listReviews(tx: Tx, caller: Caller, now = new Date()): Promise<number[]> {
  const year = openReviewYear(caller.timezone, now)
  if (year == null) return []
  const months = await sql<{ month: string }>`
    select distinct to_char(date, 'YYYY-MM') as month from transactions where spent_by = ${caller.user_id}
  `.execute(tx)
  return reviewYears(months.rows.map((r) => r.month), todayIn(caller.timezone, now)).filter((y) => y === year)
}

// 404 outside the review's days and for a year with purchases in too few months.
export async function getYearReview(tx: Tx, caller: Caller, year: number, now = new Date()): Promise<YearReview> {
  if (!(await listReviews(tx, caller, now)).includes(year)) throw notFound('Review')
  const from = `${year}-01-01`
  const to = `${year}-12-31`
  const lines = await loadLines(tx, tx
    .selectFrom('transactions')
    .select('transactions.id')
    .where('transactions.spent_by', '=', caller.user_id)
    .where('transactions.date', '>=', from)
    .where('transactions.date', '<=', to))
  const before = await tx.selectFrom('transactions')
    .select((eb) => eb.fn.min<string | null>('date').as('first'))
    .where('spent_by', '=', caller.user_id)
    .where('date', '<', from)
    .executeTakeFirstOrThrow()
  const previous = await tx.selectFrom('transactions')
    .select((eb) => eb.fn.sum<string | null>('amount').as('total'))
    .where('spent_by', '=', caller.user_id)
    .where('date', '>=', `${year - 1}-01-01`)
    .where('date', '<', from)
    .executeTakeFirstOrThrow()

  const byTransaction = new Map<string, CoverageTransaction>()
  for (const line of lines) {
    const entry = byTransaction.get(line.transaction_id) ?? { checked_groups: line.checked_groups, lines: [] }
    entry.lines.push({ amount: line.amount, category: line.category, item: line.item })
    byTransaction.set(line.transaction_id, entry)
  }
  const groups = await watchedGroups(tx, caller)

  return buildReview({
    year,
    lines,
    previous: previous.total == null ? 0 : numericToCents(previous.total),
    first_purchase: before.first ?? lines.reduce((first, line) => (line.date < first ? line.date : first), to),
    watched: groups.map((group) => computeCoverage(group, [...byTransaction.values()])),
  })
}
