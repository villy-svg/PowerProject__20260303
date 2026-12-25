-- =========================================================================
-- POWERPROJECT: Lock Assigned Remarks Manager Items to Admin Only
-- Migration: 20261225111000_lock_assigned_remarks_to_admin.sql
--
-- Purpose:
--   On Employees -> Remarks Manager (vertical_id = 'EMPLOYEES' or
--   task_board containing 'Employees'), if the calling user is assigned to
--   the remark, ONLY an Admin (Master Admin or Remarks Manager Admin —
--   i.e., EMPLOYEES vertical 'admin' without a lower feature_access override
--   on 'canAccessEmployeeTasks') may modify or delete that remark.
--
--   Proof of Work preservation:
--   Assigned non-admins may still submit Proof of Work (stored in
--   public.submissions). When "Submit for Review" transitions ONLY stage_id
--   to 'REVIEW' (with zero changes to text, description, priority/grade,
--   assigned_to, metadata, hierarchy, etc.), that stage-only update is
--   permitted. All other UPDATEs and all DELETEs by non-admin assignees are
--   rejected with a clear exception.
--
-- Skill compliance:
--   database-migration-policy §2 (Idempotent), §3 (Timestamped), §5 (NOTIFY pgrst)
--   database-table-naming-convention (trg_tasks_* / func_tasks_*)
--   rbac-security-system §3 & §8 (Least-privilege SECURITY DEFINER + staging/prod parity)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.func_tasks_protect_assigned_remarks()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_caller_uid     uuid := auth.uid();
  v_caller_emp_id  uuid;
  v_is_remark      boolean;
  v_is_assignee    boolean;
  v_vertical_level text;
  v_feature_level  text;
BEGIN
  -- 1. Scope strictly to Employees -> Remarks Manager tasks
  v_is_remark :=
    UPPER(TRIM(COALESCE(OLD.vertical_id, ''))) IN ('EMPLOYEES', 'EMPLOYEE_TASKS')
    OR (COALESCE(OLD.task_board, '[]'::jsonb) ? 'Employees');

  IF NOT v_is_remark THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  -- 2. Trusted server / service_role / internal RPC bypass contexts
  IF current_user = 'service_role'
     OR v_caller_uid IS NULL
     OR current_setting('app.bypass_task_column_guard', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  -- 3. Resolve caller's linked employee_id and check if caller is assigned to this remark
  SELECT up.employee_id INTO v_caller_emp_id
  FROM public.user_profiles up
  WHERE up.id = v_caller_uid;

  v_is_assignee :=
    (v_caller_emp_id IS NOT NULL AND OLD.assigned_to = v_caller_emp_id)
    OR (OLD.assigned_to = v_caller_uid)
    OR EXISTS (
      SELECT 1
      FROM public.task_context_links tcl
      WHERE tcl.source_id = OLD.id
        AND tcl.source_type = 'task'
        AND tcl.entity_type = 'assignee'
        AND COALESCE(tcl.is_active, true) = true
        AND (
          (v_caller_emp_id IS NOT NULL AND tcl.entity_id = v_caller_emp_id)
          OR tcl.entity_id = v_caller_uid
        )
    );

  IF NOT v_is_assignee THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  -- 4. Caller IS assigned to this remark: permit only Master Admin or Remarks Manager Admin
  IF public.is_master_admin() THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  v_vertical_level := LOWER(TRIM(COALESCE(public.get_user_permission_level('EMPLOYEES'), 'none')));

  SELECT LOWER(TRIM(fa.access_level)) INTO v_feature_level
  FROM public.feature_access fa
  WHERE fa.user_id = v_caller_uid
    AND UPPER(TRIM(fa.vertical_id)) = 'EMPLOYEES'
    AND fa.feature_id = 'canAccessEmployeeTasks'
  LIMIT 1;

  IF v_vertical_level = 'admin' AND COALESCE(v_feature_level, 'admin') = 'admin' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  -- 5. Allow Proof-of-Work "Submit for Review" stage-only transition (all other columns untouched)
  IF TG_OP = 'UPDATE'
     AND NEW.stage_id = 'REVIEW'
     AND OLD.stage_id IS DISTINCT FROM 'REVIEW'
     AND (to_jsonb(NEW) - ARRAY['stage_id', 'last_updated_by', 'updated_at'])
       = (to_jsonb(OLD) - ARRAY['stage_id', 'last_updated_by', 'updated_at']) THEN
    RETURN NEW;
  END IF;

  -- 6. Block all other edits and all deletes by non-admin assignees
  RAISE EXCEPTION 'Assigned remarks can only be modified or deleted by an Admin.';
END;
$$;

DROP TRIGGER IF EXISTS trg_tasks_protect_assigned_remarks ON public.tasks;
CREATE TRIGGER trg_tasks_protect_assigned_remarks
  BEFORE UPDATE OR DELETE ON public.tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.func_tasks_protect_assigned_remarks();

REVOKE ALL ON FUNCTION public.func_tasks_protect_assigned_remarks() FROM PUBLIC, anon, authenticated;

-- Reload PostgREST Schema Cache (Mandatory per database-migration-policy §5)
NOTIFY pgrst, 'reload schema';
