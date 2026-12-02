import { sql, type Kysely } from 'kysely'

// How many times each summary was sent, when it was last claimed and what it sends, so a refused one stops being
// retried, one cut off by a crash is claimed again, and a retry sends the same email (IMPLEMENTATION.md §6).
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE summary_emails
      ADD COLUMN attempts integer NOT NULL DEFAULT 1,
      ADD COLUMN claimed_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN payload jsonb;
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE summary_emails DROP COLUMN attempts, DROP COLUMN claimed_at, DROP COLUMN payload`.execute(db)
}
