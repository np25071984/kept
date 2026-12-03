import { useEffect, useState, type FormEvent } from 'react'
import { Outlet, useLocation } from 'react-router'
import { api } from '../api.js'
import { signOut } from '../auth.js'
import { CategoriesSection, PeopleSection } from './Household.js'
import { MembersSection } from './Members.js'
import { CurrencyField, TimeZoneField } from '../PickerFields.js'
import { settingsPages, Tabs } from '../Header.js'
import { useAction, useSession } from '../session.js'
import { language, LANGUAGES, setLanguage, t, type Language } from '../i18n.js'

// Settings, from the user menu: tabs for the member, the household, assistants and notes (VISION.md §4.C).
// On a phone the ☰ menu picks the page, so the title names it instead of the tabs.
export function SettingsLayout() {
  const { pathname } = useLocation()
  const pages = settingsPages()
  const current = pages.find((page) => pathname.startsWith(page.to))
  return (
    <>
      <div className="page-head"><h1>{t('Settings')}{current && <span className="phone-only"> · {current.label}</span>}</h1></div>
      <Tabs items={pages} className="settings-tabs" />
      <Outlet />
      <p className="muted small">{t('Version {version}', { version: __KEPT_VERSION__ })}</p>
    </>
  )
}

// Settings → Household: one page, the short sections first. The old sub-tab addresses land on their section.
export function HouseholdPage() {
  const { hash } = useLocation()
  useEffect(() => { if (hash) document.getElementById(hash.slice(1))?.scrollIntoView() }, [hash])
  return (
    <>
      <GeneralSection />
      <MembersSection />
      <PeopleSection />
      <CategoriesSection />
    </>
  )
}

export function ProfilePage() {
  const { setup, refreshVocabulary } = useSession()
  const [name, setName] = useState(setup.you.name)
  const [lang, setLang] = useState(language())
  const { busy, error, act } = useAction()
  const [saved, setSaved] = useState(false)
  const unchanged = name.trim() === setup.you.name && lang === language()
  const save = async (event: FormEvent) => {
    event.preventDefault()
    setSaved(false)
    if (!(await act(() => api.updateMe({ name: name.trim(), language: lang })))) return
    // The language is saved to the account, so emails follow it too; the page reloads to redraw in it.
    if (lang !== language()) {
      setLanguage(lang)
      location.reload()
      return
    }
    setSaved(true)
    refreshVocabulary()
  }
  return (
    <>
    <form className="section form" onSubmit={save}>
      <div>
        <h2>{t('Name and language')}</h2>
        <p className="muted small">{t('{email} · {role} of {household}', { email: setup.you.email, role: t(setup.you.role === 'owner' ? 'Owner' : 'Member'), household: setup.household.name })}</p>
      </div>
      <label>{t('Name')}<input value={name} onChange={(e) => { setName(e.target.value); setSaved(false) }} required /></label>
      <label>{t('Language')}
        <select value={lang} onChange={(e) => { setLang(e.target.value as Language); setSaved(false) }}>
          {LANGUAGES.map(([code, label]) => <option key={code} value={code} lang={code}>{label}</option>)}
        </select>
        <span className="small">{t('For the web app and the emails Kept sends you.')}</span>
      </label>
      {error && <p className="error">{error}</p>}
      <div className="row tight">
        <button type="submit" className="primary" disabled={busy || !name.trim() || unchanged}>{t('Save')}</button>
        {saved && <span className="muted small">{t('Saved.')}</span>}
      </div>
    </form>
    <SummariesSection />
    <YourDataSection />
    <DeleteAccountSection />
    </>
  )
}

// Settings → Profile → Summary emails and the year in review: each turns on or off as soon as it is clicked (VISION.md §4.C).
function SummariesSection() {
  const { setup, refreshVocabulary } = useSession()
  const [on, setOn] = useState({ weekly_summary: setup.you.weekly_summary, monthly_summary: setup.you.monthly_summary, yearly_review: setup.you.yearly_review })
  const { busy, error, act } = useAction()
  const toggle = async (key: keyof typeof on, value: boolean) => {
    if (!(await act(() => api.updateMe({ [key]: value })))) return
    setOn((current) => ({ ...current, [key]: value }))
    refreshVocabulary()
  }
  return (
    <section className="section">
      <h2>{t('Summary emails')}</h2>
      <p className="muted small">{t('Your own spending, the recurring bills Kept logged, caps past 80% and open questions. Sent in the evening, after the week or month ends, and not when there is nothing to tell.')}</p>
      <div className="switches">
        <label className="switch"><input type="checkbox" role="switch" checked={on.weekly_summary} disabled={busy} onChange={(e) => toggle('weekly_summary', e.target.checked)} /> {t('Weekly, on Monday')}</label>
        <label className="switch"><input type="checkbox" role="switch" checked={on.monthly_summary} disabled={busy} onChange={(e) => toggle('monthly_summary', e.target.checked)} /> {t('Monthly, on the 1st')}</label>
        <label className="switch"><input type="checkbox" role="switch" checked={on.yearly_review} disabled={busy} onChange={(e) => toggle('yearly_review', e.target.checked)} /> {t('Your year in review, on January 2')}</label>
      </div>
      <p className="muted small">{t('The year in review is on until you turn it off, and comes only after a year with purchases in at least three months.')}</p>
      {error && <p className="error">{error}</p>}
    </section>
  )
}

// Settings → Profile → Your data: the member's own data as files (VISION.md §4.C).
function YourDataSection() {
  const { busy, error, act } = useAction()
  return (
    <section className="section">
      <h2>{t('Your data')}</h2>
      <p className="muted small">{t('Each household member downloads their own: other members\' purchases aren\'t included.')}</p>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button type="button" disabled={busy} onClick={() => act(() => api.downloadPurchasesCsv())}>{t('Purchases for a spreadsheet')}</button>
        <span className="muted small">{t('CSV, opens in Excel or Numbers')}</span>
      </div>
      <div className="row">
        <button type="button" disabled={busy} onClick={() => act(() => api.downloadExport())}>{t('Everything')}</button>
        <span className="muted small">{t('JSON, a complete copy of your data')}</span>
      </div>
    </section>
  )
}

// Settings → Profile → Delete my account: typing the email is the confirmation, and the server checks it too.
function DeleteAccountSection() {
  const { setup } = useSession()
  const [email, setEmail] = useState('')
  const { busy, error, act } = useAction()
  const confirm = async (event: FormEvent) => {
    event.preventDefault()
    if (!(await act(() => api.deleteAccount(email)))) return
    await signOut().catch(() => undefined)
    location.assign('/')
  }
  return (
    <form className="section form" onSubmit={confirm}>
      <h2>{t('Delete my account')}</h2>
      <p className="muted small">{t('This deletes your purchases, notes, watched items, caps and recurring bills for good, and takes them out of household totals, past months included. If you\'re the only member, the household goes too. Deleted data can stay in a backup for up to 30 days. Download your data first if you want a copy.')}</p>
      <label>{t('Type {email} to confirm', { email: setup.you.email })}<input type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
      {error && <p className="error">{error}</p>}
      <div className="row tight">
        <button type="submit" className="danger" disabled={busy || email.trim().toLowerCase() !== setup.you.email.toLowerCase()}>{t('Delete my account')}</button>
      </div>
    </form>
  )
}

// Settings → Household → General: the household's name, currency and time zone. Owners change them; members see them.
export function GeneralSection() {
  const { setup, refreshVocabulary } = useSession()
  const owner = setup.you.role === 'owner'
  const [form, setForm] = useState({ name: setup.household.name, currency: setup.household.currency, timezone: setup.household.timezone })
  const { busy, error, act } = useAction()
  const [saved, setSaved] = useState(false)
  const changed = form.name.trim() !== setup.household.name || form.currency !== setup.household.currency || form.timezone !== setup.household.timezone
  const save = async (event: FormEvent) => {
    event.preventDefault()
    setSaved(false)
    const patch = {
      ...(form.name.trim() !== setup.household.name && { name: form.name.trim() }),
      ...(form.currency !== setup.household.currency && { currency: form.currency }),
      ...(form.timezone !== setup.household.timezone && { timezone: form.timezone }),
    }
    if (await act(() => api.updateSetup(patch))) {
      setSaved(true)
      refreshVocabulary()
    }
  }
  return (
    <form className="section form" id="general" onSubmit={save}>
      <h2>{t('General')}</h2>
      {!owner && <p className="muted small">{t('Only an owner can change these.')}</p>}
      <label>{t('Household name')}<input value={form.name} disabled={!owner} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
      <div className="field">{t('Currency')}
        <CurrencyField value={form.currency} disabled={!owner || setup.household.currency_locked} onChange={(currency) => setForm({ ...form, currency })} />
        <span className="small muted">{t(setup.household.currency_locked ? 'Fixed after the first purchase.' : 'Can change until the first purchase.')}</span>
      </div>
      <div className="field">{t('Time zone')}
        <TimeZoneField value={form.timezone} disabled={!owner} onChange={(timezone) => setForm({ ...form, timezone })} />
        <span className="small muted">{t('"Today", recurring bills and monthly totals follow it, for everyone in the household.')}</span>
      </div>
      {error && <p className="error">{error}</p>}
      {owner && (
        <div className="row tight">
          <button type="submit" className="primary" disabled={busy || !changed || !form.name.trim()}>{t('Save')}</button>
          {saved && <span className="muted small">{t('Saved.')}</span>}
        </div>
      )}
    </form>
  )
}

