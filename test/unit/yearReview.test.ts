import { describe, expect, it } from 'vitest'
import { buildReview, openReviewYear, reviewYears, yearEmail, type ReviewInput, type ReviewLine } from '../../src/domain/yearReview.js'
import { yearReviewEmail } from '../../src/mail/templates.js'

let id = 0
const line = (date: string, amount: number, category: string, over: Partial<ReviewLine> = {}): ReviewLine =>
  ({ transaction_id: `t${++id}`, date, amount, category, spent_for: [], merchant: null, repeat_id: null, ...over })

const input = (lines: ReviewLine[], over: Partial<ReviewInput> = {}): ReviewInput =>
  ({ year: 2026, lines, previous: 0, first_purchase: lines[0]?.date ?? '2026-01-01', watched: [], ...over })

describe('openReviewYear', () => {
  const NY = 'America/New_York'
  it('opens the year just ended at 20:00 on January 2 and closes it ten days later', () => {
    expect(openReviewYear(NY, new Date('2027-01-03T00:59:00Z'))).toBeNull()
    expect(openReviewYear(NY, new Date('2027-01-03T01:00:00Z'))).toBe(2026)
    expect(openReviewYear(NY, new Date('2027-01-13T00:59:00Z'))).toBe(2026)
    expect(openReviewYear(NY, new Date('2027-01-13T01:00:00Z'))).toBeNull()
    expect(openReviewYear(NY, new Date('2026-12-31T12:00:00Z'))).toBeNull()
  })
})

describe('reviewYears', () => {
  it('lists ended years with purchases in at least three months, newest first', () => {
    const months = ['2024-01', '2024-02', '2024-03', '2025-05', '2025-06', '2026-01', '2026-02', '2026-03', '2026-04']
    expect(reviewYears(months, '2026-12-03')).toEqual([2024])
    expect(reviewYears([...months, '2025-07'], '2027-01-02')).toEqual([2026, 2025, 2024])
  })
})

describe('buildReview', () => {
  it('adds up the year by month, top-level category, people & things and merchant', () => {
    const lines = [
      line('2026-01-10', 5000, 'Groceries/Alcohol', { merchant: 'Costco' }),
      line('2026-01-20', 3000, 'Groceries', { merchant: 'costco' }),
      line('2026-03-05', 10000, 'Car/Fuel', { merchant: 'Shell', spent_for: [{ cost_center: 'Kia' }] }),
      line('2026-03-06', 999, 'Home', { spent_for: [{ cost_center: 'Kia', share: 0.5 }, { cost_center: 'Sam' }] }),
    ]
    const review = buildReview(input(lines))
    expect(review).toMatchObject({ year: 2026, total: 18999, purchases: 4, started: null, previous: null, busiest: { month: '2026-03', amount: 10999 }, other_categories: 0 })
    expect(review.months).toHaveLength(12)
    expect(review.months[1]).toEqual({ month: '2026-02', amount: 0 })
    expect(review.categories).toEqual([
      { name: 'Car', amount: 10000, purchases: 1, average: 10000 },
      { name: 'Groceries', amount: 8000, purchases: 2, average: 4000 },
      { name: 'Home', amount: 999, purchases: 1, average: 999 },
    ])
    expect(review.people).toEqual([{ name: 'Kia', amount: 10500 }, { name: 'Sam', amount: 499 }])
    // Most purchases first: Costco's two beat Shell's one, though Shell cost more.
    expect(review.merchants).toEqual([{ name: 'Costco', amount: 8000, purchases: 2 }, { name: 'Shell', amount: 10000, purchases: 1 }])
  })

  it('leaves recurring bills out of favourite places and biggest purchases, not out of the totals', () => {
    const lines = [
      line('2026-01-01', 200000, 'Home', { merchant: 'Landlord', repeat_id: 'r1' }),
      line('2026-02-01', 200000, 'Home', { merchant: 'Landlord', repeat_id: 'r1' }),
      line('2026-02-03', 5000, 'Groceries', { merchant: 'Costco' }),
    ]
    const review = buildReview(input(lines))
    expect(review.total).toBe(405000)
    expect(review.categories[0]).toMatchObject({ name: 'Home', amount: 400000 })
    expect(review.merchants.map((m) => m.name)).toEqual(['Costco'])
    expect(review.biggest.map((p) => p.merchant)).toEqual(['Costco'])
  })

  it('finds the biggest purchase and adds up the days of the week', () => {
    const lines = [
      line('2026-06-13', 20000, 'Travel', { merchant: 'Delta' }),
      line('2026-06-14', 15000, 'Groceries/Alcohol', { merchant: 'Costco' }),
      line('2026-06-14', 9000, 'Home', { merchant: 'Costco' }),
      line('2026-06-15', 500, 'Groceries', { merchant: 'Bodega' }),
    ]
    lines[2]!.transaction_id = lines[1]!.transaction_id
    const review = buildReview(input(lines))
    expect(review.biggest).toEqual([
      { id: lines[1]!.transaction_id, merchant: 'Costco', category: 'Groceries', amount: 24000, date: '2026-06-14' },
      { id: lines[0]!.transaction_id, merchant: 'Delta', category: 'Travel', amount: 20000, date: '2026-06-13' },
      { id: lines[3]!.transaction_id, merchant: 'Bodega', category: 'Groceries', amount: 500, date: '2026-06-15' },
    ])
    // June 13, 2026 is a Saturday.
    expect(review.weekdays).toEqual([500, 0, 0, 0, 0, 20000, 24000])
  })

  it('counts a purchase once in a category however many of its lines fall there', () => {
    const lines = [line('2026-02-01', 100, 'Groceries'), line('2026-02-01', 300, 'Groceries/Snacks')]
    lines[1]!.transaction_id = lines[0]!.transaction_id
    expect(buildReview(input(lines)).categories).toEqual([{ name: 'Groceries', amount: 400, purchases: 1, average: 400 }])
  })

  it('leaves a category refunds took below zero out of the ranking, not out of the total', () => {
    const review = buildReview(input([line('2026-01-01', 50000, 'Groceries'), line('2026-02-01', 20000, 'Car'), line('2026-03-01', -5000, 'Electronics')]))
    expect(review.categories.map((c) => c.name)).toEqual(['Groceries', 'Car'])
    expect(review).toMatchObject({ total: 65000, other_categories: -5000 })
    expect(yearEmail(review).categories.map((c) => c.name)).toEqual(['Groceries', 'Car'])
  })

  it('lists ten categories and adds up the rest', () => {
    const lines = Array.from({ length: 12 }, (_, i) => line('2026-05-01', (i + 1) * 100, `C${String(i).padStart(2, '0')}`))
    const review = buildReview(input(lines))
    expect(review.categories).toHaveLength(10)
    expect(review.categories[0]!.name).toBe('C11')
    expect(review.other_categories).toBe(300)
  })

  it('says when the member started, and compares only with a year logged in full', () => {
    const lines = [line('2026-03-04', 100, 'A'), line('2026-04-04', 100, 'A'), line('2026-05-04', 100, 'A')]
    expect(buildReview(input(lines, { first_purchase: '2026-03-04' })).started).toBe('2026-03')
    expect(buildReview(input(lines, { first_purchase: '2025-10-01', previous: 5000 }))).toMatchObject({ started: null, previous: null })
    expect(buildReview(input(lines, { first_purchase: '2025-01-31', previous: 5000 })).previous).toBe(5000)
    expect(buildReview(input(lines, { first_purchase: '2024-06-01', previous: 0 })).previous).toBeNull()
  })

  it('gives each watched group what was recorded, with no estimate, and leaves out the empty ones', () => {
    const watched = [{ group: 'Snacks', total: 0, checked_share: null, estimate: null }, { group: 'Beer', total: 0, checked_share: 1, estimate: 0 }, { group: 'Wine', total: 500, checked_share: 0.5, estimate: 1000 }]
    expect(buildReview(input([line('2026-01-01', 1, 'A')], { watched })).watched).toEqual([{ group: 'Wine', total: 500 }])
  })
})

describe('yearReviewEmail', () => {
  const links = { app: 'https://kept.test/app', unsubscribe: 'https://kept.test/unsubscribe/abc/year' }
  const lines = [line('2026-03-01', 120000, 'Groceries'), line('2026-04-01', 30000, 'Car'), line('2026-05-01', 5000, 'Home'), line('2026-06-01', 100, 'Pets')]

  it('gives the total, the change and three categories, and links to the page', () => {
    const email = yearReviewEmail(yearEmail(buildReview(input(lines, { first_purchase: '2024-01-01', previous: 100000 }))), 'USD', links)
    expect(email.subject).toBe('Your 2026 in Kept: $1,551.00')
    expect(email.text).toContain('You spent $1,551.00 on 4 purchases.')
    expect(email.text).toContain('$551.00 more than in 2025.')
    expect(email.text).toContain('Home: $50.00')
    expect(email.text).not.toContain('Pets')
    expect(email.text).toContain('See your year: https://kept.test/app/review/2026')
    expect(email.html).toContain('href="https://kept.test/unsubscribe/abc/year"')
  })

  it('says since when, in Russian too', () => {
    const review = yearEmail(buildReview(input(lines, { first_purchase: '2026-03-01' })))
    expect(yearReviewEmail(review, 'USD', links).text).toContain('on 4 purchases since you started in March.')
    const ru = yearReviewEmail(review, 'RUB', links, 'ru')
    expect(ru.subject).toMatch(/^Ваш 2026 год в Kept: /)
    expect(ru.text).toContain('на 4 покупки с марта, когда начали пользоваться Kept.')
  })
})
