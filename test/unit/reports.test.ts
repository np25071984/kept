import { describe, expect, it } from 'vitest'
import { NO_FILTERS } from '../../web/src/lib/filters.js'
import { categoryBars, comparisons, coverageNote, drawnBars, merchantBars, monthlyAverage, NO_MERCHANT, NOBODY, OTHER, peopleBars, previousRange, purchasesFor, trend, type Bar } from '../../web/src/lib/reports.js'

describe('reports', () => {
  it('opens My purchases behind a bar for the same period', () => {
    const bar = (key: string): Bar => ({ key, label: key, amount: 1, prev: 0, sub: false })
    const month = { period: 'last_month' as const, from: '2026-09-01', to: '2026-09-30' }
    expect(purchasesFor('category', bar('Groceries/Alcohol'), month)).toEqual({ ...NO_FILTERS, period: 'last_month', cats: ['Groceries/Alcohol'] })
    expect(purchasesFor('people', bar('Kia'), month)).toEqual({ ...NO_FILTERS, period: 'last_month', people: ['Kia'] })
    expect(purchasesFor('people', bar(NOBODY), month)).toEqual({ ...NO_FILTERS, period: 'last_month', nobody: true })
    expect(purchasesFor('merchants', bar('Lidl'), { ...month, period: 'custom' })).toEqual({ ...NO_FILTERS, period: 'custom', from: '2026-09-01', to: '2026-09-30', merchant: 'Lidl' })
    expect(purchasesFor('merchants', bar(OTHER), month)).toBeNull()
    expect(purchasesFor('merchants', bar(NO_MERCHANT), month)).toBeNull()
  })

  it('compares with the same days of the previous period', () => {
    expect(previousRange('2026-10-01', '2026-10-29')).toEqual({ from: '2026-09-01', to: '2026-09-29' })
    expect(previousRange('2026-03-01', '2026-03-31')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(previousRange('2026-01-01', '2026-10-29')).toEqual({ from: '2025-03-01', to: '2025-12-29' })
    expect(previousRange('2026-10-10', '2026-10-19')).toEqual({ from: '2026-09-30', to: '2026-10-09' })
  })

  it('sums the last 12 months from top-level categories', () => {
    const t = trend([{ key: 'Car', amount: 50, period: '2026-10' }, { key: 'Car/Fuel', amount: 40, period: '2026-10' }, { key: 'Groceries', amount: 25.5, period: '2025-11' }], '2026-10-29')
    expect(t).toHaveLength(12)
    expect(t[0]).toEqual({ month: '2025-11', amount: 25.5 })
    expect(t[11]).toEqual({ month: '2026-10', amount: 50 })
  })

  it('lists categories with subcategories under them, people with nobody, and the top merchants', () => {
    const cats = categoryBars([{ key: 'Car', amount: 60 }, { key: 'Car/Fuel', amount: 40 }, { key: 'Groceries', amount: 80 }], [{ key: 'Car', amount: 20 }])
    expect(cats.map((b) => [b.label, b.sub, b.prev])).toEqual([['Groceries', false, 0], ['Car', false, 20], ['Fuel', true, 0]])
    const people = peopleBars([{ key: 'Kia', amount: 30 }], [], 140, 20)
    expect(people.map((b) => [b.label, b.amount, b.prev])).toEqual([['Kia', 30, 0], ['Nobody in particular', 110, 20]])
    const merchants = merchantBars([{ key: 'A', amount: 5 }, { key: 'B', amount: 4 }, { key: 'C', amount: 3 }], [{ key: 'C', amount: 1 }], 2)
    expect(merchants.map((b) => [b.label, b.amount, b.prev])).toEqual([['A', 5, 0], ['B', 4, 0], ['Other merchants', 3, 1]])
  })

  it('keeps a drop to nothing as a row', () => {
    const bars = categoryBars([{ key: 'Groceries', amount: 600 }], [{ key: 'Groceries', amount: 550 }, { key: 'Clothing', amount: 233 }])
    expect(drawnBars(bars).map((b) => [b.key, b.amount, b.prev])).toEqual([['Groceries', 600, 550], ['Clothing', 0, 233]])
  })

  it('says a watched total is complete only when every purchase has an answer', () => {
    expect(coverageNote(1)).toBe('complete')
    expect(coverageNote(null)).toBe('complete')
    expect(coverageNote(0.85)).toBe('partial')
    expect(coverageNote(0)).toBe('unanswered')
  })

  it('draws nothing that had no spending in either period', () => {
    expect(drawnBars([{ key: 'Kia', label: 'Kia', amount: 0, prev: 0, sub: false }])).toEqual([])
  })
})

describe('comparisons', () => {
  const previous = { month: { from: '2026-11-01', to: '2026-11-18' }, period: { from: '2026-10-01', to: '2026-11-30' } }

  it('shows the sample instead before anything is logged', () => {
    expect(comparisons(null, previous)).toBeNull()
  })

  it('compares with a previous period that ends on or after the first purchase', () => {
    expect(comparisons('2026-12-18', previous)).toEqual({ month: false, period: false })
    expect(comparisons('2026-11-25', previous)).toEqual({ month: false, period: true })
    expect(comparisons('2026-11-18', previous)).toEqual({ month: true, period: true })
    expect(comparisons('2025-03-02', previous)).toEqual({ month: true, period: true })
  })
})

describe('monthlyAverage', () => {
  const months = (amounts: number[]) => amounts.map((amount, i) => ({ month: `m${i}`, amount }))

  it('averages the 11 months before this one, from the first with spending', () => {
    expect(monthlyAverage(months([0, 0, 0, 0, 0, 0, 0, 0, 100, 0, 200, 999]))).toBe(100)
    expect(monthlyAverage(months([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 50]))).toBeNull()
  })
})

describe('previousRange', () => {
  it('moves a range from the 1st by whole months and any other by its length', () => {
    expect(previousRange('2026-10-01', '2026-10-29')).toEqual({ from: '2026-09-01', to: '2026-09-29' })
    expect(previousRange('2026-10-10', '2026-10-16')).toEqual({ from: '2026-10-03', to: '2026-10-09' })
  })
})
