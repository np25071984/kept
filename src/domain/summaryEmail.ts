import { addDays, fromParts, parts, todayIn, type LocalDate } from './dates.js'
import { capState } from './caps.js'
import type { Cents } from './money.js'
import type { QuestionKind } from './questions.js'

// The weekly and monthly summary emails and the year in review (VISION.md §4.C, "Summary emails", "Year in review"):
// when one is due and what a summary says. What the review says is in yearReview.ts.

export type SummaryKind = 'week' | 'month' | 'year'

export interface SummaryPeriod {
  kind: SummaryKind
  from: LocalDate
  to: LocalDate
  // What identifies the period among the ones sent: the Monday a week starts on, YYYY-MM or YYYY.
  key: string
}

// 20:00 on the first evening after the period, in the household's time zone: Monday for a week, the 1st for a month.
// The day after a period ends gives late entries a day to arrive. The year waits a day more, for January 2, past New
// Year's Day. Due for 24 hours, so a server down at 20:00 still sends.
export const SEND_HOUR = 20

export function localHour(timeZone: string, now: Date): number {
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now)
  return Number(hour)
}

function weekday(date: LocalDate): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

// The day the email for the period ending before `today` is sent: today's Monday, the 1st of today's month, or
// January 2 of today's year.
function sendDay(kind: SummaryKind, today: LocalDate): LocalDate {
  if (kind === 'week') return addDays(today, -((weekday(today) + 6) % 7))
  const { year, month } = parts(today)
  return kind === 'year' ? fromParts(year, 1, 2) : fromParts(year, month, 1)
}

// The period whose email is due at `now`, or null outside the 24 hours after its send time.
export function dueSummary(kind: SummaryKind, timeZone: string, now: Date): SummaryPeriod | null {
  const today = todayIn(timeZone, now)
  const hour = localHour(timeZone, now)
  const day = hour >= SEND_HOUR ? today : addDays(today, -1)
  if (day !== sendDay(kind, day)) return null
  return kind === 'year' ? yearPeriod(parts(day).year - 1) : periodBefore(kind, day)
}

export function yearPeriod(year: number): SummaryPeriod {
  return { kind: 'year', from: fromParts(year, 1, 1), to: fromParts(year, 12, 31), key: String(year) }
}

// The week or month that ended the day before `day`.
export function periodBefore(kind: 'week' | 'month', day: LocalDate): SummaryPeriod {
  const to = addDays(day, -1)
  if (kind === 'week') {
    const from = addDays(to, -6)
    return { kind, from, to, key: from }
  }
  const { year, month } = parts(to)
  return { kind, from: fromParts(year, month, 1), to, key: to.slice(0, 7) }
}

// The period a summary's total is compared with: the month before. A week's spending swings with when the big shop or
// a bill lands, so a weekly summary compares with nothing.
export function comparedPeriod(period: SummaryPeriod): SummaryPeriod | null {
  return period.kind === 'month' ? periodBefore('month', period.from) : null
}

// Sends of one summary before Kept gives up: a failed one is tried again on each 15-minute run, so about an hour, enough
// for an outage to pass without retrying an address Resend will keep refusing all day.
export const SUMMARY_ATTEMPTS = 4

// A summary still `sending` this long after its claim was cut off by a crash or a restart, since Resend gets 10 seconds.
// It is claimed again; the idempotency key keeps it from arriving twice.
export const SUMMARY_STALE_MS = 10 * 60_000

// Summaries in flight at once, so a slow answer from Resend doesn't hold up the rest.
export const SUMMARY_CONCURRENCY = 6

// Sends a second, all summaries together: under Resend's 10 requests a second per team, leaving room for sign-in codes.
export const SUMMARY_SENDS_PER_SECOND = 8

// When a send may start, given when the one before it was allowed to: sends are spaced evenly, never in a burst.
export function nextSendAt(previous: number | null, now: number): number {
  return previous === null ? now : Math.max(now, previous + 1000 / SUMMARY_SENDS_PER_SECOND)
}

// Whether a summary already claimed may be claimed again: it failed, or it was left `sending` by a crash, and it has
// sends left. claimSummary's SQL applies the same rule in the statement that claims it.
export function reclaimable(row: { status: 'empty' | 'sending' | 'sent' | 'failed'; attempts: number; claimed_at: Date }, now: Date): boolean {
  if (row.attempts >= SUMMARY_ATTEMPTS) return false
  return row.status === 'failed' || (row.status === 'sending' && row.claimed_at.getTime() < now.getTime() - SUMMARY_STALE_MS)
}

export interface SummaryMember { timezone: string; weekly: boolean; monthly: boolean; yearly: boolean }

// The summaries due for a member at `now`.
export function memberSummaries(member: SummaryMember, now: Date): SummaryPeriod[] {
  const chosen = { week: member.weekly, month: member.monthly, year: member.yearly }
  return (['week', 'month', 'year'] as const)
    .filter((kind) => chosen[kind])
    .flatMap((kind) => dueSummary(kind, member.timezone, now) ?? [])
}

export interface SummaryInput {
  period: SummaryPeriod
  purchases: number
  // The member's spending by category for the period, as the summary endpoint returns it: a subcategory also counts in its parents.
  categories: { key: string; amount: Cents }[]
  // The total of the compared period, or null when there is none.
  previous: Cents | null
  recurring: { merchant: string; amount: Cents; date: LocalDate }[]
  questions: number
  caps: { name: string; amount: Cents; spent: Cents; period: 'month' | 'year' }[]
}

export interface SpendingSummary {
  period: SummaryPeriod
  total: Cents
  previous: Cents | null
  categories: { name: string; amount: Cents }[]
  // The categories past the ones listed, together.
  rest: Cents
  recurring: { merchant: string; amount: Cents; date: LocalDate }[]
  questions: number
  caps: { name: string; amount: Cents; spent: Cents; period: 'month' | 'year'; over: boolean }[]
}

// The open questions a summary counts: what came up in the member's purchases. Connecting an assistant and an unused
// key stay on Notifications, or a member who logs nothing would get an email every period. A passed cap is left to the
// caps section: its question looks at the cap's current period, which disagrees with the section's period that ended.
const SUMMARY_QUESTIONS: QuestionKind[] = ['duplicate', 'missing_charge']

export function summaryQuestions(kinds: QuestionKind[]): number {
  return kinds.filter((kind) => SUMMARY_QUESTIONS.includes(kind)).length
}

const TOP_CATEGORIES = 5

// What the email says, or null when there is nothing to say: no purchases and no open questions.
export function buildSummary(input: SummaryInput): SpendingSummary | null {
  if (input.purchases === 0 && input.questions === 0) return null
  const top = input.categories.filter((c) => !c.key.includes('/') && c.amount !== 0).sort((a, b) => b.amount - a.amount || a.key.localeCompare(b.key))
  const total = top.reduce((sum, c) => sum + c.amount, 0)
  const listed = top.length > TOP_CATEGORIES + 1 ? top.slice(0, TOP_CATEGORIES) : top
  const caps = input.caps
    .map((cap) => ({ ...cap, state: capState(cap.spent, cap.amount) }))
    .filter((cap) => cap.state !== 'under')
    .map(({ state, ...cap }) => ({ ...cap, over: state === 'over' }))
  return {
    period: input.period,
    total,
    previous: input.previous,
    categories: listed.map((c) => ({ name: c.key, amount: c.amount })),
    rest: total - listed.reduce((sum, c) => sum + c.amount, 0),
    recurring: [...input.recurring].sort((a, b) => a.date.localeCompare(b.date) || a.merchant.localeCompare(b.merchant)),
    questions: input.questions,
    caps,
  }
}
