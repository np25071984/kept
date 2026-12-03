import { describe, expect, it } from 'vitest'
import { startedMonth } from '../../src/domain/yearReview.js'
import { barWidth, eased, perWeek } from '../../web/src/lib/review.js'

describe('the year in review page', () => {
  it('eases a count up to land on its value', () => {
    expect(eased(0, 1000)).toBe(0)
    expect(eased(500, 1000)).toBeCloseTo(0.875)
    expect(eased(1000, 1000)).toBe(1)
    expect(eased(5, 0)).toBe(1)
  })

  it('counts purchases a week from when the member started', () => {
    expect(perWeek(520, 2025, null)).toBe(10)
    // March 1 to December 31, 2025: 306 days.
    expect(perWeek(306, 2025, '2025-03')).toBe(7)
  })

  it('sizes bars against the largest, keeping a sliver for small ones', () => {
    expect(barWidth(50, 200)).toBe(25)
    expect(barWidth(1, 1000)).toBe(1.5)
    expect(barWidth(0, 1000)).toBe(0)
    expect(barWidth(5, 0)).toBe(0)
  })

  it('names the month a member started as it follows "since"', () => {
    expect(startedMonth('2025-03', 'en-US')).toBe('March')
    expect(startedMonth('2025-03', 'ru-RU')).toBe('марта')
  })
})
