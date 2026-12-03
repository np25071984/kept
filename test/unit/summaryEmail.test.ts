import { describe, expect, it } from 'vitest'
import { buildSummary, comparedPeriod, dueSummary, memberSummaries, nextSendAt, periodBefore, reclaimable, SUMMARY_STALE_MS, summaryQuestions, type SummaryInput } from '../../src/domain/summaryEmail.js'
import { MailRateLimited } from '../../src/ledger/households.js'
import { resendMailer } from '../../src/mail/resend.js'
import { summaryEmail } from '../../src/mail/templates.js'

const NY = 'America/New_York'

describe('dueSummary', () => {
  it('makes the week due from 20:00 on Monday for 24 hours', () => {
    // Monday 2026-11-30, 19:59 and 20:00 in New York (UTC-5).
    expect(dueSummary('week', NY, new Date('2026-12-01T00:59:00Z'))).toBeNull()
    expect(dueSummary('week', NY, new Date('2026-12-01T01:00:00Z'))).toEqual({ kind: 'week', from: '2026-11-23', to: '2026-11-29', key: '2026-11-23' })
    // Tuesday 19:59 still sends; 20:00 doesn't.
    expect(dueSummary('week', NY, new Date('2026-12-02T00:59:00Z'))?.key).toBe('2026-11-23')
    expect(dueSummary('week', NY, new Date('2026-12-02T01:00:00Z'))).toBeNull()
  })

  it('makes the month due from 20:00 on the 1st, in the household time zone', () => {
    expect(dueSummary('month', NY, new Date('2026-12-02T01:30:00Z'))).toEqual({ kind: 'month', from: '2026-11-01', to: '2026-11-30', key: '2026-11' })
    // The same instant is already the 2nd at 04:30 in Moscow: past the 1st's window opening but before 20:00 on the 2nd.
    expect(dueSummary('month', 'Europe/Moscow', new Date('2026-12-02T01:30:00Z'))?.key).toBe('2026-11')
    expect(dueSummary('month', 'Europe/Moscow', new Date('2026-12-02T17:00:00Z'))).toBeNull()
    expect(dueSummary('month', NY, new Date('2026-12-15T01:30:00Z'))).toBeNull()
  })

  it('crosses the year and leap February', () => {
    expect(dueSummary('month', 'UTC', new Date('2027-01-01T20:00:00Z'))).toEqual({ kind: 'month', from: '2026-12-01', to: '2026-12-31', key: '2026-12' })
    expect(periodBefore('month', '2028-03-01')).toEqual({ kind: 'month', from: '2028-02-01', to: '2028-02-29', key: '2028-02' })
    expect(dueSummary('week', 'UTC', new Date('2027-01-04T21:00:00Z'))).toEqual({ kind: 'week', from: '2026-12-28', to: '2027-01-03', key: '2026-12-28' })
  })

  it('keeps 20:00 local across a clock change', () => {
    // Monday 2026-11-02, the day after New York leaves daylight time: 20:00 is 01:00Z on the 3rd.
    expect(dueSummary('week', NY, new Date('2026-11-03T00:30:00Z'))).toBeNull()
    expect(dueSummary('week', NY, new Date('2026-11-03T01:00:00Z'))?.key).toBe('2026-10-26')
  })
})

describe('the year in review', () => {
  it('is due from 20:00 on January 2 for 24 hours, for the year before', () => {
    expect(dueSummary('year', NY, new Date('2027-01-02T01:30:00Z'))).toBeNull()
    expect(dueSummary('year', NY, new Date('2027-01-03T00:59:00Z'))).toBeNull()
    expect(dueSummary('year', NY, new Date('2027-01-03T01:00:00Z'))).toEqual({ kind: 'year', from: '2026-01-01', to: '2026-12-31', key: '2026' })
    expect(dueSummary('year', NY, new Date('2027-01-04T00:59:00Z'))?.key).toBe('2026')
    expect(dueSummary('year', NY, new Date('2027-01-04T01:00:00Z'))).toBeNull()
  })

  it('goes to a member who left it on, beside the summaries due', () => {
    const evening = new Date('2027-01-03T01:30:00Z')
    expect(memberSummaries({ timezone: NY, weekly: false, monthly: true, yearly: true }, evening).map((p) => p.key)).toEqual(['2026'])
    expect(memberSummaries({ timezone: NY, weekly: false, monthly: false, yearly: false }, evening)).toEqual([])
  })
})

describe('memberSummaries', () => {
  it('lists the due summaries the member turned on', () => {
    const tuesdayAfterMonth = new Date('2026-12-02T01:30:00Z')
    expect(memberSummaries({ timezone: NY, weekly: true, monthly: true, yearly: false }, tuesdayAfterMonth).map((p) => p.key)).toEqual(['2026-11'])
    expect(memberSummaries({ timezone: NY, weekly: false, monthly: false, yearly: false }, tuesdayAfterMonth)).toEqual([])
    expect(memberSummaries({ timezone: NY, weekly: true, monthly: false, yearly: false }, new Date('2026-12-01T01:30:00Z')).map((p) => p.key)).toEqual(['2026-11-23'])
  })
})

describe('nextSendAt', () => {
  it('spaces sends 125 ms apart, eight a second, and never schedules one in the past', () => {
    expect(nextSendAt(null, 1000)).toBe(1000)
    expect(nextSendAt(1000, 1000)).toBe(1125)
    expect(nextSendAt(1125, 1010)).toBe(1250)
    expect(nextSendAt(1000, 5000)).toBe(5000)
  })
})

describe('reclaimable', () => {
  const now = new Date('2026-12-01T01:30:00Z')
  const ago = (ms: number) => new Date(now.getTime() - ms)
  it('takes back a failed summary, or one left sending past the stale time, while it has sends left', () => {
    expect(reclaimable({ status: 'failed', attempts: 1, claimed_at: now }, now)).toBe(true)
    expect(reclaimable({ status: 'failed', attempts: 4, claimed_at: now }, now)).toBe(false)
    expect(reclaimable({ status: 'sending', attempts: 1, claimed_at: ago(SUMMARY_STALE_MS - 1) }, now)).toBe(false)
    expect(reclaimable({ status: 'sending', attempts: 1, claimed_at: ago(SUMMARY_STALE_MS + 1) }, now)).toBe(true)
    expect(reclaimable({ status: 'sending', attempts: 4, claimed_at: ago(SUMMARY_STALE_MS + 1) }, now)).toBe(false)
    expect(reclaimable({ status: 'sent', attempts: 1, claimed_at: ago(SUMMARY_STALE_MS + 1) }, now)).toBe(false)
    expect(reclaimable({ status: 'empty', attempts: 1, claimed_at: ago(SUMMARY_STALE_MS + 1) }, now)).toBe(false)
  })
})

describe('comparedPeriod', () => {
  it('is the month before, and nothing for a week', () => {
    expect(comparedPeriod({ kind: 'week', from: '2026-11-23', to: '2026-11-29', key: '2026-11-23' })).toBeNull()
    expect(comparedPeriod({ kind: 'month', from: '2026-03-01', to: '2026-03-31', key: '2026-03' })).toEqual({ kind: 'month', from: '2026-02-01', to: '2026-02-28', key: '2026-02' })
  })
})

const week = { kind: 'week' as const, from: '2026-11-23', to: '2026-11-29', key: '2026-11-23' }
const input = (over: Partial<SummaryInput> = {}): SummaryInput => ({
  period: week,
  purchases: 3,
  categories: [{ key: 'Groceries', amount: 6000 }, { key: 'Groceries/Snacks', amount: 1200 }, { key: 'Transport', amount: 4000 }],
  previous: null,
  recurring: [],
  questions: 0,
  caps: [],
  ...over,
})

describe('summaryQuestions', () => {
  it('counts what came up in purchases, not connecting, an unused key or a passed cap', () => {
    expect(summaryQuestions(['connect', 'unused_key', 'cap'])).toBe(0)
    expect(summaryQuestions(['duplicate', 'missing_charge', 'cap', 'connect'])).toBe(2)
  })
})

describe('buildSummary', () => {
  it('says nothing for a period without purchases or open questions', () => {
    expect(buildSummary(input({ purchases: 0, categories: [] }))).toBeNull()
    expect(buildSummary(input({ purchases: 0, categories: [], questions: 1 }))?.total).toBe(0)
  })

  it('totals the top-level categories, largest first', () => {
    const summary = buildSummary(input())!
    expect(summary.total).toBe(10000)
    expect(summary.categories).toEqual([{ name: 'Groceries', amount: 6000 }, { name: 'Transport', amount: 4000 }])
    expect(summary.rest).toBe(0)
  })

  it('lists five categories and puts the rest together, unless only one would be left', () => {
    const seven = Array.from({ length: 7 }, (_, i) => ({ key: `C${i}`, amount: 1000 - i }))
    const summary = buildSummary(input({ categories: seven }))!
    expect(summary.categories.map((c) => c.name)).toEqual(['C0', 'C1', 'C2', 'C3', 'C4'])
    expect(summary.rest).toBe(995 + 994)
    expect(buildSummary(input({ categories: seven.slice(0, 6) }))!.categories).toHaveLength(6)
  })

  it('keeps caps from 80% and sorts recurring bills by date', () => {
    const summary = buildSummary(input({
      caps: [
        { name: 'Groceries', amount: 10000, spent: 7900, period: 'month' },
        { name: 'Transport', amount: 10000, spent: 8000, period: 'month' },
        { name: 'Car', amount: 10000, spent: 12000, period: 'year' },
      ],
      recurring: [{ merchant: 'Rent', amount: 100000, date: '2026-11-28' }, { merchant: 'Phone', amount: 5000, date: '2026-11-24' }],
    }))!
    expect(summary.caps).toEqual([
      { name: 'Transport', amount: 10000, spent: 8000, period: 'month', over: false },
      { name: 'Car', amount: 10000, spent: 12000, period: 'year', over: true },
    ])
    expect(summary.recurring.map((r) => r.merchant)).toEqual(['Phone', 'Rent'])
  })
})

// Intl separates with no-break and thin spaces; the assertions are written with plain ones.
const plain = (text: string) => text.replace(/[\u00a0\u2009\u202f]/g, ' ')

const links = { app: 'https://kept-ledger.com/app', unsubscribe: 'https://kept-ledger.com/unsubscribe/abc/week' }

describe('summaryEmail', () => {
  it('leads with the total, and links the reports and unsubscribe', () => {
    const summary = buildSummary(input({ questions: 2, recurring: [{ merchant: 'Phone <Co>', amount: 5000, date: '2026-11-24' }], caps: [{ name: 'Transport', amount: 4500, spent: 4000, period: 'month' }] }))!
    const email = summaryEmail(summary, 'USD', links)
    email.text = plain(email.text)
    expect(email.subject).toBe('Your week in Kept: $100.00')
    expect(email.text).toContain('Nov 23 – 29, 2026')
    expect(email.text).toContain('Nov 23 – 29, 2026\n\nYou spent $100.00.\n\nGroceries')
    expect(email.text).toContain('Groceries: $60.00')
    expect(email.text).toContain('- Phone <Co>, $50.00, Nov 24')
    expect(email.text).toContain('- Transport: $40.00 of the $45.00 monthly cap')
    expect(email.text).toContain('2 questions are waiting for you.\nhttps://kept-ledger.com/app/notifications')
    expect(email.text).toContain('Unsubscribe: https://kept-ledger.com/unsubscribe/abc/week')
    expect(email.html).toContain('Phone &lt;Co&gt;')
    expect(email.html).toContain('href="https://kept-ledger.com/app/reports/mine"')
  })

  it('shows a leftover of either sign, so the rows add up to the total', () => {
    const categories = [...Array.from({ length: 6 }, (_, i) => ({ key: `C${i}`, amount: 2000 })), { key: 'Refunds', amount: -5000 }]
    const email = summaryEmail(buildSummary(input({ categories }))!, 'USD', links)
    expect(plain(email.text)).toContain('Everything else: -$30.00')
  })

  it('leaves out the change when there is nothing to compare', () => {
    const month = { kind: 'month' as const, from: '2026-11-01', to: '2026-11-30', key: '2026-11' }
    const email = summaryEmail(buildSummary(input({ period: month, previous: 0 }))!, 'USD', links)
    expect(email.text).not.toContain('the month before')
    const empty = summaryEmail(buildSummary(input({ purchases: 0, categories: [], questions: 1 }))!, 'USD', links)
    expect(empty.text).toContain("You didn't log any purchases.")
    expect(empty.text).toContain('1 question is waiting for you.')
  })

  it('names the month and writes Russian', () => {
    const month = { kind: 'month' as const, from: '2026-11-01', to: '2026-11-30', key: '2026-11' }
    const email = summaryEmail(buildSummary(input({ period: month, previous: 12000, questions: 5 }))!, 'RUB', links, 'ru')
    email.text = plain(email.text)
    expect(plain(email.subject)).toBe('Ваш ноябрь в Kept: 100,00 ₽')
    expect(email.text).toContain('На 20,00 ₽ меньше, чем в прошлом месяце.')
    expect(email.text).toContain('5 вопросов ждут вашего ответа.')
    expect(email.html).toContain('<html lang="ru">')
    expect(summaryEmail(buildSummary(input({ questions: 2 }))!, 'RUB', links, 'ru').text).toContain('2 вопроса ждут вашего ответа.')
  })

  it('goes out with one-click unsubscribe headers, an idempotency key and a timeout', async () => {
    const bodies: Record<string, unknown>[] = []
    const calls: RequestInit[] = []
    const fetch = (async (_url: string, init: RequestInit) => { calls.push(init); bodies.push(JSON.parse(String(init.body))); return new Response('{}') }) as typeof globalThis.fetch
    await resendMailer({ apiKey: 're_test', from: 'Kept <noreply@kept-ledger.com>', fetch }).sendSummary({ to: 'sam@example.com', key: 'summary/u1/week/2026-11-23', summary: buildSummary(input())!, currency: 'USD', links })
    expect(calls[0]!.signal).toBeInstanceOf(AbortSignal)
    expect((calls[0]!.headers as Record<string, string>)['idempotency-key']).toBe('summary/u1/week/2026-11-23')
    expect(bodies[0]!.headers).toEqual({ 'List-Unsubscribe': `<${links.unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' })
  })

  it('tells going too fast apart from other refusals, a quota included', async () => {
    const answer = (status: number, body: string) => (async () => new Response(body, { status })) as typeof globalThis.fetch
    const send = (fetch: typeof globalThis.fetch) => resendMailer({ apiKey: 're_test', from: 'x', fetch }).sendSummary({ to: 'a@b.c', key: 'k', summary: buildSummary(input())!, currency: 'USD', links })
    await expect(send(answer(429, '{"name":"rate_limit_exceeded"}'))).rejects.toBeInstanceOf(MailRateLimited)
    const quota = send(answer(429, '{"name":"daily_quota_exceeded"}'))
    await expect(quota).rejects.toThrow('(429)')
    await expect(quota).rejects.not.toBeInstanceOf(MailRateLimited)
    await expect(send(answer(409, '{"name":"invalid_idempotent_request"}'))).rejects.toThrow('(409)')
  })
})
