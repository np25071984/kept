import { locale } from '../i18n.js'
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '../api.js'
import { ASSISTANT_TABS, assistantTab, type AssistantTab } from '../lib/assistants.js'
import type { ApiKey, Connection } from '../lib/types.js'
import { useAction, useLoad } from '../session.js'
import { t } from '../i18n.js'

// Settings → Assistants & keys: connecting an assistant over MCP, its connections and API keys (VISION.md §4.C).
export function AssistantsPage() {
  return (
    <>
      <ConnectAssistant />
      <Connections />
      <ApiKeys />
    </>
  )
}

function Copyable({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) })
  return (
    <div className="copyable">
      <code aria-label={label}>{value}</code>
      <button type="button" onClick={copy}>{t(copied ? 'Copied' : 'Copy')}</button>
    </div>
  )
}

const CLAUDE_CONNECTORS = 'https://claude.ai/customize/connectors'
const CHATGPT_PLUGINS = 'https://chatgpt.com/plugins'
const GEMINI = 'https://gemini.google.com/'
// Each assistant's own guide, for when a label on its settings page has changed since these steps were written.
const CLAUDE_GUIDE = 'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp'
const CHATGPT_GUIDE = 'https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-connectors'
const GEMINI_GUIDE = 'https://support.google.com/gemini/answer/17209137'

const TAB_LABELS: Record<AssistantTab, string> = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', other: 'Others' }

// A step whose [bracketed] words link to the assistant's settings, in a new tab.
function Linked({ text, href }: { text: string; href: string }) {
  const [before, link, after] = text.split(/\[|\]/)
  return <>{before}<a href={href} target="_blank" rel="noreferrer">{link}</a>{after}</>
}

function Guide({ name, href }: { name: string; href: string }) {
  return <p className="muted small"><Linked text={t('If a label has changed, follow [{name}\'s own guide].', { name })} href={href} /></p>
}

// One tab per assistant, picked in the address, so a link can open ChatGPT's steps. Plans and places follow VISION.md §4.B.
function ConnectAssistant() {
  const mcpUrl = `${location.origin}/mcp`
  const [params] = useSearchParams()
  const tab = assistantTab(params.get('assistant'))
  return (
    <section className="section">
      <h2>{t('Connect an assistant')}</h2>
      <p>{t('Add Kept once in your assistant\'s settings on the web, with this address, then sign in with your email.')}</p>
      <Copyable value={mcpUrl} label="Kept's MCP address" />
      <nav className="segmented subtabs connect-tabs" aria-label={t('Assistant')}>
        {ASSISTANT_TABS.map((id) => <Link key={id} to={`?assistant=${id}`} replace className={id === tab ? 'active' : undefined} aria-current={id === tab ? 'page' : undefined}>{t(TAB_LABELS[id])}</Link>)}
      </nav>
      {tab === 'claude' && (
        <>
          <p className="small"><strong>{t('Every Claude plan.')}</strong> {t('The free plan allows one custom connector.')}</p>
          <ol className="steps">
            <li><Linked text={t('Open [Connectors in Claude].')} href={CLAUDE_CONNECTORS} /></li>
            <li>{t('Click "+ Add", then "Add custom connector".')}</li>
            <li>{t('Paste the address above, click "Continue", then "Add".')}</li>
            <li>{t('Click "Connect" and sign in to Kept with your email.')}</li>
          </ol>
          <Guide name="Claude" href={CLAUDE_GUIDE} />
        </>
      )}
      {tab === 'chatgpt' && (
        <>
          <p className="small"><strong>{t('ChatGPT Business, Enterprise and Edu plans only.')}</strong> {t('Free, Plus and Pro can\'t add custom connectors, so pick another assistant. On Business, only an admin or owner adds it.')}</p>
          <ol className="steps">
            <li><Linked text={t('Open [Plugins in ChatGPT].')} href={CHATGPT_PLUGINS} /></li>
            <li>{t('Click "+", then "Add custom MCP server".')}</li>
            <li>{t('Name it Kept, paste the address above as the Server URL and choose OAuth.')}</li>
            <li>{t('Tick "I understand and want to continue", click "Create as a plugin", then install it.')}</li>
            <li>{t('Sign in to Kept with your email when asked.')}</li>
          </ol>
          <Guide name="ChatGPT" href={CHATGPT_GUIDE} />
        </>
      )}
      {/* Hidden, not unmounted, so a new client's secret survives a look at another tab. */}
      <div hidden={tab !== 'gemini'}>
        <p className="small"><strong>{t('Personal Google accounts in the US, 18 and over.')}</strong> {t('Keep Activity has to be on. Gemini also asks for a client ID and secret, made here.')}</p>
        <GeminiClient />
        <Guide name="Gemini" href={GEMINI_GUIDE} />
      </div>
      {tab === 'other' && (
        <>
          <p className="small">{t('Any assistant that lets you add a custom connector (a remote MCP server) with sign-in, such as Grok or Perplexity on paid plans.')}</p>
          <ol className="steps">
            <li>{t('Open its connector settings on the web and add a custom connector.')}</li>
            <li>{t('Paste the address above and sign in to Kept with your email.')}</li>
          </ol>
          <p className="muted small">{t('An assistant or script that takes a header instead of signing in uses an API key, below.')}</p>
        </>
      )}
    </section>
  )
}

// Gemini's redirect URI contains the Google account, so every member creates their own client (IMPLEMENTATION.md §5.4).
function GeminiClient() {
  const [redirect, setRedirect] = useState('')
  const [created, setCreated] = useState<{ client_id: string; client_secret: string } | null>(null)
  const { busy, error, act } = useAction()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void act(async () => setCreated(await api.createClient('Gemini', redirect.trim())))
  }
  if (created) {
    return (
      <div className="panel">
        <p>{t('Enter these in Gemini\'s "Connect to an MCP server" dialog, under Additional settings. The secret is shown only now.')}</p>
        <label>{t('Client ID')}<Copyable value={created.client_id} label={t('Client ID')} /></label>
        <label>{t('Client secret')}<Copyable value={created.client_secret} label={t('Client secret')} /></label>
        <p className="muted small">{t('When you log, say "in Kept", like "log $50 at Target in Kept". Otherwise Gemini may use its own ledger, and nothing reaches Kept.')}</p>
        <button onClick={() => { setCreated(null); setRedirect('') }}>{t('Done')}</button>
      </div>
    )
  }
  return (
    <form className="editor" onSubmit={submit}>
      <ol className="steps">
        <li><Linked text={t('Open [Gemini], then Settings → Connected Apps. Click "+ Custom" and enter the address above.')} href={GEMINI} /></li>
        <li>{t('Open Additional settings and click "Copy redirect URI".')}</li>
        <li>{t('Paste it here.')}</li>
      </ol>
      <label>{t('Redirect URI')}<input value={redirect} onChange={(e) => setRedirect(e.target.value)} placeholder="https://oauth-redirect.googleusercontent.com/r/…" required /></label>
      {error && <p className="error">{error}</p>}
      <div className="row tight">
        <button type="submit" className="primary" disabled={busy || !redirect.trim()}>{t('Create client ID and secret')}</button>
      </div>
    </form>
  )
}

const ago = (iso: string) => new Date(iso).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' })

function Connections() {
  const list = useLoad(() => api.connections(), [])
  return (
    <section className="section">
      <h2>{t('Connected')}</h2>
      <p className="muted small">{t('Assistants and browsers signed in as you. Disconnecting one stops it at once; it has to sign in again.')}</p>
      {list.error && <p className="error">{list.error}</p>}
      {list.data && list.data.length === 0 && <p className="muted">{t('Nothing connected yet.')}</p>}
      <ul className="list">
        {(list.data ?? []).map((c) => <ConnectionRow key={c.client_id} connection={c} onChanged={list.reload} />)}
      </ul>
    </section>
  )
}

function ConnectionRow({ connection, onChanged }: { connection: Connection; onChanged: () => void }) {
  const [confirming, setConfirming] = useState(false)
  const { busy, error, act } = useAction()
  return (
    <li className="list-row">
      <div className="grow">
        <div><strong>{connection.web ? t('Kept on the web') : connection.name}</strong></div>
        <div className="muted small">{t('Connected {date} · last used {used}', { date: ago(connection.connected_at), used: ago(connection.last_used_at) })}</div>
        {error && <p className="error">{error}</p>}
      </div>
      {confirming ? (
        <div className="row tight">
          <span className="muted small">{connection.web ? t('Signs out every browser, this one too.') : t('{name} will need to sign in again.', { name: connection.name })}</span>
          <button className="danger" disabled={busy} onClick={() => act(async () => { await api.disconnect(connection.client_id); onChanged() })}>{t('Disconnect')}</button>
          <button onClick={() => setConfirming(false)}>{t('Keep')}</button>
        </div>
      ) : (
        <button className="link" onClick={() => setConfirming(true)}>{t('Disconnect')}</button>
      )}
    </li>
  )
}

function ApiKeys() {
  const keys = useLoad(() => api.apiKeys(), [])
  const [name, setName] = useState('')
  const [created, setCreated] = useState<{ name: string; key: string } | null>(null)
  const { busy, error, act } = useAction()
  const create = (event: FormEvent) => {
    event.preventDefault()
    void act(async () => {
      const key = await api.createApiKey(name.trim())
      setCreated({ name: name.trim(), key: key.key })
      setName('')
      keys.reload()
    })
  }
  return (
    <section className="section">
      <h2>{t('API keys')}</h2>
      <p className="muted small">{t('For scripts and assistants that take a header instead of signing in: send')} <code>Authorization: Bearer kept_…</code>{t('. A key acts as you.')}</p>
      {created && (
        <div className="panel">
          <p>The key for "{created.name}". Copy it now; it isn't shown again.</p>
          <Copyable value={created.key} label={t('New API key')} />
          <button onClick={() => setCreated(null)}>{t('Done')}</button>
        </div>
      )}
      {keys.error && <p className="error">{keys.error}</p>}
      <ul className="list">
        {(keys.data ?? []).map((key) => <ApiKeyRow key={key.id} apiKey={key} onRevoked={keys.reload} />)}
      </ul>
      <form className="row" onSubmit={create}>
        <input className="grow" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("What it's for, e.g. Laptop script")} aria-label={t('New key name')} />
        <button type="submit" disabled={busy || !name.trim()}>{t('Create key')}</button>
      </form>
      {error && <p className="error">{error}</p>}
    </section>
  )
}

function ApiKeyRow({ apiKey, onRevoked }: { apiKey: ApiKey; onRevoked: () => void }) {
  const [confirming, setConfirming] = useState(false)
  const { busy, error, act } = useAction()
  return (
    <li className="list-row">
      <div className="grow">
        <div>{apiKey.name}</div>
        <div className="muted small">{t('Created {date}', { date: ago(apiKey.created_at) })} · {apiKey.last_used_at ? t('last used {date}', { date: ago(apiKey.last_used_at) }) : t('never used')}</div>
        {error && <p className="error">{error}</p>}
      </div>
      {confirming ? (
        <div className="row tight">
          <button className="danger" disabled={busy} onClick={() => act(async () => { await api.revokeApiKey(apiKey.id); onRevoked() })}>{t('Revoke')}</button>
          <button onClick={() => setConfirming(false)}>{t('Keep')}</button>
        </div>
      ) : (
        <button className="link" onClick={() => setConfirming(true)}>{t('Revoke')}</button>
      )}
    </li>
  )
}
