import { describe, expect, it } from 'vitest'
import { assistantTab } from '../../web/src/lib/assistants.js'

describe('connect tabs', () => {
  it('opens the tab the address names', () => {
    expect(assistantTab('chatgpt')).toBe('chatgpt')
    expect(assistantTab('other')).toBe('other')
  })

  it('opens Claude when the address names no tab or an unknown one', () => {
    expect(assistantTab(null)).toBe('claude')
    expect(assistantTab('copilot')).toBe('claude')
    expect(assistantTab('ChatGPT')).toBe('claude')
  })
})
