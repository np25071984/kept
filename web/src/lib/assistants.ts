// The assistants Settings → Assistants & keys has connect steps for, in tab order (VISION.md §4.B).
export const ASSISTANT_TABS = ['claude', 'chatgpt', 'gemini', 'other'] as const
export type AssistantTab = (typeof ASSISTANT_TABS)[number]

// The tab the address picks: Claude when it names none or one Kept doesn't know.
export const assistantTab = (param: string | null): AssistantTab => ASSISTANT_TABS.find((tab) => tab === param) ?? 'claude'
