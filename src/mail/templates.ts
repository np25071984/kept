import type { Language } from '../domain/language.js'
import { formatAmount } from '../domain/money.js'
import type { SpendingSummary } from '../domain/summaryEmail.js'
import { startedMonth, type YearEmail } from '../domain/yearReview.js'
import { tr } from '../i18n.js'

// The emails Kept sends: subject, plain text and HTML. Pure, so their wording is unit-tested (IMPLEMENTATION.md §5.4).

export interface Email {
  subject: string
  text: string
  html: string
}

function escape(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

function layout(lang: Language, body: string): string {
  return `<!doctype html><html lang="${lang}"><body style="margin:0;padding:24px;background:#fafaf7;font:16px/1.5 system-ui,-apple-system,sans-serif;color:#1d1d1b">
<div style="max-width:440px;margin:0 auto"><div style="font-weight:700;color:#2f6b4f;margin-bottom:16px">Kept</div>${body}</div></body></html>`
}

// The code stays one run of digits next to the word "code" in the subject and the first line: phones detect it there
// and offer "Copy code" in the notification. Letter-spacing keeps the big copy readable without breaking the run.
export function signInCodeEmail(code: string, lang: Language = 'en'): Email {
  const line = tr(lang, 'Kept sign-in code: {code}', { code })
  const note = tr(lang, "Type it on the sign-in page. It works for 10 minutes. If you didn't try to sign in, ignore this email.")
  return {
    subject: line,
    text: `${line}\n\n${note}`,
    html: layout(lang, `<p>${escape(line)}</p>
<p style="font-size:32px;font-weight:700;letter-spacing:0.15em;margin:8px 0 16px">${escape(code)}</p>
<p style="color:#6b6b66">${escape(note)}</p>`),
  }
}

// `connect` is the MCP address; the web app lives next to it.
export function inviteEmail(input: { connect: string; inviter: string; household: string }, lang: Language = 'en'): Email {
  const app = `${input.connect.replace(/\/mcp$/, '')}/app/`
  const vars = { inviter: input.inviter, household: input.household }
  const add = tr(lang, 'Add this address to your AI assistant (Claude, ChatGPT or Gemini) as a custom connector, and sign in with this email:')
  const stays = tr(lang, 'Your purchases stay yours; the household shares categories, people & things, and totals.')
  return {
    subject: tr(lang, '{inviter} invited you to {household} on Kept', vars),
    text: [tr(lang, '{inviter} invited you to track spending with {household} on Kept.', vars), '', add, input.connect, '', tr(lang, 'Or sign in on the web: {app}', { app }), '', stays].join('\n'),
    html: layout(lang, `<p>${escape(tr(lang, '{inviter} invited you to track spending with {household} on Kept.', vars))}</p>
<p>${escape(add)}</p>
<p style="font-family:ui-monospace,monospace;background:#fff;border:1px solid #d9d9d2;border-radius:8px;padding:10px 12px;word-break:break-all">${escape(input.connect)}</p>
<p>${tr(lang, 'Or {link}.', { link: `<a href="${escape(app)}" style="color:#2f6b4f">${escape(tr(lang, 'sign in on the web'))}</a>` })}</p>
<p style="color:#6b6b66">${escape(stays)}</p>`),
  }
}

// An invite to an email that already has an account: an account is in one household, so there is nothing to join.
export function inviteToMemberEmail(input: { inviter: string; household: string }, lang: Language = 'en'): Email {
  const vars = { inviter: input.inviter, household: input.household }
  const invited = tr(lang, '{inviter} invited you to track spending with {household} on Kept.', vars)
  const cannot = tr(lang, 'This email already has a Kept account, and an account belongs to one household, so it can\'t join. To join, ask {inviter} to invite another email.', vars)
  return {
    subject: tr(lang, '{inviter} invited you to {household} on Kept', vars),
    text: [invited, '', cannot].join('\n'),
    html: layout(lang, `<p>${escape(invited)}</p>
<p>${escape(cannot)}</p>`),
  }
}

// After a deletion: no link, since the account is gone, and an address to write to if the member didn't expect it.
export function accountDeletedEmail(by: 'self' | 'owner', lang: Language = 'en'): Email {
  const what = tr(lang, by === 'self' ? 'Your Kept account and the data you logged were deleted.' : 'An owner of your household removed your Kept account and the data you logged.')
  const backups = tr(lang, 'Copies can stay in backups for up to 30 days.')
  const contact = tr(lang, by === 'self' ? "If this wasn't you, write to support@kept-ledger.com right away." : 'Questions? Write to support@kept-ledger.com.')
  return {
    subject: tr(lang, 'Your Kept account was deleted'),
    text: [what, backups, '', contact].join('\n'),
    html: layout(lang, `<p>${escape(what)} ${escape(backups)}</p>
<p style="color:#6b6b66">${escape(contact)}</p>`),
  }
}

export interface SummaryLinks {
  // The web app, e.g. https://kept-ledger.com/app
  app: string
  unsubscribe: string
}

function locale(lang: Language): string {
  return lang === 'ru' ? 'ru-RU' : 'en-US'
}

function utc(date: string): Date {
  return new Date(`${date}T00:00:00Z`)
}

// "Nov 23 – 29, 2026" or "November 2026".
export function periodName(period: SpendingSummary['period'], lang: Language): string {
  if (period.kind === 'month') return new Intl.DateTimeFormat(locale(lang), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(utc(period.from))
  return new Intl.DateTimeFormat(locale(lang), { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).formatRange(utc(period.from), utc(period.to))
}

function shortDate(date: string, lang: Language): string {
  return new Intl.DateTimeFormat(locale(lang), { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(utc(date))
}

function questionsLine(n: number, lang: Language): string {
  if (lang === 'ru') {
    const form = new Intl.PluralRules('ru').select(n)
    const word = form === 'one' ? 'вопрос ждёт' : form === 'few' ? 'вопроса ждут' : 'вопросов ждут'
    return `${n} ${word} вашего ответа.`
  }
  return n === 1 ? '1 question is waiting for you.' : `${n} questions are waiting for you.`
}

// The weekly or monthly summary (VISION.md §4.C, "Summary emails"): the member's own spending, then what needs them.
export function summaryEmail(summary: SpendingSummary, currency: string, links: SummaryLinks, lang: Language = 'en'): Email {
  const money = (cents: number) => formatAmount(cents, currency, lang)
  const week = summary.period.kind === 'week'
  const name = periodName(summary.period, lang)
  const subject = week
    ? tr(lang, 'Your week in Kept: {amount}', { amount: money(summary.total) })
    : tr(lang, 'Your {month} in Kept: {amount}', { month: new Intl.DateTimeFormat(locale(lang), { month: 'long', timeZone: 'UTC' }).format(utc(summary.period.from)), amount: money(summary.total) })
  const spent = summary.total === 0 ? tr(lang, "You didn't log any purchases.") : tr(lang, 'You spent {amount}.', { amount: money(summary.total) })
  const before = tr(lang, 'the month before')
  const diff = summary.total - (summary.previous ?? 0)
  const change = !summary.previous || summary.total === 0 ? null
    : diff === 0 ? tr(lang, 'The same as {before}.', { before })
    : tr(lang, diff > 0 ? '{amount} more than {before}.' : '{amount} less than {before}.', { amount: money(Math.abs(diff)), before })
  const categories = [...summary.categories.map((c) => [c.name, money(c.amount)] as const), ...(summary.rest !== 0 ? [[tr(lang, 'Everything else'), money(summary.rest)] as const] : [])]
  const recurring = summary.recurring.map((r) => tr(lang, '{merchant}, {amount}, {date}', { merchant: r.merchant, amount: money(r.amount), date: shortDate(r.date, lang) }))
  const caps = summary.caps.map((c) => tr(lang, c.over
    ? (c.period === 'month' ? '{name}: {spent}, over the {amount} monthly cap' : '{name}: {spent}, over the {amount} yearly cap')
    : (c.period === 'month' ? '{name}: {spent} of the {amount} monthly cap' : '{name}: {spent} of the {amount} yearly cap'),
  { name: c.name, spent: money(c.spent), amount: money(c.amount) }))
  const questions = summary.questions > 0 ? questionsLine(summary.questions, lang) : null
  const reason = tr(lang, week ? 'You get this because you turned on the weekly summary in Settings → Profile.' : 'You get this because you turned on the monthly summary in Settings → Profile.')
  const unsubscribe = tr(lang, 'Unsubscribe')
  const reports = `${links.app}/reports/mine`
  const notifications = `${links.app}/notifications`

  const text = [
    name, '', spent, ...(change ? [change] : []),
    ...(categories.length ? ['', ...categories.map(([k, v]) => `${k}: ${v}`)] : []),
    ...(recurring.length ? ['', tr(lang, 'Recurring bills logged'), ...recurring.map((r) => `- ${r}`)] : []),
    ...(caps.length ? ['', tr(lang, 'Caps'), ...caps.map((c) => `- ${c}`)] : []),
    ...(questions ? ['', questions, notifications] : []),
    '', tr(lang, 'Your reports: {link}', { link: reports }),
    '', reason, `${unsubscribe}: ${links.unsubscribe}`,
  ].join('\n')

  const link = (href: string, label: string) => `<a href="${escape(href)}" style="color:#2f6b4f">${escape(label)}</a>`
  const heading = (label: string) => `<p style="font-weight:600;margin:20px 0 6px">${escape(label)}</p>`
  const list = (items: string[]) => `<ul style="margin:0;padding-left:20px">${items.map((i) => `<li>${escape(i)}</li>`).join('')}</ul>`
  const table = categories.length
    ? `<table style="width:100%;border-collapse:collapse;margin-top:12px">${categories.map(([k, v]) => `<tr><td style="padding:4px 0;border-top:1px solid #e6e6e0">${escape(k)}</td><td style="padding:4px 0;border-top:1px solid #e6e6e0;text-align:right;white-space:nowrap">${escape(v)}</td></tr>`).join('')}</table>`
    : ''
  const html = layout(lang, `<p style="color:#6b6b66;margin:0">${escape(name)}</p>
<p style="font-size:22px;font-weight:700;margin:4px 0">${escape(spent)}</p>
${change ? `<p style="color:#6b6b66;margin:0">${escape(change)}</p>` : ''}
${table}
${recurring.length ? heading(tr(lang, 'Recurring bills logged')) + list(recurring) : ''}
${caps.length ? heading(tr(lang, 'Caps')) + list(caps) : ''}
${questions ? `<p style="margin-top:20px">${escape(questions)} ${link(notifications, tr(lang, 'Answer them'))}</p>` : ''}
<p style="margin-top:20px">${link(reports, tr(lang, 'See your reports'))}</p>
<p style="color:#6b6b66;font-size:13px;margin-top:28px">${escape(reason)} ${link(links.unsubscribe, unsubscribe)}</p>`)
  return { subject, text, html }
}

function purchasesLine(amount: string, n: number, since: string | null, lang: Language): string {
  if (lang === 'ru') {
    const form = new Intl.PluralRules('ru').select(n)
    const word = form === 'one' ? 'покупку' : form === 'few' ? 'покупки' : 'покупок'
    return `Вы потратили ${amount} на ${n} ${word}${since ? ` с ${since}, когда начали пользоваться Kept` : ''}.`
  }
  const purchases = n === 1 ? '1 purchase' : `${n} purchases`
  return `You spent ${amount} on ${purchases}${since ? ` since you started in ${since}` : ''}.`
}

// The year in review (VISION.md §4.C, "Year in review"): the headline numbers and a link to the page with the rest.
export function yearReviewEmail(review: YearEmail, currency: string, links: SummaryLinks, lang: Language = 'en'): Email {
  const money = (cents: number) => formatAmount(cents, currency, lang)
  const year = String(review.year)
  const since = review.started && startedMonth(review.started, locale(lang))
  const subject = tr(lang, 'Your {year} in Kept: {amount}', { year, amount: money(review.total) })
  const spent = purchasesLine(money(review.total), review.purchases, since, lang)
  const diff = review.total - (review.previous ?? 0)
  const before = String(review.year - 1)
  const change = review.previous == null ? null
    : diff === 0 ? tr(lang, 'The same as in {year}.', { year: before })
    : tr(lang, diff > 0 ? '{amount} more than in {year}.' : '{amount} less than in {year}.', { amount: money(Math.abs(diff)), year: before })
  const heading = tr(lang, 'Your {year} in review', { year })
  const top = tr(lang, 'Where it went')
  const page = `${links.app}/review/${year}`
  const see = tr(lang, 'See your year')
  const reason = tr(lang, 'Kept sends this once a year, in January. You can turn it off in Settings → Profile.')
  const unsubscribe = tr(lang, 'Unsubscribe')
  const categories = review.categories.map((c) => [c.name, money(c.amount)] as const)

  const text = [
    heading, '', spent, ...(change ? [change] : []),
    ...(categories.length ? ['', top, ...categories.map(([k, v]) => `${k}: ${v}`)] : []),
    '', `${see}: ${page}`,
    '', reason, `${unsubscribe}: ${links.unsubscribe}`,
  ].join('\n')

  const link = (href: string, label: string) => `<a href="${escape(href)}" style="color:#2f6b4f">${escape(label)}</a>`
  const table = categories.length
    ? `<p style="font-weight:600;margin:20px 0 6px">${escape(top)}</p><table style="width:100%;border-collapse:collapse">${categories.map(([k, v]) => `<tr><td style="padding:4px 0;border-top:1px solid #e6e6e0">${escape(k)}</td><td style="padding:4px 0;border-top:1px solid #e6e6e0;text-align:right;white-space:nowrap">${escape(v)}</td></tr>`).join('')}</table>`
    : ''
  const html = layout(lang, `<p style="color:#6b6b66;margin:0">${escape(heading)}</p>
<p style="font-size:22px;font-weight:700;margin:4px 0">${escape(spent)}</p>
${change ? `<p style="color:#6b6b66;margin:0">${escape(change)}</p>` : ''}
${table}
<p style="margin-top:24px"><a href="${escape(page)}" style="display:inline-block;background:#2f6b4f;color:#fafaf7;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px">${escape(see)}</a></p>
<p style="color:#6b6b66;font-size:13px;margin-top:28px">${escape(reason)} ${link(links.unsubscribe, unsubscribe)}</p>`)
  return { subject, text, html }
}
