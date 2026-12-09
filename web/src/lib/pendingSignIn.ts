// A sign-in waiting for its callback: the PKCE verifier and the page to come back to, stored under the sign-in's
// state, so the callback finds the sign-in its URL names and another tab's can't take its place (IMPLEMENTATION.md §5.4).

export interface PendingSignIn {
  verifier: string
  returnTo: string
  created: number
}

const PREFIX = 'kept.sign_in.'
// Longer than the emailed code lives, so an entry outlasts every sign-in that can still finish.
export const PENDING_TTL_MS = 15 * 60_000

export const pendingKey = (state: string) => PREFIX + state

export function pendingValue(verifier: string, returnTo: string, now: number): string {
  return JSON.stringify({ verifier, returnTo, created: now } satisfies PendingSignIn)
}

// The stored sign-in, or null when it is missing, malformed or expired.
export function readPending(raw: string | null, now: number): PendingSignIn | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Partial<PendingSignIn> | null
    if (typeof value?.verifier !== 'string' || typeof value.returnTo !== 'string' || typeof value.created !== 'number') return null
    return now - value.created < PENDING_TTL_MS && value.created <= now ? (value as PendingSignIn) : null
  } catch {
    return null
  }
}

// Keys of abandoned sign-ins, given every stored key and its value.
export function abandonedKeys(entries: [string, string | null][], now: number): string[] {
  return entries.filter(([key, raw]) => key.startsWith(PREFIX) && !readPending(raw, now)).map(([key]) => key)
}
