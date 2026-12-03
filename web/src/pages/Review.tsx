import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { api, ApiError, type Review } from '../api.js'
import { coverageNote } from '../lib/reports.js'
import { startedMonth } from '../../../src/domain/yearReview.js'
import { barWidth, eased, perWeek } from '../lib/review.js'
import { formatMoney } from '../lib/money.js'
import { useLoad } from '../session.js'
import { locale, plural, t } from '../i18n.js'

// The year in review (VISION.md §4.C, "Year in review"): the member's own year, revealed section by section as it
// scrolls into view. With reduced motion every section shows finished.

const COUNT_MS = 1400

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

const monthName = (ym: string, style: 'short' | 'long') => new Intl.DateTimeFormat(locale(), { month: style, timeZone: 'UTC' }).format(new Date(`${ym}-01T00:00:00Z`))

export function ReviewPage() {
  const { year: param } = useParams()
  const year = Number(param)
  const review = useLoad(() => api.review(year).catch((e) => (e instanceof ApiError && e.status === 404 ? null : Promise.reject(e))), [year])
  const years = useLoad(() => api.reviews(), [])
  const others = (years.data ?? []).filter((y) => y !== year)
  return (
    <div className="review">
      {review.error && <p className="error">{review.error}</p>}
      {review.data === null && (
        <>
          <div className="page-head"><h1>{t('Your {year} in review', { year: param ?? '' })}</h1></div>
          <p className="muted">{t('A review needs a year that has ended, with your purchases in at least three of its months.')}</p>
        </>
      )}
      {review.data && <Story review={review.data} />}
      {others.length > 0 && (
        <p className="small muted">{t('Other years:')} {others.map((y, i) => <span key={y}>{i > 0 && ', '}<Link to={`/review/${y}`}>{y}</Link></span>)}</p>
      )}
    </div>
  )
}

function Story({ review }: { review: Review }) {
  const money = (n: number) => formatMoney(n, review.currency)
  const root = useReveal(review.year)
  const total = useCountUp(review.total)
  const since = review.started && startedMonth(review.started, locale())
  const before = String(review.year - 1)
  const diff = review.previous == null ? null : review.total - review.previous
  const largestMonth = Math.max(0, ...review.months.map((m) => m.amount))
  const largestCategory = review.categories[0]?.amount ?? 0
  const largestPerson = review.people[0]?.amount ?? 0
  const largestMerchant = review.merchants[0]?.amount ?? 0
  return (
    <div ref={root}>
      <section className="review-hero reveal">
        <p className="muted">{t('Your {year} in review', { year: review.year })}</p>
        <p className="review-total num" aria-label={money(review.total)}>{money(total)}</p>
        <p>{plural(review.purchases, ['on {n} purchase', 'on {n} purchases'], ['на {n} покупку', 'на {n} покупки', 'на {n} покупок'])}{', '}{t('about {n} a week', { n: perWeek(review.purchases, review.year, review.started) })}</p>
        {since && <p className="muted small">{t('Since you started in {month}.', { month: since })}</p>}
        {diff != null && (
          <p className="muted">{diff === 0 ? t('The same as in {year}.', { year: before }) : t(diff > 0 ? '{amount} more than in {year}.' : '{amount} less than in {year}.', { amount: money(Math.abs(diff)), year: before })}</p>
        )}
      </section>

      <section className="section reveal">
        <h2>{t('Month by month')}</h2>
        {review.busiest && <p>{t('Your busiest month was {month}, with {amount}.', { month: monthName(review.busiest.month, 'long'), amount: money(review.busiest.amount) })}</p>}
        <div className="review-months" role="img" aria-label={t('Spending per month')}>
          {review.months.map((m, i) => (
            <div key={m.month} className={`review-month${m.month === review.busiest?.month ? ' top' : ''}`} title={`${monthName(m.month, 'long')}: ${money(m.amount)}`}>
              <span className="col"><span className="fill" style={{ '--h': `${barWidth(m.amount, largestMonth)}%`, '--i': i } as React.CSSProperties} /></span>
              <span className="small muted">{monthName(m.month, 'short')}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="section reveal">
        <h2>{t('Where it went')}</h2>
        <div className="review-bars">
          {review.categories.map((c, i) => (
            <Row key={c.name} index={i} name={c.name} amount={money(c.amount)} width={barWidth(c.amount, largestCategory)}
              note={`${plural(c.purchases, ['{n} purchase', '{n} purchases'], ['{n} покупка', '{n} покупки', '{n} покупок'])} · ${t('average {amount}', { amount: money(c.average) })}`} />
          ))}
          {review.other_categories > 0 && <Row index={review.categories.length} name={t('Everything else')} amount={money(review.other_categories)} width={barWidth(review.other_categories, largestCategory)} muted />}
        </div>
      </section>

      {review.people.length > 0 && (
        <section className="section reveal">
          <h2>{t('People & things')}</h2>
          <p className="muted small">{t('A shared bill counts toward each by its share.')}</p>
          <div className="review-bars">
            {review.people.map((p, i) => <Row key={p.name} index={i} name={p.name} amount={money(p.amount)} width={barWidth(p.amount, largestPerson)} />)}
          </div>
        </section>
      )}

      {review.merchants.length > 0 && (
        <section className="section reveal">
          <h2>{t('Where you shopped most')}</h2>
          <div className="review-bars">
            {review.merchants.map((m, i) => (
              <Row key={m.name} index={i} name={m.name} amount={money(m.amount)} width={barWidth(m.amount, largestMerchant)}
                note={plural(m.purchases, ['{n} purchase', '{n} purchases'], ['{n} покупка', '{n} покупки', '{n} покупок'])} />
            ))}
          </div>
        </section>
      )}

      {review.watched.length > 0 && (
        <section className="section reveal">
          <h2>{t('What you watched')}</h2>
          <ul className="review-watched">
            {review.watched.map((w) => {
              const note = coverageNote(w.checked_share)
              return (
                <li key={w.group}>
                  <span>{w.group.split('/').at(-1)}</span>
                  <strong className="num">{note === 'complete' ? '' : t('at least ')}{money(w.total)}</strong>
                  {note !== 'complete' && w.checked_share != null && (
                    <span className="small muted">{t('Answered for {pct}% of the spending it could be in.', { pct: Math.round(w.checked_share * 100) })}{w.estimate != null && ` ${t('About {amount} if the rest was alike.', { amount: money(w.estimate) })}`}</span>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <p className="muted small reveal">{t('Only your purchases, private ones included.')} <Link to={`/reports/mine?period=custom&from=${review.year}-01-01&to=${review.year}-12-31`}>{t('See it in Reports')}</Link></p>
    </div>
  )
}

function Row({ index, name, amount, width, note, muted }: { index: number; name: string; amount: string; width: number; note?: string; muted?: boolean }) {
  return (
    <div className={`review-bar${muted ? ' muted' : ''}`}>
      <span className="name">{name}</span>
      <span className="val num">{amount}</span>
      <span className="track"><span className="fill" style={{ '--w': `${width}%`, '--i': index } as React.CSSProperties} /></span>
      {note && <span className="note small muted">{note}</span>}
    </div>
  )
}

// Marks each .reveal inside the returned element shown once it scrolls into view; all at once with reduced motion or
// without IntersectionObserver.
function useReveal(key: unknown) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const items = [...(root.current?.querySelectorAll<HTMLElement>('.reveal') ?? [])]
    if (reducedMotion() || typeof IntersectionObserver === 'undefined') {
      for (const item of items) item.classList.add('shown')
      return
    }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting) {
        entry.target.classList.add('shown')
        observer.unobserve(entry.target)
      }
    }, { threshold: 0.2 })
    for (const item of items) observer.observe(item)
    return () => observer.disconnect()
  }, [key])
  return root
}

// The value, counted up from zero; the value itself with reduced motion.
function useCountUp(value: number): number {
  const [shown, setShown] = useState(() => (reducedMotion() ? value : 0))
  useEffect(() => {
    if (reducedMotion()) {
      setShown(value)
      return
    }
    const start = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const p = eased(now - start, COUNT_MS)
      setShown(Math.round(value * p * 100) / 100)
      if (p < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value])
  return shown
}
