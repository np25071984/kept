import { Review, ReviewParams, ReviewYears } from '../../api/review.js'
import { fromCents } from '../../domain/money.js'
import { notFound } from '../../ledger/errors.js'
import { getYearReview, listReviews } from '../../ledger/yearReview.js'
import type { App, RouteDeps } from '../app.js'

export function reviewRoutes(app: App, { run }: RouteDeps) {
  app.get('/api/v1/reviews', {
    schema: { tags: ['summary'], summary: 'The year whose review is open for the caller, if any.', response: { 200: ReviewYears } },
  }, async (request) => ({ years: await run(request, (tx, caller) => listReviews(tx, caller)) }))

  app.get('/api/v1/reviews/:year', {
    schema: { tags: ['summary'], summary: 'The caller\'s year in review, from their own purchases, private ones included. 404 outside its ten days in January or for a year with purchases in fewer than three months.', params: ReviewParams, response: { 200: Review } },
  }, async (request) => run(request, async (tx, caller) => {
    const review = await getYearReview(tx, caller, request.params.year)
    if (!review) throw notFound('Review')
    const money = <T extends { amount: number }>(row: T) => ({ ...row, amount: fromCents(row.amount) })
    return {
      ...review,
      currency: caller.currency,
      total: fromCents(review.total),
      months: review.months.map(money),
      busiest: review.busiest && money(review.busiest),
      previous: review.previous == null ? null : fromCents(review.previous),
      categories: review.categories.map((c) => ({ ...money(c), average: fromCents(c.average) })),
      other_categories: fromCents(review.other_categories),
      people: review.people.map(money),
      merchants: review.merchants.map(money),
      biggest: review.biggest.map(money),
      weekdays: review.weekdays.map(fromCents),
      watched: review.watched.map((w) => ({ ...w, total: fromCents(w.total) })),
    }
  }))
}
