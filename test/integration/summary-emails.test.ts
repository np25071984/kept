import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sendDueSummaries } from '../../src/ledger/summaryEmails.js'
import { client, newHousehold, startHarness, type Harness } from './helpers.js'

// Monday 2026-11-30 at 20:30 in New York, the households' time zone: the week of Nov 23–29 is due.
const MONDAY_EVENING = new Date('2026-12-01T01:30:00Z')

describe('summary emails', () => {
  let h: Harness
  let sam: ReturnType<typeof client>
  let alex: ReturnType<typeof client>

  beforeAll(async () => {
    h = await startHarness()
    sam = client(h, (await newHousehold(h)).api_key)
    await sam.post('/api/v1/invites', { email: 'alex@example.com' })
    const token = h.invites[0]!.link.split('#token=')[1]!
    alex = client(h, (await h.app.inject({ method: 'POST', url: '/api/v1/invites/accept', payload: { token, name: 'Alex' } })).json().api_key)

    expect((await sam.post('/api/v1/transactions', { date: '2026-11-24', amount: 30, merchant: 'Bodega', category: 'Other' })).status).toBe(201)
    expect((await sam.post('/api/v1/transactions', { date: '2026-11-17', amount: 20, merchant: 'Bodega', category: 'Other' })).status).toBe(201)
    expect((await alex.post('/api/v1/transactions', { date: '2026-11-25', amount: 500, merchant: 'Hidden', category: 'Other' })).status).toBe(201)
    // After the week: it must not count toward the cap the weekly email shows.
    expect((await sam.post('/api/v1/caps', { category: 'Other', amount: 100, period: 'month' })).status).toBe(201)
    expect((await sam.post('/api/v1/transactions', { date: '2026-11-30', amount: 90, merchant: 'Late', category: 'Other' })).status).toBe(201)
    // A member in another household who chose the summary but logged nothing that week.
    await client(h, (await newHousehold(h, 'The Quiet Ones')).api_key).patch('/api/v1/me', { weekly_summary: true })
  })

  afterAll(() => h.close())

  it('are off until the member turns them on', async () => {
    expect((await sam.get('/api/v1/setup')).body.you).toMatchObject({ weekly_summary: false, monthly_summary: false })
    expect((await sendDueSummaries(h.db, h.mailer, 'https://kept.test', MONDAY_EVENING)).sent).toBe(0)
    const on = await sam.patch('/api/v1/me', { weekly_summary: true })
    expect(on.status).toBe(200)
    expect(on.body.you).toMatchObject({ weekly_summary: true, monthly_summary: false })
  })

  it('sends the member their own week once, and nothing to a member with nothing to tell', async () => {
    expect((await sendDueSummaries(h.db, h.mailer, 'https://kept.test', new Date('2026-12-02T12:00:00Z'))).sent).toBe(0)
    const run = await sendDueSummaries(h.db, h.mailer, 'https://kept.test', MONDAY_EVENING)
    expect(run).toEqual({ sent: 1, failed: [] })
    expect(h.summaries).toHaveLength(1)
    const [email] = h.summaries
    expect(email!.to).toMatch(/^owner-/)
    expect(email!.summary).toMatchObject({ period: { kind: 'week', key: '2026-11-23' }, total: 3000, previous: null })
    // $50 of the $100 cap by Nov 29: under 80%, so not listed.
    expect(email!.summary.caps).toEqual([])
    expect(email!.links.unsubscribe).toMatch(/^https:\/\/kept\.test\/unsubscribe\/[0-9a-f-]{36}\/week$/)
    expect((await sendDueSummaries(h.db, h.mailer, 'https://kept.test', new Date(MONDAY_EVENING.getTime() + 15 * 60_000))).sent).toBe(0)
    expect(h.summaries).toHaveLength(1)
  })

  it('tries again when sending fails', async () => {
    await alex.patch('/api/v1/me', { weekly_summary: true })
    const send = h.mailer.sendSummary
    h.mailer.sendSummary = async () => { throw new Error('Resend is down') }
    const failed = await sendDueSummaries(h.db, h.mailer, 'https://kept.test', MONDAY_EVENING)
    expect(failed.sent).toBe(0)
    expect(failed.failed).toHaveLength(1)
    const status = () => h.owner.selectFrom('summary_emails').select('status').where('period', '=', '2026-11-23').where('status', '!=', 'empty').orderBy('created_at').execute()
    expect((await status()).map((r) => r.status)).toEqual(['sent', 'failed'])
    h.mailer.sendSummary = send
    expect((await sendDueSummaries(h.db, h.mailer, 'https://kept.test', MONDAY_EVENING)).sent).toBe(1)
    expect(h.summaries.at(-1)!.summary.total).toBe(50000)
    expect((await status()).map((r) => r.status)).toEqual(['sent', 'sent'])
  })

  it('sends once when two runs claim the same summary at the same time', async () => {
    await sam.patch('/api/v1/me', { monthly_summary: true })
    const before = h.summaries.length
    // Tuesday 2026-12-01 at 20:30 in New York: November is due.
    const at = new Date('2026-12-02T01:30:00Z')
    const runs = await Promise.all([sendDueSummaries(h.db, h.mailer, 'https://kept.test', at), sendDueSummaries(h.db, h.mailer, 'https://kept.test', at)])
    expect(runs.map((run) => run.sent).sort()).toEqual([0, 1])
    expect(h.summaries.slice(before).map((email) => email.key)).toEqual([expect.stringMatching(/^summary\/[0-9a-f-]{36}\/month\/2026-11$/)])
  })

  it('stops trying after four sends Resend refused', async () => {
    await alex.patch('/api/v1/me', { monthly_summary: true })
    const send = h.mailer.sendSummary
    let calls = 0
    h.mailer.sendSummary = async () => { calls++; throw new Error('Resend refused the email (422)') }
    for (let run = 0; run < 6; run++) await sendDueSummaries(h.db, h.mailer, 'https://kept.test', new Date(Date.parse('2026-12-02T01:30:00Z') + run * 15 * 60_000))
    h.mailer.sendSummary = send
    expect(calls).toBe(4)
    const row = await h.owner.selectFrom('summary_emails').select(['status', 'attempts']).where('kind', '=', 'month').where('status', '=', 'failed').executeTakeFirstOrThrow()
    expect(row).toEqual({ status: 'failed', attempts: 4 })
  })

  it('unsubscribes from the link, signed out', async () => {
    const path = new URL(h.summaries[0]!.links.unsubscribe).pathname
    const page = await h.app.inject({ method: 'GET', url: path })
    expect(page.statusCode).toBe(200)
    expect(page.body).toContain('Unsubscribe from the weekly summary?')
    expect((await sam.get('/api/v1/setup')).body.you.weekly_summary).toBe(true)

    // A mail app's one-click unsubscribe (RFC 8058).
    const done = await h.app.inject({ method: 'POST', url: path, headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'List-Unsubscribe=One-Click' })
    expect(done.statusCode).toBe(200)
    expect((await sam.get('/api/v1/setup')).body.you.weekly_summary).toBe(false)

    await sam.patch('/api/v1/me', { weekly_summary: true, monthly_summary: true })
    await h.app.inject({ method: 'POST', url: path, headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'all=1' })
    expect((await sam.get('/api/v1/setup')).body.you).toMatchObject({ weekly_summary: false, monthly_summary: false })

    expect((await h.app.inject({ method: 'GET', url: '/unsubscribe/00000000-0000-0000-0000-000000000000/week' })).statusCode).toBe(404)
    expect((await h.app.inject({ method: 'POST', url: '/unsubscribe/not-a-token/week' })).statusCode).toBe(404)
  })
})
