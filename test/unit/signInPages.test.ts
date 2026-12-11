import { describe, expect, it } from 'vitest'
import { waitPhrase } from '../../src/i18n.js'
import { codePage, emailPage } from '../../src/oauth/pages.js'

describe('codePage', () => {
  it('says where a code that never arrived may be, in both languages', () => {
    expect(codePage('en', 'uid', 'sam@example.com')).toContain("Can't find it? Check your spam or junk folder.")
    expect(codePage('ru', 'uid', 'sam@example.com')).toContain('Не можете найти письмо?')
  })
})

describe('waitPhrase', () => {
  it('rounds a wait up to whole minutes, in both languages', () => {
    expect(waitPhrase('en', 4 * 60_000 + 1)).toBe('in 5 minutes')
    expect(waitPhrase('en', 1)).toBe('in 1 minute')
    expect(waitPhrase('ru', 5 * 60_000)).toBe('через 5 минут')
    expect(waitPhrase('ru', 60_000)).toBe('через 1 минуту')
    expect(waitPhrase('ru', 2 * 60_000)).toBe('через 2 минуты')
  })

  it('says an hour once the wait reaches 60 minutes', () => {
    expect(waitPhrase('en', 59 * 60_000 + 1)).toBe('in 1 hour')
    expect(waitPhrase('ru', 60 * 60_000)).toBe('через 1 час')
  })
})

describe('emailPage', () => {
  it('fills in the error\'s placeholders after translating it', () => {
    const error = { text: 'Too many codes were requested. Try again {when}.', vars: { when: waitPhrase('ru', 5 * 60_000) } }
    expect(emailPage('ru', 'uid', null, error)).toContain('Запрошено слишком много кодов. Попробуйте через 5 минут.')
  })
})
