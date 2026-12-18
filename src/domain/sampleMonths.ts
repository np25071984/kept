import { shiftMonths } from './months.js'

// A sample household's spending for the per-month chart, ending in the current month so the months and "so far" stay
// current: drawn on the landing page (src/http/landingChart.ts) and in Reports before anything is logged.

// Whole months, oldest first; the last is what the running month will come to.
const SAMPLE = [1382.45, 1957.1, 1538.62, 1549.8, 1597.33, 1655.91, 1546.27, 1659.08, 3118.4, 1796.55, 1688.51, 1552.27]
export const SAMPLE_CURRENCY = 'USD'

const cents = (n: number) => Math.round(n * 100) / 100
const daysIn = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()

// The sample as Reports would see it on `today`: twelve months, the last one so far, and the same days of the one before.
export function sampleMonths(today: string): { months: { month: string; amount: number }[]; average: number; soFar: number; before: number } {
  const keys = SAMPLE.map((_, i) => shiftMonths(`${today.slice(0, 7)}-01`, SAMPLE.length - 1 - i).slice(0, 7))
  const day = Number(today.slice(8, 10))
  const soFar = cents((SAMPLE.at(-1)! * day) / daysIn(keys.at(-1)!))
  const previous = keys.at(-2)!
  const before = cents((SAMPLE.at(-2)! * Math.min(day, daysIn(previous))) / daysIn(previous))
  const months = keys.map((month, i) => ({ month, amount: i === keys.length - 1 ? soFar : SAMPLE[i]! }))
  const average = cents(SAMPLE.slice(0, -1).reduce((s, a) => s + a, 0) / (SAMPLE.length - 1))
  return { months, average, soFar, before }
}

// The day the sample is drawn for: never before the 10th, so the running month's bar is no sliver early in the month.
export function sampleDay(today: string): string {
  return Number(today.slice(8, 10)) < 10 ? `${today.slice(0, 8)}10` : today
}
