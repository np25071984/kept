// The year in review page (VISION.md §4.C, "Year in review"): the numbers it adds to what the server sends, and the
// pace of its animation.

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

// A bar's width as a share of the largest, in percent; at least a sliver, so a small amount still shows.
export function barWidth(amount: number, largest: number): number {
  if (largest <= 0 || amount <= 0) return 0
  return Math.max(1.5, Math.round((amount / largest) * 1000) / 10)
}
