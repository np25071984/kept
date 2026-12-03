import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sendDueSummaries } from '../../src/ledger/summaryEmails.js'
import { client, newHousehold, startHarness, type Harness } from './helpers.js'

// January 2, 2026 at 20:30 in New York, the households' time zone: the review of 2025 is due.
const JANUARY_2_EVENING = new Date('2026-01-03T01:30:00Z')

describe('year in review', () => {
  let h: Harness
  let sam: ReturnType<typeof client>
  let alex: ReturnType<typeof client>

  beforeAll(async () => {
    h = await startHarness()
    sam = client(h, (await newHousehold(h)).api_key)
    await sam.post('/api/v1/invites', { email: 'alex@example.com' })
    const token = h.invites[0]!.link.split('#token=')[1]!
    alex = client(h, (await h.app.inject({ method: 'POST', url: '/api/v1/invites/accept', payload: { token, name: 'Alex' } })).json().api_key)
    expect((await sam.post('/api/v1/cost-centers', { name: 'Kia', kind: 'Car' })).status).toBe(201)

    const log = (who: typeof sam, body: object) => who.post('/api/v1/transactions', body).then((r) => expect(r.status).toBe(201))
    await log(sam, { date: '2025-03-04', amount: 40, merchant: 'Costco', category: 'Groceries' })
    await log(sam, { date: '2025-03-20', amount: 60, merchant: 'Costco', category: 'Groceries', private: true })
    await log(sam, { date: '2025-06-01', amount: 50, merchant: 'Shell', category: 'Car', spent_for: [{ cost_center: 'Kia' }] })
    await log(sam, { date: '2025-11-30', amount: 10, merchant: 'Bodega', category: 'Groceries' })
    // Another member's year, and two months of a third: neither belongs in Sam's review.
    await log(alex, { date: '2025-05-05', amount: 900, merchant: 'Costco', category: 'Groceries' })
    await log(alex, { date: '2025-06-05', amount: 900, merchant: 'Costco', category: 'Groceries' })
  })

  afterAll(() => h.close())

  it('lists the ended years with three months of purchases and builds the member\'s own year', async () => {
    expect((await sam.get('/api/v1/reviews')).body).toEqual({ years: [2025] })
    expect((await alex.get('/api/v1/reviews')).body).toEqual({ years: [] })
    const review = await sam.get('/api/v1/reviews/2025')
    expect(review.status).toBe(200)
    expect(review.body).toMatchObject({
      year: 2025, currency: 'USD', total: 160, purchases: 4, started: '2025-03', previous: null,
      busiest: { month: '2025-03', amount: 100 },
      categories: [{ name: 'Groceries', amount: 110, purchases: 3, average: 36.67 }, { name: 'Car', amount: 50, purchases: 1, average: 50 }],
      people: [{ name: 'Kia', amount: 50 }],
      merchants: [{ name: 'Costco', amount: 100, purchases: 2 }, { name: 'Shell', amount: 50, purchases: 1 }, { name: 'Bodega', amount: 10, purchases: 1 }],
    })
    expect((await alex.get('/api/v1/reviews/2025')).status).toBe(404)
    expect((await sam.get('/api/v1/reviews/2026')).status).toBe(404)
  })

  it('emails every member with enough of a year, unasked, once', async () => {
    expect((await sam.get('/api/v1/setup')).body.you.yearly_review).toBe(true)
    const run = await sendDueSummaries(h.db, h.mailer, 'https://kept.test', JANUARY_2_EVENING)
    expect(run).toEqual({ sent: 1, failed: [] })
    expect(h.reviews).toHaveLength(1)
    expect(h.reviews[0]).toMatchObject({ key: expect.stringMatching(/\/year\/2025$/), review: { year: 2025, total: 16000, purchases: 4, categories: [{ name: 'Groceries' }, { name: 'Car' }] } })
    expect(h.reviews[0]!.links.unsubscribe).toMatch(/\/unsubscribe\/[0-9a-f-]{36}\/year$/)
    expect((await sendDueSummaries(h.db, h.mailer, 'https://kept.test', new Date(JANUARY_2_EVENING.getTime() + 15 * 60_000))).sent).toBe(0)
    expect(h.summaries).toHaveLength(0)
  })

  it('turns off from its unsubscribe link', async () => {
    const path = new URL(h.reviews[0]!.links.unsubscribe).pathname
    expect((await h.app.inject({ method: 'GET', url: path })).body).toContain('Unsubscribe from the year in review?')
    await h.app.inject({ method: 'POST', url: path, headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'List-Unsubscribe=One-Click' })
    expect((await sam.get('/api/v1/setup')).body.you).toMatchObject({ yearly_review: false })
    expect((await sam.patch('/api/v1/me', { yearly_review: true })).body.you.yearly_review).toBe(true)
  })
})
