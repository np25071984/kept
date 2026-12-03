import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { inHousehold, type Tx } from '../../src/db/db.js'
import type { Caller } from '../../src/ledger/caller.js'
import { callerFor } from '../../src/ledger/households.js'
import { sendDueSummaries } from '../../src/ledger/summaryEmails.js'
import { getYearReview, listReviews } from '../../src/ledger/yearReview.js'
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

  // The ledger, at a time in the review's days; the API answers for the real clock.
  const asMember = async <T>(name: string, read: (tx: Tx, caller: Caller) => Promise<T>) => {
    const user = await h.owner.selectFrom('users').select(['id', 'household_id']).where('name', '=', name).executeTakeFirstOrThrow()
    const caller = (await callerFor(h.db, user.id))!
    return inHousehold(h.db, user.household_id, (tx) => read(tx, caller))
  }

  it('opens the member\'s own year for ten days from January 2', async () => {
    const opened = new Date('2026-01-05T15:00:00Z')
    expect(await asMember('Sam', (tx, caller) => listReviews(tx, caller, opened))).toEqual([2025])
    expect(await asMember('Alex', (tx, caller) => listReviews(tx, caller, opened))).toEqual([])
    expect(await asMember('Sam', (tx, caller) => listReviews(tx, caller, new Date('2026-01-13T15:00:00Z')))).toEqual([])
    const review = await asMember('Sam', (tx, caller) => getYearReview(tx, caller, 2025, opened))
    expect(review).toMatchObject({
      year: 2025, total: 16000, purchases: 4, started: '2025-03', previous: null,
      busiest: { month: '2025-03', amount: 10000 },
      categories: [{ name: 'Groceries', amount: 11000, purchases: 3, average: 3667 }, { name: 'Car', amount: 5000, purchases: 1, average: 5000 }],
      people: [{ name: 'Kia', amount: 5000 }],
      merchants: [{ name: 'Costco', amount: 10000, purchases: 2 }, { name: 'Shell', amount: 5000, purchases: 1 }, { name: 'Bodega', amount: 1000, purchases: 1 }],
    })
  })

  it('is closed through the API outside those days', async () => {
    // The real clock is past January 12, 2026.
    expect((await sam.get('/api/v1/reviews')).body).toEqual({ years: [] })
    expect((await sam.get('/api/v1/reviews/2025')).status).toBe(404)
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
