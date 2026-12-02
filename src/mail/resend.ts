import type { Mailer } from '../ledger/households.js'
import { accountDeletedEmail, inviteEmail, inviteToMemberEmail, signInCodeEmail, summaryEmail, type Email } from './templates.js'

// Sends Kept's email through Resend's HTTP API (IMPLEMENTATION.md §6). A send that takes longer than the timeout fails.

const TIMEOUT_MS = 10_000

export function resendMailer(input: { apiKey: string; from: string; fetch?: typeof fetch }): Mailer {
  // `headers` carries List-Unsubscribe on a summary, so mail apps show their own unsubscribe button (RFC 8058).
  const send = async (to: string, email: Email, headers?: Record<string, string>) => {
    const response = await (input.fetch ?? fetch)('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${input.apiKey}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({ from: input.from, to: [to], subject: email.subject, text: email.text, html: email.html, ...(headers && { headers }) }),
    })
    if (!response.ok) throw new Error(`Resend refused the email (${response.status}): ${(await response.text()).slice(0, 200)}`)
  }
  return {
    sendInvite: (invite) => send(invite.to, inviteEmail(invite, invite.language)),
    sendInviteToMember: (invite) => send(invite.to, inviteToMemberEmail(invite, invite.language)),
    sendSignInCode: ({ to, code, language }) => send(to, signInCodeEmail(code, language)),
    sendAccountDeleted: ({ to, by, language }) => send(to, accountDeletedEmail(by, language)),
    sendSummary: ({ to, summary, currency, links, language }) => send(to, summaryEmail(summary, currency, links, language), {
      'List-Unsubscribe': `<${links.unsubscribe}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    }),
  }
}
