import { Kysely, PostgresDialect, sql, type Transaction } from 'kysely'
import { Migrator } from 'kysely/migration'
import pg from 'pg'
import * as initial from './migrations/001_initial.js'
import * as oauth from './migrations/002_oauth.js'
import * as memory from './migrations/003_memory.js'
import * as links from './migrations/004_drop_cost_center_links.js'
import * as householdTimezone from './migrations/005_household_timezone.js'
import * as createHouseholdFn from './migrations/006_create_household.js'
import * as caps from './migrations/007_caps.js'
import * as questions from './migrations/008_questions.js'
import * as language from './migrations/009_language.js'
import * as performance from './migrations/010_performance.js'
import * as signInRequests from './migrations/011_sign_in_requests.js'
import * as inviteRequests from './migrations/012_invite_requests.js'
import * as createdVia from './migrations/013_created_via.js'
import * as summaryEmails from './migrations/014_summary_emails.js'
import * as summaryRetries from './migrations/015_summary_retries.js'
import * as yearReview from './migrations/016_year_review.js'
import type { Database } from './schema.js'

// Dates stay 'YYYY-MM-DD' strings; JavaScript Date would shift them by the machine's time zone.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value)

export type Db = Kysely<Database>
export type Tx = Transaction<Database>

export function createDb(connectionString: string): Db {
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString, max: 10 }) }) })
}

// Runs `fn` in a transaction scoped to one household: row-level security admits only that household's rows (IMPLEMENTATION.md §4).
export async function inHousehold<T>(db: Db, householdId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction().execute(async (tx) => {
    await sql`select set_config('app.household_id', ${householdId}, true)`.execute(tx)
    return fn(tx)
  })
}

// Queries rely on row-level security to keep to the caller's household, which holds only for a role that neither owns the
// tables nor bypasses it (IMPLEMENTATION.md §4).
export function roleProblem(role: { name: string; superuser: boolean; bypassrls: boolean; ownsTables: boolean }): string | null {
  if (role.superuser || role.bypassrls || role.ownsTables) return `DATABASE_URL connects as ${role.name}, which row-level security doesn't bind. Use the kept_app role.`
  return null
}

export async function checkRole(db: Db): Promise<string | null> {
  const { rows } = await sql<{ name: string; superuser: boolean; bypassrls: boolean; owns_tables: boolean }>`
    select current_user as name, rolsuper as superuser, rolbypassrls as bypassrls,
      exists (select 1 from pg_tables where schemaname = 'public' and tableowner = current_user) as owns_tables
    from pg_roles where rolname = current_user
  `.execute(db)
  const role = rows[0]!
  return roleProblem({ name: role.name, superuser: role.superuser, bypassrls: role.bypassrls, ownsTables: role.owns_tables })
}

export function migrator(db: Kysely<any>): Migrator {
  return new Migrator({
    db,
    provider: { getMigrations: async () => ({ '001_initial': initial, '002_oauth': oauth, '003_memory': memory, '004_drop_cost_center_links': links, '005_household_timezone': householdTimezone, '006_create_household': createHouseholdFn, '007_caps': caps, '008_questions': questions, '009_language': language, '010_performance': performance, '011_sign_in_requests': signInRequests, '012_invite_requests': inviteRequests, '013_created_via': createdVia, '014_summary_emails': summaryEmails, '015_summary_retries': summaryRetries, '016_year_review': yearReview }) },
  })
}

export async function migrateToLatest(db: Kysely<any>): Promise<void> {
  const { error, results } = await migrator(db).migrateToLatest()
  for (const result of results ?? []) {
    if (result.status === 'Error') throw new Error(`Migration ${result.migrationName} failed`)
  }
  if (error) throw error
}