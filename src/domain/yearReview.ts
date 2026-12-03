import type { Coverage } from './coverage.js'
import { todayIn, type LocalDate } from './dates.js'
import { allocate, type SpentFor } from './lines.js'
import type { Cents } from './money.js'
import { localHour, SEND_HOUR } from './summaryEmail.js'

// The year in review (VISION.md §4.C, "Year in review"): one member's own year, private purchases included.

// A member with purchases in fewer months gets no review and no email: too little to say anything about a year.
export const REVIEW_MIN_MONTHS = 3

export const REVIEW_CATEGORIES = 10
export const REVIEW_PEOPLE = 10
// The favourite merchant and the biggest purchase, each with three runners-up.
export const REVIEW_MERCHANTS = 4
export const REVIEW_PURCHASES = 4
// The categories the email lists.
const EMAIL_CATEGORIES = 3

export interface ReviewLine {
  transaction_id: string
  date: LocalDate
  amount: Cents
  category: string
  spent_for: SpentFor[]
  merchant: string | null
  // Logged by a repeat: a recurring bill, left out of favourite places and biggest purchases.
  repeat_id: string | null
}

export interface ReviewInput {
  year: number
  lines: ReviewLine[]
  // The member's spending the year before, by top-level category amounts added up.
  previous: Cents
  // The date of the member's first purchase ever.
  first_purchase: LocalDate
  watched: Coverage[]
}

export interface YearReview {
  year: number
  total: Cents
  purchases: number
  // The month of the member's first purchase when it falls after January of this year: "since you started in March".
  started: string | null
  months: { month: string; amount: Cents }[]
  busiest: { month: string; amount: Cents } | null
  // The year before's total, when the member logged all of it: a year started in October compares with nothing.
  previous: Cents | null
  categories: { name: string; amount: Cents; purchases: number; average: Cents }[]
  // The categories past the ones listed, together.
  other_categories: Cents
  people: { name: string; amount: Cents }[]
  // Where the member chose to buy, recurring bills left out: most purchases first, then most spent.
  merchants: { name: string; amount: Cents; purchases: number }[]
  // The largest purchases, recurring bills left out, each with its largest line's top-level category.
  biggest: { id: string; merchant: string | null; category: string; amount: Cents; date: LocalDate }[]
  // Spending by the day of the week it happened on, Monday first.
  weekdays: Cents[]
  // What was recorded in each watched group; no estimate for purchases not checked for it.
  watched: { group: string; total: Cents }[]
}

// The review opens with its email, at 20:00 on January 2 in the household's time zone, and closes this many days later.
export const REVIEW_DAYS = 10

// The year whose review is open at `now`, or null outside its days.
export function openReviewYear(timeZone: string, now: Date): number | null {
  const today = todayIn(timeZone, now)
  const year = Number(today.slice(0, 4))
  const at = `${today}T${String(localHour(timeZone, now)).padStart(2, '0')}`
  const hour = String(SEND_HOUR).padStart(2, '0')
  const closes = `${year}-01-${String(2 + REVIEW_DAYS).padStart(2, '0')}T${hour}`
  return at >= `${year}-01-02T${hour}` && at < closes ? year - 1 : null
}

// The ended years a member has a review for, newest first: years before today's with purchases in enough months.
// `months` are the YYYY-MM months the member has purchases in.
export function reviewYears(months: string[], today: LocalDate): number[] {
  const current = Number(today.slice(0, 4))
  const counts = new Map<number, Set<string>>()
  for (const month of months) {
    const year = Number(month.slice(0, 4))
    if (year < current) counts.set(year, (counts.get(year) ?? new Set()).add(month))
  }
  return [...counts].filter(([, m]) => m.size >= REVIEW_MIN_MONTHS).map(([year]) => year).sort((a, b) => b - a)
}

const rank = <T extends { amount: Cents; name: string }>(rows: T[]) => rows.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name))

// Adds up by a case-insensitive name, keeping the first spelling met, and the purchases each name appears in.
function tally() {
  const rows = new Map<string, { name: string; amount: Cents; ids: Set<string> }>()
  return {
    add(name: string, amount: Cents, id: string) {
      const row = rows.get(name.toLowerCase()) ?? { name, amount: 0, ids: new Set() }
      row.amount += amount
      row.ids.add(id)
      rows.set(name.toLowerCase(), row)
    },
    rows: () => rank([...rows.values()].map(({ name, amount, ids }) => ({ name, amount, purchases: ids.size }))),
  }
}

// One purchase, added up from its lines, with the line that decides its category.
interface Purchase { id: string; merchant: string | null; date: LocalDate; amount: Cents; largest: { category: string; amount: Cents } }

// What the review page shows. Categories count at the top level, so a subcategory's spending sits in its parent and
// the categories add up to the total.
export function buildReview(input: ReviewInput): YearReview {
  const year = String(input.year)
  const lines = input.lines.filter((line) => line.date.startsWith(year))
  const byMonth = new Map<string, Cents>()
  const categories = tally()
  const merchants = tally()
  const people = new Map<string, { name: string; amount: Cents }>()
  const purchases = new Map<string, Purchase>()
  const weekdays: Cents[] = [0, 0, 0, 0, 0, 0, 0]
  for (const line of lines) {
    if (!line.repeat_id) {
      const purchase = purchases.get(line.transaction_id) ?? { id: line.transaction_id, merchant: line.merchant, date: line.date, amount: 0, largest: { category: line.category, amount: -Infinity } }
      purchase.amount += line.amount
      if (line.amount > purchase.largest.amount) purchase.largest = { category: line.category, amount: line.amount }
      purchases.set(line.transaction_id, purchase)
    }
    weekdays[(new Date(`${line.date}T00:00:00Z`).getUTCDay() + 6) % 7]! += line.amount
    const month = line.date.slice(0, 7)
    byMonth.set(month, (byMonth.get(month) ?? 0) + line.amount)
    categories.add(line.category.split('/')[0]!, line.amount, line.transaction_id)
    if (line.merchant && !line.repeat_id) merchants.add(line.merchant, line.amount, line.transaction_id)
    for (const [name, amount] of allocate(line.amount, line.spent_for)) {
      const row = people.get(name.toLowerCase()) ?? { name, amount: 0 }
      row.amount += amount
      people.set(name.toLowerCase(), row)
    }
  }
  const total = lines.reduce((sum, line) => sum + line.amount, 0)
  const months = Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, '0')}`
    return { month, amount: byMonth.get(month) ?? 0 }
  })
  const busiest = months.reduce<{ month: string; amount: Cents } | null>((top, m) => (m.amount > (top?.amount ?? 0) ? m : top), null)
  // A category refunds left at or below zero isn't where the money went; it stays in the total and other_categories.
  const allCategories = categories.rows().filter((c) => c.amount > 0)
  const listed = allCategories.slice(0, REVIEW_CATEGORIES)
  const started = input.first_purchase.startsWith(year) && input.first_purchase.slice(5, 7) !== '01' ? input.first_purchase.slice(0, 7) : null
  const fullYearBefore = input.first_purchase <= `${input.year - 1}-01-31`
  const biggest = [...purchases.values()].filter((p) => p.amount > 0).sort((a, b) => b.amount - a.amount || a.date.localeCompare(b.date)).slice(0, REVIEW_PURCHASES)
  return {
    year: input.year,
    total,
    purchases: new Set(lines.map((line) => line.transaction_id)).size,
    started,
    months,
    busiest,
    previous: fullYearBefore && input.previous > 0 ? input.previous : null,
    categories: listed.map((c) => ({ ...c, average: Math.round(c.amount / c.purchases) })),
    other_categories: total - listed.reduce((sum, c) => sum + c.amount, 0),
    people: rank([...people.values()]).filter((p) => p.amount > 0).slice(0, REVIEW_PEOPLE),
    merchants: merchants.rows().filter((m) => m.amount > 0).sort((a, b) => b.purchases - a.purchases || b.amount - a.amount || a.name.localeCompare(b.name)).slice(0, REVIEW_MERCHANTS),
    biggest: biggest.map((p) => ({ id: p.id, merchant: p.merchant, category: p.largest.category.split('/')[0]!, amount: p.amount, date: p.date })),
    weekdays,
    watched: input.watched.filter((w) => w.total > 0).map(({ group, total }) => ({ group, total })),
  }
}

// The month a member started, as it follows "since": "March", or the genitive "марта" that follows Russian "с", which
// the day-and-month format has once the day is cut.
export function startedMonth(month: string, locale: string): string {
  const date = new Date(`${month}-01T00:00:00Z`)
  if (locale.startsWith('ru')) return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(date).replace(/^\d+\s/, '')
  return new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(date)
}

export interface YearEmail {
  year: number
  total: Cents
  purchases: number
  started: string | null
  previous: Cents | null
  categories: { name: string; amount: Cents }[]
}

// What the email says: the headline numbers, leaving the rest for the page it links to.
export function yearEmail(review: YearReview): YearEmail {
  return {
    year: review.year,
    total: review.total,
    purchases: review.purchases,
    started: review.started,
    previous: review.previous,
    categories: review.categories.slice(0, EMAIL_CATEGORIES).map(({ name, amount }) => ({ name, amount })),
  }
}
