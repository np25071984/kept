// English and Russian (VISION.md §4.C). The member's choice wins, then a cookie for signed-out pages, then the browser's.

const LANGUAGES = ['en', 'ru'] as const
export type Language = (typeof LANGUAGES)[number]

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value)
}

// The first supported language in an Accept-Language header, else English.
export function fromAcceptLanguage(header: string | undefined): Language {
  return statedLanguage(undefined, header) ?? 'en'
}

// The language a request names: the cookie, else the first supported one in Accept-Language; null when neither names
// one. Saved to a new account only when named, so an empty one keeps following the browser.
export function statedLanguage(cookie: string | undefined, accept: string | undefined): Language | null {
  if (isLanguage(cookie)) return cookie
  for (const part of (accept ?? '').split(',')) {
    const code = part.trim().split(';')[0]!.slice(0, 2).toLowerCase()
    if (isLanguage(code)) return code
  }
  return null
}

export function pickLanguage(saved: string | null | undefined, cookie: string | undefined, accept: string | undefined): Language {
  if (isLanguage(saved)) return saved
  if (isLanguage(cookie)) return cookie
  return fromAcceptLanguage(accept)
}

export const SEED_CATEGORIES_RU = ['Продукты', 'Кафе и рестораны', 'Машина', 'Жильё', 'Здоровье', 'Одежда', 'Путешествия', 'Другое']
