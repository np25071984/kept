import type { FastifyReply } from 'fastify'
import { isLanguage, type Language } from '../domain/language.js'
import { tr } from '../i18n.js'
import { unsubscribe, type Subscriber, type Unsubscribe } from '../ledger/summaryEmails.js'
import { requestLanguage } from '../oauth/language.js'
import { escape, layout } from '../oauth/pages.js'
import type { Db } from '../db/db.js'
import type { App } from './app.js'

// The unsubscribe link in every summary email and the year in review (VISION.md §4.C, "Summary emails"). It works signed out: the token in it
// names the member. Opening it asks first, since mail scanners open links on their own; a mail app's one-click
// unsubscribe POSTs straight to it (RFC 8058).

const CSP = "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"

type Kind = 'week' | 'month' | 'year'
const KINDS: readonly string[] = ['week', 'month', 'year']

function name(lang: Language, kind: Kind): string {
  return tr(lang, { week: 'the weekly summary', month: 'the monthly summary', year: 'the year in review' }[kind])
}

// Whether the member gets any of the emails the link isn't for: the page then offers turning all of them off.
export function othersOn(member: Pick<Subscriber, 'weekly' | 'monthly' | 'yearly'>, kind: Kind): boolean {
  return (kind !== 'week' && member.weekly) || (kind !== 'month' && member.monthly) || (kind !== 'year' && member.yearly)
}

export function askPage(lang: Language, action: string, kind: Kind, otherOn: boolean): string {
  const title = tr(lang, 'Unsubscribe from {summary}?', { summary: name(lang, kind) })
  return layout(lang, title, `<h1>${escape(title)}</h1>
<p>${escape(tr(lang, kind === 'year' ? 'You can turn the year in review back on in Settings → Profile.' : 'You can turn it back on in Settings → Profile.'))}</p>
<form method="post" action="${escape(action)}"><button type="submit">${escape(tr(lang, 'Unsubscribe'))}</button></form>
${otherOn ? `<form method="post" action="${escape(action)}"><input type="hidden" name="all" value="1"><button class="secondary" type="submit">${escape(tr(lang, 'Unsubscribe from all Kept emails'))}</button></form>` : ''}`)
}

export function donePage(lang: Language, what: Unsubscribe): string {
  const title = tr(lang, "You're unsubscribed")
  const text = {
    all: "Kept won't send you summaries or the year in review any more. You can turn them back on in Settings → Profile.",
    week: "Kept won't send you the weekly summary any more. You can turn it back on in Settings → Profile.",
    month: "Kept won't send you the monthly summary any more. You can turn it back on in Settings → Profile.",
    year: "Kept won't send you the year in review any more. You can turn it back on in Settings → Profile.",
  }[what]
  return layout(lang, title, `<h1>${escape(title)}</h1>
<p>${escape(tr(lang, text))}</p>`)
}

export function brokenPage(lang: Language): string {
  const title = tr(lang, "This link doesn't work")
  return layout(lang, title, `<h1>${escape(title)}</h1>
<p>${escape(tr(lang, 'Turn summaries off in Settings → Profile instead.'))}</p>`)
}

// What a POST turns off: the page's second button sends all=1; a mail app's one-click body, form or multipart, names
// only List-Unsubscribe, which turns off the summary the link is for.
export function unsubscribeChoice(body: string, kind: Kind): Unsubscribe {
  return new URLSearchParams(body).get('all') === '1' ? 'all' : kind
}

export function unsubscribeRoutes(app: App, db: Db) {
  app.register(async (scope) => {
    // Mail apps post "List-Unsubscribe=One-Click" as a form or multipart body; the page's own form posts "all=1".
    scope.removeAllContentTypeParsers()
    scope.addContentTypeParser('*', { parseAs: 'string' }, (_request, body, done) => done(null, body))
    const options = { config: { public: true }, schema: { hide: true } }
    const send = (reply: FastifyReply, page: string, status = 200) => reply
      .status(status)
      .type('text/html; charset=utf-8')
      .header('content-security-policy', CSP)
      .header('x-content-type-options', 'nosniff')
      .header('referrer-policy', 'no-referrer')
      .header('cache-control', 'no-store')
      .send(page)
    type Params = { Params: { token: string; kind: string } }

    scope.get<Params>('/unsubscribe/:token/:kind', options, async (request, reply) => {
      const fallback = requestLanguage(request.headers.cookie, request.headers['accept-language'])
      const { token, kind } = request.params
      const member = KINDS.includes(kind) ? await unsubscribe(db, token, null) : null
      if (!member) return send(reply, brokenPage(fallback), 404)
      const lang = isLanguage(member.language) ? member.language : fallback
      return send(reply, askPage(lang, `/unsubscribe/${token}/${kind}`, kind as Kind, othersOn(member, kind as Kind)))
    })

    scope.post<Params>('/unsubscribe/:token/:kind', options, async (request, reply) => {
      const fallback = requestLanguage(request.headers.cookie, request.headers['accept-language'])
      const { token, kind } = request.params
      if (!KINDS.includes(kind)) return send(reply, brokenPage(fallback), 404)
      const what = unsubscribeChoice(String(request.body ?? ''), kind as Kind)
      const member = await unsubscribe(db, token, what)
      if (!member) return send(reply, brokenPage(fallback), 404)
      return send(reply, donePage(isLanguage(member.language) ? member.language : fallback, what))
    })
  })
}
