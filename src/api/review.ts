import { z } from 'zod'

// The year in review (VISION.md §4.C, "Year in review"). Amounts are in the household's currency.

export const ReviewParams = z.object({ year: z.coerce.number().int().min(2000).max(9999) })

export const ReviewYears = z.object({ years: z.array(z.number().int()).describe('The open review\'s year, from 20:00 on January 2 for ten days, when the caller has purchases in at least three of its months; otherwise empty.') })

export const Review = z.object({
  year: z.number().int(),
  currency: z.string(),
  total: z.number(),
  purchases: z.number().int(),
  started: z.string().nullable().describe('YYYY-MM of the caller\'s first purchase, when it falls after January of this year.'),
  months: z.array(z.object({ month: z.string(), amount: z.number() })),
  busiest: z.object({ month: z.string(), amount: z.number() }).nullable(),
  previous: z.number().nullable().describe('The year before\'s total, when the caller logged all of it.'),
  categories: z.array(z.object({ name: z.string(), amount: z.number(), purchases: z.number().int(), average: z.number() })).describe('The ten largest top-level categories.'),
  other_categories: z.number().describe('The categories past the ones listed, together.'),
  people: z.array(z.object({ name: z.string(), amount: z.number() })).describe('The ten largest people & things, a shared bill counted by its share.'),
  merchants: z.array(z.object({ name: z.string(), amount: z.number(), purchases: z.number().int() })).describe('The four merchants bought from most often, recurring bills left out; spending breaks a tie.'),
  biggest: z.array(z.object({ id: z.string(), merchant: z.string().nullable(), category: z.string(), amount: z.number(), date: z.string() })).describe('The four largest purchases, recurring bills left out.'),
  weekdays: z.array(z.number()).length(7).describe('Spending by day of the week, Monday first.'),
  watched: z.array(z.object({ group: z.string(), total: z.number() })).describe('What was recorded in each watched group, with no estimate for purchases not checked for it.'),
})
