// A sign-in waiting for its callback: the PKCE verifier and the page to come back to, stored under the sign-in's
// state, so the callback finds the sign-in its URL names and another tab's can't take its place (IMPLEMENTATION.md §5.4).

export interface PendingSignIn {
  verifier: string
  returnTo: string
  created: number
}

const PREFIX = 'kept.sign_in.'
// As long as the server keeps the sign-in open (the Interaction TTL, src/oauth/provider.ts).
export const PENDING_TTL_MS = 60 * 60_000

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
    // A clock set back mid-sign-in makes the age negative; the server's own TTL still bounds it.
    return now - value.created < PENDING_TTL_MS ? (value as PendingSignIn) : null
  } catch {
    return null
  }
}

// Keys of abandoned sign-ins, given every stored key and its value. A key another tab removed mid-scan reads as null.
export function abandonedKeys(entries: [string | null, string | null][], now: number): string[] {
  return entries.filter((entry): entry is [string, string | null] => entry[0]?.startsWith(PREFIX) === true && !readPending(entry[1], now)).map(([key]) => key)
}
