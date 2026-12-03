import { X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { startedMonth } from '../../../src/domain/yearReview.js'
import { api, ApiError, type Review } from '../api.js'
import { barWidth, busiestWeekday, eased, gestureStep, howOften, percentOf, slideTheme, step, storySlides, type Slide } from '../lib/review.js'
import { formatMoney } from '../lib/money.js'
import { useLoad } from '../session.js'
import { locale, plural, t } from '../i18n.js'

// The year in review (VISION.md §4.C, "Year in review"): a story over the whole screen, one fact a slide. A scroll, a
// swipe, a tap or a key moves one slide; each slide plays its animation when it arrives. With reduced motion the
// slides still change, finished.

const COUNT_MS = 1600
// A scroll right after a slide change is the same gesture still going: trackpads send wheel events for a second after
// the fingers lift.
const SETTLE_MS = 900

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
const monthName = (ym: string, style: 'short' | 'long') => new Intl.DateTimeFormat(locale(), { month: style, timeZone: 'UTC' }).format(new Date(`${ym}-01T00:00:00Z`))
const purchases = (n: number) => plural(n, ['{n} purchase', '{n} purchases'], ['{n} покупка', '{n} покупки', '{n} покупок'])
// January 1, 2024 was a Monday, so day 0 is Monday as in the review's weekdays.
const weekdayName = (day: number, style: 'short' | 'long') => new Intl.DateTimeFormat(locale(), { weekday: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1 + day)))
const dayName = (date: string, style: 'short' | 'long' = 'long') => new Intl.DateTimeFormat(locale(), { month: style, day: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))

export function ReviewPage() {
  const { year: param } = useParams()
  const year = Number(param)
  // A year that isn't one, from a mangled link, is as closed as a year outside its days.
  const review = useLoad(() => (Number.isInteger(year) ? api.review(year) : Promise.resolve(null)).catch((e) => (e instanceof ApiError && e.status === 404 ? null : Promise.reject(e))), [year])
  if (review.error) return <p className="error">{review.error}</p>
  if (review.data === null) return <Closed />
  if (!review.data) return <p className="muted">{t('Loading…')}</p>
  return <Story review={review.data} />
}

function Closed() {
  return (
    <>
      <div className="page-head"><h1>{t('This review has closed')}</h1></div>
      <p className="muted">{t('Each January, for ten days, Kept tells the story of the year just ended. Your purchases stay in My purchases and Reports.')}</p>
      <p><Link to="/reports/mine">{t('Open Reports')}</Link></p>
    </>
  )
}

function Story({ review }: { review: Review }) {
  const navigate = useNavigate()
  const slides = storySlides(review)
  const [index, setIndex] = useState(0)
  const settled = useRef(0)
  const stage = useRef<HTMLDivElement>(null)
  const go = useCallback((delta: number, wheel = false) => {
    const now = performance.now()
    if (wheel && now < settled.current) return
    settled.current = now + SETTLE_MS
    setIndex((i) => step(i, delta, slides.length))
  }, [slides.length])
  const close = useCallback(() => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/purchases')), [navigate])

  // The story owns the screen: the page under it doesn't scroll.
  useEffect(() => {
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = overflow }
  }, [])

  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if ((event.target as Element).closest?.('a, button') && (event.key === 'Enter' || event.key === ' ')) return
      if (['ArrowDown', 'ArrowRight', 'PageDown', ' ', 'Enter'].includes(event.key)) go(1)
      else if (['ArrowUp', 'ArrowLeft', 'PageUp'].includes(event.key)) go(-1)
      else if (event.key === 'Escape') close()
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', keys)
    // Not passive, so the wheel moves the story instead of the page.
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      if (Math.abs(event.deltaY) >= 4) go(event.deltaY > 0 ? 1 : -1, true)
    }
    const element = stage.current
    element?.addEventListener('wheel', wheel, { passive: false })
    return () => {
      window.removeEventListener('keydown', keys)
      element?.removeEventListener('wheel', wheel)
    }
  }, [go, close])

  // A swipe or a tap, from a finger or a mouse; links and buttons keep their own clicks.
  const start = useRef<{ x: number; y: number } | null>(null)
  const pointerDown = (event: React.PointerEvent) => {
    start.current = (event.target as Element).closest('a, button') ? null : { x: event.clientX, y: event.clientY }
  }
  const pointerUp = (event: React.PointerEvent) => {
    if (!start.current) return
    const delta = gestureStep(event.clientX - start.current.x, event.clientY - start.current.y, event.clientX, window.innerWidth)
    start.current = null
    go(delta)
  }

  return (
    <div className={`story ${slideTheme(slides, index)}`} ref={stage} onPointerDown={pointerDown} onPointerUp={pointerUp}
      role="region" aria-roledescription={t('story')} aria-label={t('Your {year}', { year: review.year })}>
      <button type="button" className="story-close" onClick={close} aria-label={t('Close')} title={t('Close')}><X size={22} aria-hidden="true" /></button>
      <div className="story-dots" aria-hidden="true">{slides.map((s, i) => <span key={s} className={i === index ? 'on' : i < index ? 'seen' : undefined} />)}</div>
      {slides.map((s, i) => (
        <section key={s} className={`slide${i === index ? ' active' : i < index ? ' past' : ''}`} inert={i !== index} aria-live={i === index ? 'polite' : undefined}>
          <div className="slide-body"><SlideContent slide={s} review={review} active={i === index} onClose={close} /></div>
        </section>
      ))}
      {index === 0 && <p className="story-hint">{t('Scroll, swipe or tap')}</p>}
    </div>
  )
}

// "About once a week", "about 3 times a month", or null when rarer than about once a month.
function rateOf(count: number, started: string | null): string | null {
  const often = howOften(count, started)
  if (!often) return null
  if (often.n === 1) return t(often.per === 'week' ? 'about once a week' : 'about once a month')
  if (often.n === 2) return t(often.per === 'week' ? 'about twice a week' : 'about twice a month')
  return often.per === 'week'
    ? plural(often.n, ['about {n} time a week', 'about {n} times a week'], ['примерно {n} раз в неделю', 'примерно {n} раза в неделю', 'примерно {n} раз в неделю'])
    : plural(often.n, ['about {n} time a month', 'about {n} times a month'], ['примерно {n} раз в месяц', 'примерно {n} раза в месяц', 'примерно {n} раз в месяц'])
}

// The runners-up under a slide's winner, as cards rising in one after another; nothing when there are none.
function AlsoWorth({ from, cards }: { from: number; cards: { key: string; body: ReactNode }[] }) {
  if (cards.length === 0) return null
  return <>
    <In order={from} className="also">{t('Also worth mentioning')}</In>
    <ul className="story-cards">
      {cards.map((card, i) => <li key={card.key} className="in" style={{ '--d': from + 1 + i } as CSSProperties}>{card.body}</li>)}
    </ul>
  </>
}

// One line that rises in after the ones before it.
function In({ order = 0, className, children }: { order?: number; className?: string; children: ReactNode }) {
  return <div className={`in${className ? ` ${className}` : ''}`} style={{ '--d': order } as CSSProperties}>{children}</div>
}

function SlideContent({ slide, review, active, onClose }: { slide: Slide; review: Review; active: boolean; onClose: () => void }) {
  const money = (n: number) => formatMoney(n, review.currency)
  const year = review.year
  const before = String(year - 1)
  const [top, ...rest] = review.categories
  switch (slide) {
    case 'intro':
      return <>
        <In className="kicker">{t('Your {year}', { year })}</In>
        <In order={1} className="headline">{t('A year of spending, told in a minute.')}</In>
        <In order={2} className="lead">{t('Let\'s look back.')}</In>
      </>
    case 'total':
      return <>
        <In className="kicker">{t('In {year} you spent', { year })}</In>
        <In order={1} className="huge num"><CountUp value={review.total} active={active} format={money} /></In>
        <In order={4} className="lead">{purchases(review.purchases)}{rateOf(review.purchases, review.started) && `, ${rateOf(review.purchases, review.started)}`}</In>
        {review.started && <In order={5} className="note">{t('Since you started in {month}.', { month: startedMonth(review.started, locale()) })}</In>}
      </>
    case 'months': {
      const largest = Math.max(0, ...review.months.map((m) => m.amount))
      return <>
        <In className="kicker">{t('Month by month')}</In>
        <div className="story-months" role="img" aria-label={t('Spending per month')}>
          {review.months.map((m, i) => (
            <div key={m.month} className={`story-month${m.month === review.busiest?.month ? ' top' : ''}`}>
              <span className="col"><span className="fill" style={{ '--h': `${barWidth(m.amount, largest)}%`, '--i': i } as CSSProperties} /></span>
              <span className="label">{monthName(m.month, 'short')}</span>
            </div>
          ))}
        </div>
        {review.busiest && <In order={9} className="lead">{t('{month} was your biggest month: {amount}.', { month: monthName(review.busiest.month, 'long'), amount: money(review.busiest.amount) })}</In>}
      </>
    }
    case 'weekday': {
      const busiest = busiestWeekday(review.weekdays)
      const largest = Math.max(0, ...review.weekdays)
      return <>
        <In className="kicker">{t('Day by day')}</In>
        <div className="story-months story-days" role="img" aria-label={t('Spending by day of the week')}>
          {review.weekdays.map((amount, day) => (
            <div key={day} className={`story-month${day === busiest?.day ? ' top' : ''}`}>
              <span className="col"><span className="fill" style={{ '--h': `${barWidth(amount, largest)}%`, '--i': day } as CSSProperties} /></span>
              <span className="label">{weekdayName(day, 'short')}</span>
            </div>
          ))}
        </div>
        {busiest && <In order={7} className="lead">{t('{day} is your big spending day: {pct}% of the year.', { day: weekdayName(busiest.day, 'long'), pct: busiest.share })}</In>}
      </>
    }
    case 'biggest': {
      const [big, ...more] = review.biggest
      return <>
        <In className="kicker">{t('Your biggest purchase')}</In>
        <In order={1} className="huge num">{money(big!.amount)}</In>
        <In order={2} className="lead">{big!.merchant ? t('{merchant}, on {date}', { merchant: big!.merchant, date: dayName(big!.date) }) : t('On {date}', { date: dayName(big!.date) })}</In>
        <In order={3} className="note">{big!.category}</In>
        <AlsoWorth from={4} cards={more.map((p) => ({
          key: p.id,
          body: <>
            <strong>{p.merchant ?? p.category}</strong>
            <span className="num">{money(p.amount)}</span>
            <span className="note">{dayName(p.date, 'short')}{p.merchant && ` · ${p.category}`}</span>
          </>,
        }))} />
      </>
    }
    case 'top_category':
      return <>
        <In className="kicker">{t('Most of it went to')}</In>
        <In order={1} className="headline">{top!.name}</In>
        <In order={2} className="big num">{money(top!.amount)}</In>
        <In order={3} className="lead">{t('{pct}% of everything you spent', { pct: percentOf(top!.amount, review.total) })}</In>
        <In order={4} className="note">{purchases(top!.purchases)} · {t('{amount} each on average', { amount: money(top!.average) })}</In>
      </>
    case 'categories': {
      const shown = rest.slice(0, 5)
      return <>
        <In className="kicker">{t('Then came')}</In>
        <div className="story-bars">
          {shown.map((c, i) => (
            <div key={c.name} className="story-bar">
              <span className="name">{c.name}</span><span className="num">{money(c.amount)}</span>
              <span className="track"><span className="fill" style={{ '--w': `${barWidth(c.amount, shown[0]!.amount)}%`, '--i': i } as CSSProperties} /></span>
              <span className="note">{purchases(c.purchases)} · {t('{amount} each on average', { amount: money(c.average) })}</span>
            </div>
          ))}
        </div>
      </>
    }
    case 'people': {
      const largest = review.people[0]!.amount
      return <>
        <In className="kicker">{t('Who and what it was for')}</In>
        <div className="story-bars">
          {review.people.slice(0, 5).map((p, i) => (
            <div key={p.name} className="story-bar">
              <span className="name">{p.name}</span><span className="num">{money(p.amount)}</span>
              <span className="track"><span className="fill" style={{ '--w': `${barWidth(p.amount, largest)}%`, '--i': i } as CSSProperties} /></span>
            </div>
          ))}
        </div>
        <In order={6} className="note">{t('A shared bill counts toward each by its share.')}</In>
      </>
    }
    case 'merchant': {
      const [first, ...others] = review.merchants
      const rate = rateOf(first!.purchases, review.started)
      return <>
        <In className="kicker">{t('Your favourite place')}</In>
        <In order={1} className="headline">{first!.name}</In>
        <In order={2} className="lead">{rate ? t('{visits}: {rate}.', { visits: purchases(first!.purchases), rate }) : `${purchases(first!.purchases)}.`}</In>
        <In order={3} className="note">{t('{amount} in all', { amount: money(first!.amount) })}</In>
        <AlsoWorth from={4} cards={others.map((m) => {
          const often = rateOf(m.purchases, review.started)
          return {
            key: m.name,
            body: <>
              <strong>{m.name}</strong>
              <span>{purchases(m.purchases)}</span>
              <span className="note">{often ? `${often} · ${money(m.amount)}` : money(m.amount)}</span>
            </>,
          }
        })} />
      </>
    }
    case 'watched':
      return <>
        <In className="kicker">{t('What you kept an eye on')}</In>
        <ol className="story-list">
          {review.watched.map((w, i) => (
            <li key={w.group} className="in" style={{ '--d': i + 1 } as CSSProperties}>
              <span className="name">{w.group.split('/').at(-1)}</span><span className="num">{money(w.total)}</span>
            </li>
          ))}
        </ol>
      </>
    case 'change': {
      const diff = review.total - review.previous!
      return <>
        <In className="kicker">{t('Compared with {year}', { year: before })}</In>
        <In order={1} className="huge num">{diff === 0 ? '=' : `${diff > 0 ? '+' : '−'}${percentOf(Math.abs(diff), review.previous!)}%`}</In>
        <In order={2} className="lead">{diff === 0 ? t('The same as in {year}.', { year: before }) : t(diff > 0 ? '{amount} more than in {year}.' : '{amount} less than in {year}.', { amount: money(Math.abs(diff)), year: before })}</In>
      </>
    }
    case 'outro':
      return <>
        <In className="kicker">{t('Your {year}', { year })}</In>
        <In order={1} className="headline">{t('That was {year}.', { year })}</In>
        <In order={2} className="lead">{t('Thanks for keeping track. Here\'s to {next}.', { next: year + 1 })}</In>
        <In order={3} className="actions">
          <Link to={`/reports/mine?period=custom&from=${year}-01-01&to=${year}-12-31`} className="button">{t('See {year} in Reports', { year })}</Link>
          <button type="button" onClick={onClose}>{t('Close')}</button>
        </In>
      </>
  }
}

// Counts up from zero each time its slide arrives; the value itself with reduced motion.
function CountUp({ value, active, format }: { value: number; active: boolean; format: (n: number) => string }) {
  const [shown, setShown] = useState(() => (reducedMotion() ? value : 0))
  useEffect(() => {
    if (!active) return
    if (reducedMotion()) {
      setShown(value)
      return
    }
    const begin = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const p = eased(now - begin, COUNT_MS)
      setShown(Math.round(value * p * 100) / 100)
      if (p < 1) frame = requestAnimationFrame(tick)
    }
    setShown(0)
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value, active])
  return <span aria-label={format(value)}>{format(shown)}</span>
}
