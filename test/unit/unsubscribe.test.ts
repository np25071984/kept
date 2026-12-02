import { describe, expect, it } from 'vitest'
import { askPage, brokenPage, donePage } from '../../src/http/unsubscribe.js'

describe('unsubscribe pages', () => {
  it('asks before unsubscribing, and offers both only when both are on', () => {
    const page = askPage('en', '/unsubscribe/abc/week', 'week', true)
    expect(page).toContain('Unsubscribe from the weekly summary?')
    expect(page).toContain('name="all" value="1"')
    expect(askPage('en', '/unsubscribe/abc/week', 'week', false)).not.toContain('name="all"')
    expect(askPage('ru', '/unsubscribe/abc/month', 'month', false)).toContain('Отписаться от ежемесячной сводки?')
  })

  it('confirms what was turned off', () => {
    expect(donePage('en', 'all')).toContain('Kept won&#39;t send you summaries any more.')
    expect(donePage('ru', 'week')).toContain('еженедельную сводку')
    expect(brokenPage('en')).toContain('This link doesn&#39;t work')
  })
})
