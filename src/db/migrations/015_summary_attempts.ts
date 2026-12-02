import { sql, type Kysely } from 'kysely'

// How many times each summary was sent, so one Resend keeps refusing stops being retried (IMPLEMENTATION.md §6).
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE summary_emails ADD COLUMN attempts integer NOT NULL DEFAULT 1`.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE summary_emails DROP COLUMN attempts`.execute(db)
}
