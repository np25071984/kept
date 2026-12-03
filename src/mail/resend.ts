import { MailRateLimited, type Mailer } from '../ledger/households.js'
import { accountDeletedEmail, inviteEmail, inviteToMemberEmail, signInCodeEmail, summaryEmail, yearReviewEmail, type Email } from './templates.js'

// Sends Kept's email through Resend's HTTP API (IMPLEMENTATION.md §6).

// The scheduler stops waiting on Resend for a summary after this long. Sign-in codes and invites wait for the answer, so
// a member never sees an error for an email that still arrives.
const SUMMARY_TIMEOUT_MS = 10_000

interface SendOptions {
  // List-Unsubscribe on a summary, so mail apps show their own unsubscribe button (RFC 8058).
  emailHeaders?: Record<string, string>
  // Resend delivers one email per key for 24 hours, so a summary retried after a timeout isn't sent twice.
  idempotencyKey?: string
  timeoutMs?: number
}

// A 429 for going past Resend's requests a second, as opposed to its daily or monthly quota.
export function rateLimited(status: number, body: string): boolean {
  return status === 429 && body.includes('rate_limit_exceeded')
}

export function resendMailer(input: { apiKey: string; from: string; fetch?: typeof fetch }): Mailer {
  const send = async (to: string, email: Email, options: SendOptions = {}) => {
    const response = await (input.fetch ?? fetch)('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${input.apiKey}`, 'content-type': 'application/json', ...(options.idempotencyKey && { 'idempotency-key': options.idempotencyKey }) },
      ...(options.timeoutMs && { signal: AbortSignal.timeout(options.timeoutMs) }),
      body: JSON.stringify({ from: input.from, to: [to], subject: email.subject, text: email.text, html: email.html, ...(options.emailHeaders && { headers: options.emailHeaders }) }),
    })
    if (response.ok) return
    const body = await response.text()
    const message = `Resend refused the email (${response.status}): ${body.slice(0, 200)}`
    throw rateLimited(response.status, body) ? new MailRateLimited(message) : new Error(message)
  }
  const periodic = (key: string, unsubscribe: string) => ({
    emailHeaders: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    idempotencyKey: key,
    timeoutMs: SUMMARY_TIMEOUT_MS,
  })
  return {
    sendInvite: (invite) => send(invite.to, inviteEmail(invite, invite.language)),
    sendInviteToMember: (invite) => send(invite.to, inviteToMemberEmail(invite, invite.language)),
    sendSignInCode: ({ to, code, language }) => send(to, signInCodeEmail(code, language)),
    sendAccountDeleted: ({ to, by, language }) => send(to, accountDeletedEmail(by, language)),
    sendSummary: ({ to, key, summary, currency, links, language }) => send(to, summaryEmail(summary, currency, links, language), periodic(key, links.unsubscribe)),
    sendYearReview: ({ to, key, review, currency, links, language }) => send(to, yearReviewEmail(review, currency, links, language), periodic(key, links.unsubscribe)),
  }
}
