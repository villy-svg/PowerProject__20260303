-- =========================================================================
-- POWERPROJECT: Attendance Joining Date Bound (DB-Level Enforcement)
-- Migration: 20261202180000_attendance_joining_date_guard.sql
--
-- Skill compliance:
--   database-migration-policy §3 (new timestamped file), §5 (PostgreSQL Kick)
--   rbac-security-system §3 (SET search_path on SECURITY DEFINER)
--
-- SUMMARY:
--   Enforces that NO user, RPC (rpc_employee_checkin,
--   approve_attendance_edit_request, rpc_submit_unmarked_attendance_action),
--   or stale mobile bundle can mark or request attendance for any shift_date
--   strictly earlier than the employee's canonical Joining Date:
--     COALESCE(employees.hire_date, employees.doj)
--
--   Edge-case safety:
--   - If both hire_date and doj are NULL, attendance is unconstrained.
--   - Attendance ON the joining date (shift_date = joining_date) IS allowed.
--   - Existing legacy rows are NOT broken on unrelated UPDATEs (e.g.,
--     rejecting an old edit request or force-closing an old session); the
--     check runs on INSERT, or on UPDATE only when shift_date or status
--     actually changes.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.func_guard_attendance_joining_date()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_join_date    date;
  v_should_check boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_should_check := true;
  ELSIF TG_OP = 'UPDATE' THEN
    IF TG_TABLE_NAME = 'daily_attendances' THEN
      v_should_check :=
        (NEW.shift_date IS DISTINCT FROM OLD.shift_date)
        OR (NEW.attendance_status IS DISTINCT FROM OLD.attendance_status);
    ELSIF TG_TABLE_NAME = 'attendance_edit_requests' THEN
      v_should_check :=
        (NEW.shift_date IS DISTINCT FROM OLD.shift_date)
        OR (NEW.suggested_status IS DISTINCT FROM OLD.suggested_status);
    END IF;
  END IF;

  IF NOT v_should_check OR NEW.employee_id IS NULL OR NEW.shift_date IS NULL THEN
    RETURN NEW;
  END IF;

  -- Prefer actively maintained hire_date over legacy doj column
  SELECT COALESCE(e.hire_date, e.doj)
  INTO v_join_date
  FROM public.employees e
  WHERE e.id = NEW.employee_id;

  IF v_join_date IS NOT NULL AND NEW.shift_date < v_join_date THEN
    RAISE EXCEPTION 'Cannot mark attendance before employee joining date (%).', v_join_date
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_daily_attendances_joining_date_guard ON public.daily_attendances;
CREATE TRIGGER trg_daily_attendances_joining_date_guard
  BEFORE INSERT OR UPDATE ON public.daily_attendances
  FOR EACH ROW
  EXECUTE FUNCTION public.func_guard_attendance_joining_date();

DROP TRIGGER IF EXISTS trg_attendance_edit_requests_joining_date_guard ON public.attendance_edit_requests;
CREATE TRIGGER trg_attendance_edit_requests_joining_date_guard
  BEFORE INSERT OR UPDATE ON public.attendance_edit_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.func_guard_attendance_joining_date();

NOTIFY pgrst, 'reload schema';
