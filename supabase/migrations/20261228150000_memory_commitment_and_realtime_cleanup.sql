-- =========================================================================
-- MEMORY COMMITMENT, CONNECTION POOL & REALTIME CLEANUP
-- Migration: 20261228150000_memory_commitment_and_realtime_cleanup.sql
--
-- Addresses recurring Production Memory Commitment (Committed_AS -> Severe)
-- and PostgREST pool saturation (PGRST003 / 504) observed on Micro (1 GB):
--   1. Caps authenticator role memory & reaps wedged idle-in-tx sessions:
--        - idle_in_transaction_session_timeout = 15s (stops abandoned
--          PostgREST transactions from wedging the 10-connection pool).
--        - work_mem = 2MB (halves per-sort/hash commit spikes under load).
--        - max_parallel_workers_per_gather = 0 (avoids extra forked worker
--          processes on a ~49 MB database).
--   2. Idempotently removes public.tasks from supabase_realtime publication
--      (matches Staging parity; no active frontend subscribes to tasks
--      Realtime, stopping realtime.list_changes CPU burn and WAL polling).
--   3. Converts remaining VOLATILE RLS helper functions to STABLE with
--      (SELECT auth.uid()) initPlan caching and explicit search_path so
--      Postgres caches results per statement instead of per row.
--
-- RBAC Parity: Zero permission or capability changes; boolean logic is
-- 100% identical to prior definitions.
-- =========================================================================

-- ─── 1. AUTHENTICATOR ROLE MEMORY & IDLE-IN-TX SAFEGUARDS ───────────────────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN
    ALTER ROLE authenticator SET idle_in_transaction_session_timeout = '15s';
    ALTER ROLE authenticator SET work_mem = '2MB';
    ALTER ROLE authenticator SET max_parallel_workers_per_gather = 0;
  END IF;
END;
$$;


-- ─── 2. DROP UNUSED PUBLIC.TASKS FROM SUPABASE_REALTIME PUBLICATION ─────────
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'tasks'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.tasks;
  END IF;
END;
$$;


-- ─── 3. MARK REMAINING RLS HELPERS STABLE + INITPLAN (SELECT auth.uid()) ────
CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT COALESCE(
    (SELECT is_active FROM public.user_profiles WHERE id = (SELECT auth.uid())),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.get_task_assigned_to(p_task_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT assigned_to FROM public.tasks WHERE id = p_task_id;
$$;

CREATE OR REPLACE FUNCTION public.get_task_created_by(p_task_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT created_by FROM public.tasks WHERE id = p_task_id;
$$;

CREATE OR REPLACE FUNCTION public.is_task_assignee(p_task_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.task_context_links tcl
    JOIN public.user_profiles up ON up.employee_id = tcl.entity_id
    WHERE tcl.source_id = p_task_id
      AND tcl.entity_type = 'assignee'
      AND up.id = p_user_id
  );
$$;

CREATE OR REPLACE FUNCTION public.get_user_permission_level(v_id text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid     uuid := (SELECT auth.uid());
  v_role_id text;
  v_level   text;
BEGIN
  SELECT role_id INTO v_role_id
  FROM public.user_profiles
  WHERE id = v_uid;

  IF v_role_id = 'master_admin' THEN RETURN 'admin';
  ELSIF v_role_id = 'master_editor' THEN RETURN 'editor';
  ELSIF v_role_id = 'master_contributor' THEN RETURN 'contributor';
  ELSIF v_role_id = 'master_viewer' THEN RETURN 'viewer';
  END IF;

  SELECT access_level INTO v_level
  FROM public.vertical_access
  WHERE user_id = v_uid
    AND vertical_id = UPPER(TRIM(v_id));

  RETURN COALESCE(v_level, 'viewer');
END;
$$;

CREATE OR REPLACE FUNCTION public.check_task_junction(p_task_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles up
    JOIN public.employees e ON e.id = up.employee_id
    JOIN public.employee_status_definitions esd ON esd.code = e.status
    WHERE up.id = (SELECT auth.uid())
      AND esd.can_be_task_assignee = true
      AND EXISTS (
        SELECT 1 FROM public.task_context_links tcl_hub
        WHERE tcl_hub.source_id = p_task_id
          AND tcl_hub.entity_type = 'hub'
          AND tcl_hub.entity_id = e.hub_id
          AND tcl_hub.is_active = true
      )
      AND (
        NOT EXISTS (
            SELECT 1 FROM public.task_context_links tcl_any_role
            WHERE tcl_any_role.source_id = p_task_id
              AND tcl_any_role.entity_type = 'role'
              AND tcl_any_role.is_active = true
        )
        OR EXISTS (
            SELECT 1 FROM public.task_context_links tcl_role
            WHERE tcl_role.source_id = p_task_id
              AND tcl_role.entity_type = 'role'
              AND tcl_role.entity_id = e.role_id
              AND tcl_role.is_active = true
        )
      )
  );
$$;


-- ─── 4. POSTGREST CONFIG & SCHEMA RELOAD (MANDATORY) ────────────────────────
NOTIFY pgrst, 'reload config';
NOTIFY pgrst, 'reload schema';
