import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { formFromTransaction, patchFromForm, restCents, validateForm, type PurchaseForm } from '../../web/src/lib/editor.js'
import { formatDate, formatMoney, parseAmount } from '../../web/src/lib/money.js'
import { abandonedKeys, PENDING_TTL_MS, pendingKey, pendingValue, readPending } from '../../web/src/lib/pendingSignIn.js'
import { challengeFor, randomString } from '../../web/src/lib/pkce.js'
import type { Transaction } from '../../web/src/lib/types.js'

const target: Transaction = {
  id: 't1', date: '2026-10-25', occurred_at: null, timezone: 'America/New_York', amount: 40, merchant: 'Target', notes: null, private: false,
  category: 'Groceries', repeat_id: null, checked_groups: [], sources: [],
  line_items: [
    { amount: 22, category: 'Clothing', item: 'shoes', notes: null, rest: false, spent_for: [{ cost_center: 'Zoe', share: null }] },
    { amount: 18, category: 'Groceries', item: null, notes: null, rest: true, spent_for: [{ cost_center: 'Hyundai', share: 0.58 }, { cost_center: 'Kia', share: null }] },
  ],
}

describe('purchase editor', () => {
  it('edits the explicit lines and treats the rest line as what they leave', () => {
    const form = formFromTransaction(target)
    expect(form).toMatchObject({ amount: '40.00', category: 'Groceries', lines: [{ amount: '22.00', category: 'Clothing', item: 'shoes' }] })
    expect(form.spent_for).toEqual([{ cost_center: 'Hyundai', share: '58' }, { cost_center: 'Kia', share: '' }])
    expect(restCents(form)).toBe(1800)
    expect(validateForm(form)).toEqual([])
  })

  it('turns the form back into a PATCH body', () => {
    const form: PurchaseForm = { ...formFromTransaction(target), amount: '41.20', merchant: ' Target ', notes: '' }
    expect(patchFromForm(form)).toEqual({
      date: '2026-10-25', amount: 41.2, merchant: 'Target', notes: null, private: false, category: 'Groceries',
      spent_for: [{ cost_center: 'Hyundai', share: 0.58 }, { cost_center: 'Kia' }],
      line_items: [{ amount: 22, category: 'Clothing', item: 'shoes', spent_for: [{ cost_center: 'Zoe' }] }],
    })
  })

  it('saves amounts written with a decimal comma as the user meant them', () => {
    const form = formFromTransaction(target)
    const lines = (amounts: string[]) => form.lines.map((line, i) => ({ ...line, amount: amounts[i]! }))
    expect(validateForm({ ...form, amount: '1 234,50', lines: lines(['22,25']) })).toEqual([])
    const patch = patchFromForm({ ...form, amount: '1 234,50', lines: lines(['22,25']) })
    expect(patch.amount).toBe(1234.5)
    expect(patch.line_items[0]!.amount).toBe(22.25)
    expect(patchFromForm({ ...form, amount: '12,50', lines: lines(['1,234.50']) })).toMatchObject({ amount: 12.5, line_items: [{ amount: 1234.5 }] })
  })

  it('explains what is wrong before anything is sent', () => {
    const form = formFromTransaction(target)
    expect(validateForm({ ...form, amount: '20' })).toContain('The lines add up to more than the amount.')
    expect(validateForm({ ...form, category: '' })).toContain('Pick a category for the rest of the amount.')
    expect(validateForm({ ...form, amount: 'abc' })).toContain('The amount must be a number above zero, like 12.50.')
    expect(validateForm({ ...form, spent_for: [{ cost_center: 'Hyundai', share: '70' }, { cost_center: 'Kia', share: '40' }] })).toContain('Shares for the rest add up to more than 100%.')
    expect(validateForm({ ...form, spent_for: [{ cost_center: 'Hyundai', share: '50' }, { cost_center: 'hyundai', share: '' }] })).toContain('Someone or something appears twice for the rest.')
  })
})

describe('money and dates', () => {
  it('parses what people type and formats for display', () => {
    expect(parseAmount('$1,234.5')).toBe(123450)
    expect(parseAmount('12.345')).toBeNull()
    expect(formatMoney(10.79, 'USD')).toBe('$10.79')
    expect(formatDate('2026-10-25')).toBe('Sun, Oct 25, 2026')
  })
})

describe('PKCE', () => {
  it('derives the S256 challenge: base64url of the verifier\'s SHA-256, unpadded', async () => {
    const verifier = randomString()
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(await challengeFor(verifier)).toBe(createHash('sha256').update(verifier).digest('base64url'))
  })
})

describe('pending sign-in', () => {
  const now = 1_800_000_000_000
  it('reads back what was stored, under the sign-in\'s state', () => {
    expect(pendingKey('abc')).toBe('kept.sign_in.abc')
    expect(readPending(pendingValue('v1', '/purchases', now), now + 60_000)).toEqual({ verifier: 'v1', returnTo: '/purchases', created: now })
  })
  it('refuses a missing, malformed or expired entry, and tolerates a clock set back', () => {
    expect(readPending(null, now)).toBeNull()
    expect(readPending('{', now)).toBeNull()
    expect(readPending('null', now)).toBeNull()
    expect(readPending(JSON.stringify({ verifier: 'v1', created: now }), now)).toBeNull()
    expect(readPending(pendingValue('v1', '/', now), now + PENDING_TTL_MS)).toBeNull()
    expect(readPending(pendingValue('v1', '/', now + 60_000), now)).toMatchObject({ verifier: 'v1' })
  })
  it('lists only the sign-ins that can no longer finish', () => {
    const entries: [string | null, string | null][] = [
      [null, null],
      ['kept.sign_in.live', pendingValue('v1', '/', now - PENDING_TTL_MS + 60_000)],
      ['kept.sign_in.old', pendingValue('v2', '/', now - PENDING_TTL_MS)],
      ['kept.sign_in.junk', 'x'],
      ['kept.refresh_token', 'r1'],
    ]
    expect(abandonedKeys(entries, now)).toEqual(['kept.sign_in.old', 'kept.sign_in.junk'])
  })
})

describe('household vocabulary', () => {
  it('lists categories under their parents', async () => {
    const { categoryTree } = await import('../../web/src/lib/vocabulary.js')
    expect(categoryTree(['Groceries', 'Car/Fuel', 'Car', 'Car/Fuel/Diesel', 'car wash']).map((row) => `${'-'.repeat(row.depth)}${row.name}`)).toEqual([
      'Car', '-Fuel', '--Diesel', 'car wash', 'Groceries',
    ])
  })

  it('builds note and watch bodies', async () => {
    const { noteBody, watchBody } = await import('../../web/src/lib/vocabulary.js')
    expect(noteBody('  ')).toBeNull()
    expect(noteBody(' Costco is always groceries ')).toEqual({ text: 'Costco is always groceries' })
    expect(watchBody({ category: 'Groceries/Alcohol', item: 'ignored' })).toEqual({ category: 'Groceries/Alcohol' })
    expect(watchBody({ category: '', item: ' snacks ' })).toEqual({ item: 'snacks' })
    expect(watchBody({ category: '', item: '' })).toBeNull()
  })
})

describe('recurring cadence', () => {
  it('reads like the mockup', async () => {
    const { cadence, ordinal } = await import('../../web/src/lib/recurring.js')
    expect([1, 2, 3, 11, 12, 13, 21, 27].map(ordinal)).toEqual(['1st', '2nd', '3rd', '11th', '12th', '13th', '21st', '27th'])
    expect(cadence({ frequency: 'monthly', interval: 1, anchor: '2026-01-27' })).toBe('Monthly on the 27th')
    expect(cadence({ frequency: 'monthly', interval: 6, anchor: '2026-04-20' })).toBe('Every 6 months')
    expect(cadence({ frequency: 'weekly', interval: 2, anchor: '2026-10-30' })).toBe('Every 2 weeks on Friday')
    expect(cadence({ frequency: 'yearly', interval: 1, anchor: '2026-03-03' })).toBe('Yearly on Mar 3')
  })
})

describe('amounts as typed', () => {
  it('reads English and Russian decimal marks', async () => {
    const { parseAmount } = await import('../../web/src/lib/money.js')
    expect(parseAmount('1,234.50')).toBe(123450)
    expect(parseAmount('12,50')).toBe(1250)
    expect(parseAmount('1 234,5')).toBe(123450)
    expect(parseAmount('$900')).toBe(90000)
  })
})
