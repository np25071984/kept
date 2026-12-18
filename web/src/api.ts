import { attachmentName } from '../../src/domain/export.js'
import { accessToken } from './auth.js'
import type { ApiKey, Cap, Connection, CostCenter, Invite, Member, Note, Question, Recurring, Review, Setup, Transaction, Watch } from './lib/types.js'

// The REST API (IMPLEMENTATION.md §3), with the signed-in member's token.

export type { Review }

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export class SignedOut extends Error {}

// Retries once with a fresh token.
async function send(method: string, url: string, body?: unknown): Promise<Response> {
  for (const force of [false, true]) {
    const token = await accessToken(force)
    if (!token) throw new SignedOut()
    const res = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { 'content-type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    })
    if (res.status === 401 && !force) continue
    if (res.status === 401) throw new SignedOut()
    return res
  }
  throw new SignedOut()
}

async function failure(res: Response): Promise<ApiError> {
  const data = await res.json()
  return new ApiError(res.status, data.error?.code ?? 'error', data.error?.message ?? 'Something went wrong.')
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await send(method, url, body)
  if (res.status === 204) return undefined as T
  if (!res.ok) throw await failure(res)
  return await res.json() as T
}

// A plain link can't carry the bearer token, so the file is fetched and then saved from memory.
async function download(url: string, fallbackName: string): Promise<void> {
  const res = await send('GET', url)
  if (!res.ok) throw await failure(res)
  const href = URL.createObjectURL(await res.blob())
  const link = document.createElement('a')
  link.href = href
  link.download = attachmentName(res.headers.get('content-disposition'), fallbackName)
  link.click()
  // Safari can lose the download if the address is revoked right after the click.
  setTimeout(() => URL.revokeObjectURL(href), 60_000)
}

export interface TransactionFilters {
  from?: string
  to?: string
  merchant?: string
  category?: string
  cost_center?: string
  item?: string
}

const query = (params: Record<string, string | undefined>) => {
  const entries = Object.entries(params).filter((entry): entry is [string, string] => !!entry[1])
  return entries.length ? `?${new URLSearchParams(entries)}` : ''
}

export const api = {
  setup: () => call<Setup>('GET', '/api/v1/setup'),
  updateSetup: (patch: { name?: string; currency?: string; timezone?: string }) => call<Setup>('PATCH', '/api/v1/setup', patch),
  updateMe: (patch: { name?: string; language?: 'en' | 'ru' | null; weekly_summary?: boolean; monthly_summary?: boolean; yearly_review?: boolean }) => call<Setup>('PATCH', '/api/v1/me', patch),
  deleteAccount: (confirmEmail: string) => call<void>('DELETE', '/api/v1/me', { confirm_email: confirmEmail }),
  downloadExport: () => download('/api/v1/export', 'kept-export.json'),
  downloadPurchasesCsv: () => download('/api/v1/export/purchases.csv', 'kept-purchases.csv'),
  recurring: () => call<{ repeats: Recurring[]; month: { month: string; total: number; to_come: number } }>('GET', '/api/v1/repeats'),
  makeRecurring: (body: { transaction_id: string; frequency: string; interval?: number; anchor?: string }) => call<Recurring>('POST', '/api/v1/repeats', body),
  updateRecurring: (id: string, patch: { amount?: number; merchant?: string; frequency?: string; interval?: number; anchor?: string; ends_on?: string | null; paused?: boolean }) => call<Recurring>('PATCH', `/api/v1/repeats/${id}`, patch),
  deleteRecurring: (id: string) => call<void>('DELETE', `/api/v1/repeats/${id}`),
  summary: (q: Record<string, string>) => call<{ first_date: string | null; totals: { key: string; amount: number; period: string | null }[]; watched: { group: string; total: number; checked_share: number | null; estimate: number | null }[] }>('GET', `/api/v1/expenses/summary?${new URLSearchParams(q)}`),
  reviews: () => call<{ years: number[] }>('GET', '/api/v1/reviews').then((r) => r.years),
  review: (year: number) => call<Review>('GET', `/api/v1/reviews/${year}`),
  questions: () => call<{ questions: Question[] }>('GET', '/api/v1/questions').then((r) => r.questions),
  answer: (id: string, answer: string) => call<void>('POST', `/api/v1/questions/${encodeURIComponent(id)}/answer`, { answer }),
  caps: () => call<{ caps: Cap[] }>('GET', '/api/v1/caps').then((r) => r.caps),
  addCap: (body: { category?: string; cost_center?: string; amount: number; period: string }) => call<Cap>('POST', '/api/v1/caps', body),
  updateCap: (id: string, patch: { amount?: number; period?: string }) => call<Cap>('PATCH', `/api/v1/caps/${id}`, patch),
  deleteCap: (id: string) => call<void>('DELETE', `/api/v1/caps/${id}`),
  members: () => call<{ members: Member[]; invites: Invite[] }>('GET', '/api/v1/members'),
  setRole: (id: string, role: 'owner' | 'member') => call('PATCH', `/api/v1/members/${id}`, { role }),
  removeMember: (id: string) => call<void>('DELETE', `/api/v1/members/${id}`),
  invite: (email: string) => call('POST', '/api/v1/invites', { email }),
  cancelInvite: (id: string) => call<void>('DELETE', `/api/v1/invites/${id}`),
  purchases: (params: URLSearchParams, limit: number, offset: number) => {
    const p = new URLSearchParams(params)
    p.set('limit', String(limit))
    p.set('offset', String(offset))
    return call<{ transactions: Transaction[]; count: number; total: number; lines_total?: number }>('GET', `/api/v1/transactions?${p}`)
  },
  transactions: (filters: TransactionFilters) => call<{ transactions: Transaction[] }>('GET', `/api/v1/transactions${query({ ...filters, limit: '500' })}`).then((r) => r.transactions),
  transaction: (id: string) => call<Transaction>('GET', `/api/v1/transactions/${id}`),
  updateTransaction: (id: string, patch: unknown) => call<Transaction>('PATCH', `/api/v1/transactions/${id}`, patch),
  deleteTransaction: (id: string) => call<void>('DELETE', `/api/v1/transactions/${id}`),
  merge: (keepId: string, otherId: string) => call<Transaction>('POST', `/api/v1/transactions/${keepId}/merge`, { other_id: otherId }),
  categories: () => call<{ categories: { path: string }[] }>('GET', '/api/v1/categories').then((r) => r.categories.map((c) => c.path)),
  costCenters: () => call<{ cost_centers: CostCenter[] }>('GET', '/api/v1/cost-centers').then((r) => r.cost_centers),

  addCategory: (path: string) => call('POST', '/api/v1/categories', { path }),
  renameCategory: (path: string, newPath: string) => call('PATCH', '/api/v1/categories', { path, new_path: newPath }),
  deleteCategory: (path: string) => call<void>('DELETE', `/api/v1/categories${query({ path })}`),
  addCostCenter: (body: { name: string; kind: string }) => call<CostCenter>('POST', '/api/v1/cost-centers', body),
  updateCostCenter: (name: string, patch: { new_name?: string; kind?: string }) => call<CostCenter>('PATCH', '/api/v1/cost-centers', { name, ...patch }),
  deleteCostCenter: (name: string) => call<void>('DELETE', `/api/v1/cost-centers${query({ name })}`),

  watches: () => call<{ watches: Watch[] }>('GET', '/api/v1/watches').then((r) => r.watches),
  watch: (body: unknown) => call<Watch>('POST', '/api/v1/watches', body),
  stopWatching: (id: string) => call<void>('DELETE', `/api/v1/watches/${id}`),
  notes: () => call<{ notes: Note[] }>('GET', '/api/v1/notes').then((r) => r.notes),
  addNote: (body: unknown) => call<Note>('POST', '/api/v1/notes', body),
  updateNote: (id: string, body: unknown) => call<Note>('PATCH', `/api/v1/notes/${id}`, body),
  deleteNote: (id: string) => call<void>('DELETE', `/api/v1/notes/${id}`),

  apiKeys: () => call<{ api_keys: ApiKey[] }>('GET', '/api/v1/api-keys').then((r) => r.api_keys),
  createApiKey: (name: string) => call<{ id: string; key: string }>('POST', '/api/v1/api-keys', { name }),
  revokeApiKey: (id: string) => call<void>('DELETE', `/api/v1/api-keys/${id}`),
  connections: () => call<{ connections: Connection[] }>('GET', '/api/v1/connections').then((r) => r.connections),
  disconnect: (clientId: string) => call<void>('DELETE', `/api/v1/connections/${encodeURIComponent(clientId)}`),
  createClient: (name: string, redirectUri: string) => call<{ client_id: string; client_secret: string }>('POST', '/api/v1/connections/clients', { name, redirect_uri: redirectUri }),
}
