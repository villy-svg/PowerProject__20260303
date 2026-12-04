-- =========================================================================
-- DISK IO & RLS PERFORMANCE OPTIMIZATION
-- Migration: 20261204101500_disk_io_and_rls_performance.sql
--
-- Addresses production Disk IO & CPU hotspots observed in pg_stat_statements
-- and pg_stat_user_tables:
--   1. Partial index on daily_attendances for open sessions (eliminates full
--      historical table scans in rpc_auto_checkout_stale_sessions & overtime checks).
--   2. Schedules rpc_auto_checkout_stale_sessions() via pg_cron every 6 hours
--      (staggered at minute 15, away from check_overtime_alerts at minute 0)
--      so client polling no longer triggers stale-session cleanup scans.
--   3. Marks is_master_admin(), is_elevated_role(), and is_global_reader() as
--      STABLE with SET search_path = public, pg_catalog and (SELECT auth.uid())
--      so Postgres caches their result per statement instead of per row
--      (eliminates millions of redundant user_profiles seq scans).
--
-- RBAC Parity: Zero permission or capability changes; boolean logic is identical.
-- =========================================================================

-- ─── 1. PARTIAL INDEX FOR OPEN ATTENDANCE SESSIONS ──────────────────────────
-- Only rows with an open session (logout_time: null) are indexed (~10-50 rows),
-- keeping index size tiny and write overhead near zero for closed shifts.
CREATE INDEX IF NOT EXISTS idx_daily_attendances_open_sessions_shift_date
  ON public.daily_attendances (shift_date)
  WHERE session_logs_data @> '[{"logout_time": null}]'::jsonb;


-- ─── 2. SCHEDULE STALE SESSION AUTO-CHECKOUT VIA PG_CRON ────────────────────
-- Replaces per-client 60s frontend polling of rpc_auto_checkout_stale_sessions().
-- Guarded so local/test environments without pg_cron apply cleanly.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid)
    FROM cron.job
    WHERE jobname = 'auto_checkout_stale_sessions_cron';

    PERFORM cron.schedule(
      'auto_checkout_stale_sessions_cron',
      '15 */6 * * *',
      'SELECT public.rpc_auto_checkout_stale_sessions()'
    );
  END IF;
END;
$$;


-- ─── 3. MARK ADMIN/ELEVATED RLS HELPERS AS STABLE ───────────────────────────
-- Previously defaulted to VOLATILE, forcing Postgres to re-query user_profiles
-- once per scanned row in every RLS policy that calls these helpers.
CREATE OR REPLACE FUNCTION public.is_master_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = (SELECT auth.uid())
      AND role_id = 'master_admin'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_elevated_role()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = (SELECT auth.uid())
      AND role_id IN ('master_admin', 'vertical_admin')
  );
$$;

CREATE OR REPLACE FUNCTION public.is_global_reader()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = (SELECT auth.uid())
      AND role_id IN ('master_admin', 'master_viewer')
  );
$$;


-- ─── 4. POSTGREST SCHEMA RELOAD (MANDATORY) ─────────────────────────────────
NOTIFY pgrst, 'reload schema';
