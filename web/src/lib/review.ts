import type { Review } from './types.js'

// The year in review (VISION.md §4.C, "Year in review"): a story told one slide at a time. What the slides are, how a
// gesture moves between them, and the numbers they add to what the server sends.

export type Slide = 'intro' | 'total' | 'months' | 'weekday' | 'top_category' | 'categories' | 'biggest' | 'people' | 'merchant' | 'watched' | 'change' | 'outro'

// The slides a review has: one with nothing to show is left out.
export function storySlides(review: Pick<Review, 'categories' | 'people' | 'merchants' | 'watched' | 'previous' | 'biggest'>): Slide[] {
  return [
    'intro', 'total', 'months', 'weekday',
    ...(review.categories.length ? ['top_category' as const] : []),
    ...(review.categories.length > 1 ? ['categories' as const] : []),
    ...(review.biggest.length ? ['biggest' as const] : []),
    ...(review.people.length ? ['people' as const] : []),
    ...(review.merchants.length ? ['merchant' as const] : []),
    ...(review.watched.length ? ['watched' as const] : []),
    ...(review.previous != null ? ['change' as const] : []),
    'outro',
  ]
}

export type Theme = 'accent' | 'soft' | 'plain'
// The slides that fill the screen with the accent colour: the opening, the total, the biggest purchase and the close.
const ACCENT: Slide[] = ['intro', 'total', 'biggest', 'outro']

// A slide's background: accent for the big moments, and the rest alternating light green and plain, so no two slides
// in a row look the same.
export function slideTheme(slides: Slide[], index: number): Theme {
  if (ACCENT.includes(slides[index]!)) return 'accent'
  const sinceAccent = index - 1 - slides.slice(0, index).findLastIndex((s) => ACCENT.includes(s))
  return sinceAccent % 2 === 0 ? 'plain' : 'soft'
}

// The slide `delta` away, kept within the story.
export function step(index: number, delta: number, count: number): number {
  return Math.min(count - 1, Math.max(0, index + delta))
}

// A pointer that moved less than this is a tap.
const SWIPE = 40

// Where a pointer gesture goes: a swipe up or left moves on, down or right back; a tap on the left third goes back
// and anywhere else moves on. `dx` and `dy` are how far it moved, `x` where it ended, `width` the screen's.
export function gestureStep(dx: number, dy: number, x: number, width: number): 1 | -1 {
  if (Math.max(Math.abs(dx), Math.abs(dy)) >= SWIPE) {
    const along = Math.abs(dy) >= Math.abs(dx) ? dy : dx
    return along < 0 ? 1 : -1
  }
  return x < width / 3 ? -1 : 1
}

// How far an animation is, 0 to 1, easing out so a number counting up slows as it lands.
export function eased(elapsed: number, duration: number): number {
  if (duration <= 0 || elapsed >= duration) return 1
  const p = Math.max(0, elapsed / duration)
  return 1 - (1 - p) ** 3
}

// Purchases a week over the part of the year the member logged: from January 1, or from the month they started.
export function perWeek(purchases: number, year: number, started: string | null): number {
  const from = Date.parse(`${started ?? `${year}-01`}-01T00:00:00Z`)
  const to = Date.parse(`${year + 1}-01-01T00:00:00Z`)
  const weeks = (to - from) / (7 * 86_400_000)
  return Math.round(purchases / weeks)
}

// How often the member bought from a merchant, in words people use: about once or N times a week, or a month; null
// when it was rarer than about once a month.
export function howOften(purchases: number, started: string | null): { n: number; per: 'week' | 'month' } | null {
  const months = 12 - (started ? Number(started.slice(5, 7)) - 1 : 0)
  const weekly = purchases / ((months * 365.25) / 12 / 7)
  if (weekly >= 0.75) return { n: Math.max(1, Math.round(weekly)), per: 'week' }
  const monthly = purchases / months
  return monthly >= 0.75 ? { n: Math.max(1, Math.round(monthly)), per: 'month' } : null
}

// The day of the week with the most spending, 0 for Monday, and its share of the week's total.
export function busiestWeekday(weekdays: number[]): { day: number; share: number } | null {
  const total = weekdays.reduce((sum, amount) => sum + amount, 0)
  if (total <= 0) return null
  const day = weekdays.indexOf(Math.max(...weekdays))
  return { day, share: percentOf(weekdays[day]!, total) }
}

// A bar's size as a share of the largest, in percent; at least a sliver, so a small amount still shows.
export function barWidth(amount: number, largest: number): number {
  if (largest <= 0 || amount <= 0) return 0
  return Math.max(1.5, Math.round((amount / largest) * 1000) / 10)
}

// A part of the total in whole percent.
export function percentOf(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0
}
