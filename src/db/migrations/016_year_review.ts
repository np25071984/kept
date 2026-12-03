import { sql, type Kysely } from 'kysely'

// The year in review (VISION.md §4.C): every member gets it unless they turn it off, it is handled like a summary as
// kind 'year', and its unsubscribe link turns it off.
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE users ADD COLUMN yearly_review boolean NOT NULL DEFAULT true;

    ALTER TABLE summary_emails DROP CONSTRAINT summary_emails_kind_check;
    ALTER TABLE summary_emails ADD CONSTRAINT summary_emails_kind_check CHECK (kind IN ('week', 'month', 'year'));

    DROP FUNCTION kept_summary_members();
    CREATE FUNCTION kept_summary_members()
    RETURNS TABLE (user_id uuid, household_id uuid, timezone text, weekly boolean, monthly boolean, yearly boolean)
    LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
      SELECT u.id, u.household_id, h.timezone, u.weekly_summary, u.monthly_summary, u.yearly_review
      FROM users u JOIN households h ON h.id = u.household_id
      WHERE u.weekly_summary OR u.monthly_summary OR u.yearly_review
    $$;

    DROP FUNCTION kept_unsubscribe(uuid, text);
    CREATE FUNCTION kept_unsubscribe(p_token uuid, p_kind text)
    RETURNS TABLE (language text, weekly boolean, monthly boolean, yearly boolean)
    LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
      UPDATE users SET
        weekly_summary = weekly_summary AND p_kind IS DISTINCT FROM 'week' AND p_kind IS DISTINCT FROM 'all',
        monthly_summary = monthly_summary AND p_kind IS DISTINCT FROM 'month' AND p_kind IS DISTINCT FROM 'all',
        yearly_review = yearly_review AND p_kind IS DISTINCT FROM 'year' AND p_kind IS DISTINCT FROM 'all'
      WHERE unsubscribe_token = p_token
      RETURNING language, weekly_summary, monthly_summary, yearly_review
    $$;

    REVOKE ALL ON FUNCTION kept_summary_members(), kept_unsubscribe(uuid, text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION kept_summary_members(), kept_unsubscribe(uuid, text) TO kept_app;
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    DROP FUNCTION kept_unsubscribe(uuid, text);
    CREATE FUNCTION kept_unsubscribe(p_token uuid, p_kind text)
    RETURNS TABLE (language text, weekly boolean, monthly boolean)
    LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
      UPDATE users SET
        weekly_summary = weekly_summary AND p_kind IS DISTINCT FROM 'week' AND p_kind IS DISTINCT FROM 'all',
        monthly_summary = monthly_summary AND p_kind IS DISTINCT FROM 'month' AND p_kind IS DISTINCT FROM 'all'
      WHERE unsubscribe_token = p_token
      RETURNING language, weekly_summary, monthly_summary
    $$;
    DROP FUNCTION kept_summary_members();
    CREATE FUNCTION kept_summary_members()
    RETURNS TABLE (user_id uuid, household_id uuid, timezone text, weekly boolean, monthly boolean)
    LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
      SELECT u.id, u.household_id, h.timezone, u.weekly_summary, u.monthly_summary
      FROM users u JOIN households h ON h.id = u.household_id
      WHERE u.weekly_summary OR u.monthly_summary
    $$;
    REVOKE ALL ON FUNCTION kept_summary_members(), kept_unsubscribe(uuid, text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION kept_summary_members(), kept_unsubscribe(uuid, text) TO kept_app;
    DELETE FROM summary_emails WHERE kind = 'year';
    ALTER TABLE summary_emails DROP CONSTRAINT summary_emails_kind_check;
    ALTER TABLE summary_emails ADD CONSTRAINT summary_emails_kind_check CHECK (kind IN ('week', 'month'));
    ALTER TABLE users DROP COLUMN yearly_review;
  `.execute(db)
}
