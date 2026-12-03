import type { Mailer } from '../ledger/households.js'
import { summaryEmail, yearReviewEmail } from './templates.js'

// Writes emails to the log instead of sending them, when no email provider is configured (DEVELOPMENT.md).
export function logMailer(log: (message: string) => void = console.log): Mailer {
  return {
    async sendInvite({ to, connect, inviter, household }) {
      log(`Invite for ${to}: ${inviter} invited you to ${household} on Kept. Add ${connect} to your AI assistant and sign in with this email.`)
    },
    async sendInviteToMember({ to, inviter, household }) {
      log(`Invite for ${to}: ${inviter} invited you to ${household} on Kept, but this email already has an account.`)
    },
    async sendSignInCode({ to, code, link }) {
      log(`Sign-in code for ${to}: ${code} (or open ${link} in the same browser)`)
    },
    async sendAccountDeleted({ to, by }) {
      log(`Account deleted for ${to}, by ${by === 'self' ? 'its member' : 'an owner'}.`)
    },
    async sendSummary({ to, summary, currency, links, language }) {
      log(`Summary for ${to}:\n${summaryEmail(summary, currency, links, language).text}`)
    },
    async sendYearReview({ to, review, currency, links, language }) {
      log(`Year in review for ${to}:\n${yearReviewEmail(review, currency, links, language).text}`)
    },
  }
}
