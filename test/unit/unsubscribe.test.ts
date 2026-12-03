import { describe, expect, it } from 'vitest'
import { askPage, brokenPage, donePage, othersOn, unsubscribeChoice } from '../../src/http/unsubscribe.js'

describe('unsubscribeChoice', () => {
  it('turns off the link\'s summary, or both when the page asks for all', () => {
    expect(unsubscribeChoice('List-Unsubscribe=One-Click', 'week')).toBe('week')
    expect(unsubscribeChoice('all=1', 'week')).toBe('all')
    expect(unsubscribeChoice('', 'month')).toBe('month')
    const multipart = '--b\r\nContent-Disposition: form-data; name="List-Unsubscribe"\r\n\r\nOne-Click\r\n--b--\r\n'
    expect(unsubscribeChoice(multipart, 'month')).toBe('month')
  })
})

describe('unsubscribe pages', () => {
  it('asks before unsubscribing, and offers both only when both are on', () => {
    const page = askPage('en', '/unsubscribe/abc/week', 'week', true)
    expect(page).toContain('Unsubscribe from the weekly summary?')
    expect(page).toContain('name="all" value="1"')
    expect(askPage('en', '/unsubscribe/abc/week', 'week', false)).not.toContain('name="all"')
    expect(askPage('ru', '/unsubscribe/abc/month', 'month', false)).toContain('Отписаться от ежемесячной сводки?')
  })

  it('confirms what was turned off', () => {
    expect(donePage('en', 'all')).toContain('Kept won&#39;t send you summaries or the year in review any more.')
    expect(donePage('ru', 'week')).toContain('еженедельную сводку')
    expect(brokenPage('en')).toContain('This link doesn&#39;t work')
  })
})

describe('the year in review link', () => {
  it('asks about the review and offers all when another email is on', () => {
    expect(askPage('en', '/unsubscribe/abc/year', 'year', false)).toContain('Unsubscribe from the year in review?')
    expect(askPage('ru', '/unsubscribe/abc/year', 'year', false)).toContain('Отписаться от итогов года?')
    expect(donePage('en', 'year')).toContain('send you the year in review any more')
    expect(othersOn({ weekly: false, monthly: false, yearly: true }, 'year')).toBe(false)
    expect(othersOn({ weekly: false, monthly: true, yearly: true }, 'year')).toBe(true)
    expect(othersOn({ weekly: false, monthly: false, yearly: true }, 'week')).toBe(true)
  })
})
