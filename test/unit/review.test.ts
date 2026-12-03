import { describe, expect, it } from 'vitest'
import { startedMonth } from '../../src/domain/yearReview.js'
import { barWidth, eased, gestureStep, percentOf, perWeek, step, storySlides } from '../../web/src/lib/review.js'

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

  it('leaves out the slides with nothing to show', () => {
    const empty = { categories: [], people: [], merchants: [], watched: [], previous: null }
    expect(storySlides(empty)).toEqual(['intro', 'total', 'months', 'outro'])
    const category = { name: 'A', amount: 1, purchases: 1, average: 1 }
    expect(storySlides({ ...empty, categories: [category, category], merchants: [{ name: 'M', amount: 1, purchases: 1 }], previous: 5 }))
      .toEqual(['intro', 'total', 'months', 'top_category', 'categories', 'merchant', 'change', 'outro'])
  })

  it('moves one slide a gesture, never past the ends', () => {
    expect(step(0, -1, 5)).toBe(0)
    expect(step(3, 1, 5)).toBe(4)
    expect(step(4, 1, 5)).toBe(4)
    // Swipes: up or left moves on, down or right goes back.
    expect(gestureStep(0, -80, 200, 400)).toBe(1)
    expect(gestureStep(0, 80, 200, 400)).toBe(-1)
    expect(gestureStep(-90, 20, 200, 400)).toBe(1)
    expect(gestureStep(90, -20, 200, 400)).toBe(-1)
    // Taps: the left third goes back.
    expect(gestureStep(2, 3, 100, 400)).toBe(-1)
    expect(gestureStep(2, 3, 300, 400)).toBe(1)
  })

  it('gives a share in whole percent', () => {
    expect(percentOf(10845.7, 25755.49)).toBe(42)
    expect(percentOf(5, 0)).toBe(0)
  })
})
