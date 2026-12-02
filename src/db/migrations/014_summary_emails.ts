import { sql, type Kysely } from 'kysely'

// The weekly and monthly summary emails (VISION.md §4.C): each member's choice, the token in every email's unsubscribe
// link, and each period handled, so a summary goes out once.
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE users
      ADD COLUMN weekly_summary boolean NOT NULL DEFAULT false,
      ADD COLUMN monthly_summary boolean NOT NULL DEFAULT false,
      ADD COLUMN unsubscribe_token uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;

    CREATE TABLE summary_emails (
      household_id uuid NOT NULL REFERENCES households ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
      kind text NOT NULL CHECK (kind IN ('week', 'month')),
      period text NOT NULL,
      status text NOT NULL CHECK (status IN ('empty', 'sending', 'sent', 'failed')),
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, kind, period)
    );
    ALTER TABLE summary_emails ENABLE ROW LEVEL SECURITY;
    CREATE POLICY household_isolation ON summary_emails
      USING (household_id = nullif(current_setting('app.household_id', true), '')::uuid)
      WITH CHECK (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
    GRANT SELECT, INSERT, UPDATE ON summary_emails TO kept_app;

    -- Members who chose a summary, across every household, for the scheduler.
    CREATE FUNCTION kept_summary_members()
    RETURNS TABLE (user_id uuid, household_id uuid, timezone text, weekly boolean, monthly boolean)
    LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
      SELECT u.id, u.household_id, h.timezone, u.weekly_summary, u.monthly_summary
      FROM users u JOIN households h ON h.id = u.household_id
      WHERE u.weekly_summary OR u.monthly_summary
    $$;

    -- The unsubscribe link works signed out: the token finds the member, and p_kind, when given, turns that summary off
    -- ('all' turns off both). Returns the member's language and choices after the change.
    CREATE FUNCTION kept_unsubscribe(p_token uuid, p_kind text)
    RETURNS TABLE (language text, weekly boolean, monthly boolean)
    LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
      UPDATE users SET
        weekly_summary = weekly_summary AND p_kind IS DISTINCT FROM 'week' AND p_kind IS DISTINCT FROM 'all',
        monthly_summary = monthly_summary AND p_kind IS DISTINCT FROM 'month' AND p_kind IS DISTINCT FROM 'all'
      WHERE unsubscribe_token = p_token
      RETURNING language, weekly_summary, monthly_summary
    $$;

    REVOKE ALL ON FUNCTION kept_summary_members(), kept_unsubscribe(uuid, text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION kept_summary_members(), kept_unsubscribe(uuid, text) TO kept_app;
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    DROP FUNCTION kept_unsubscribe(uuid, text);
    DROP FUNCTION kept_summary_members();
    DROP TABLE summary_emails;
    ALTER TABLE users DROP COLUMN weekly_summary, DROP COLUMN monthly_summary, DROP COLUMN unsubscribe_token;
  `.execute(db)
}
