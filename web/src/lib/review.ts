import type { Review } from './types.js'

// The year in review (VISION.md §4.C, "Year in review"): a story told one slide at a time. What the slides are, how a
// gesture moves between them, and the numbers they add to what the server sends.

export type Slide = 'intro' | 'total' | 'months' | 'top_category' | 'categories' | 'people' | 'merchant' | 'watched' | 'change' | 'outro'

// The slides a review has: one with nothing to show is left out.
export function storySlides(review: Pick<Review, 'categories' | 'people' | 'merchants' | 'watched' | 'previous'>): Slide[] {
  return [
    'intro', 'total', 'months',
    ...(review.categories.length ? ['top_category' as const] : []),
    ...(review.categories.length > 1 ? ['categories' as const] : []),
    ...(review.people.length ? ['people' as const] : []),
    ...(review.merchants.length ? ['merchant' as const] : []),
    ...(review.watched.length ? ['watched' as const] : []),
    ...(review.previous != null ? ['change' as const] : []),
    'outro',
  ]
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

// A bar's size as a share of the largest, in percent; at least a sliver, so a small amount still shows.
export function barWidth(amount: number, largest: number): number {
  if (largest <= 0 || amount <= 0) return 0
  return Math.max(1.5, Math.round((amount / largest) * 1000) / 10)
}

// A part of the total in whole percent.
export function percentOf(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0
}
