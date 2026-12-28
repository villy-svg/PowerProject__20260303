-- =========================================================================
-- POWERPROJECT: Roster Manager — Schedule Plan Schema & RPC Enhancements
-- Migration: 20261228103000_roster_manager_schedule_enhancements.sql
--
-- Reuses existing public.employee_schedule_plans,
-- public.employee_schedule_plan_entries, and public.vw_latest_approved_schedules.
-- =========================================================================

-- 1. Additive shift_type column + fast lookup index
ALTER TABLE public.employee_schedule_plan_entries
  ADD COLUMN IF NOT EXISTS shift_type public.shift_type_enum;

CREATE INDEX IF NOT EXISTS idx_employee_schedule_plan_entries_emp_date
  ON public.employee_schedule_plan_entries (employee_id, shift_date);

-- 2. Refresh view (shift_type appended at end to satisfy PostgreSQL CREATE OR REPLACE VIEW)
CREATE OR REPLACE VIEW public.vw_latest_approved_schedules WITH (security_invoker = true) AS
SELECT DISTINCT ON (e.employee_id, e.shift_date)
  e.id,
  e.employee_id,
  e.shift_date,
  e.attendance_status,
  e.hub_id,
  p.id         AS plan_id,
  p.updated_at AS plan_updated_at,
  e.shift_type
FROM public.employee_schedule_plan_entries e
JOIN public.employee_schedule_plans p ON e.plan_id = p.id
WHERE p.plan_status = 'approved'
ORDER BY e.employee_id, e.shift_date, p.updated_at DESC, p.created_at DESC;

GRANT SELECT ON public.vw_latest_approved_schedules TO authenticated;

-- 3. Fix & harden rpc_upsert_schedule_attendances (set-based, removes invalid hub_id,
--    tags marked_source = 'schedule_plan', respects joining/exit bounds & IST today+)
CREATE OR REPLACE FUNCTION public.rpc_upsert_schedule_attendances(p_entries jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_actor_id  uuid := auth.uid();
BEGIN
  IF public.get_user_permission_level('employees') NOT IN ('editor', 'admin') THEN
    RAISE EXCEPTION 'Unauthorized: Requires editor or admin access';
  END IF;
  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' THEN RETURN; END IF;

  INSERT INTO public.daily_attendances (
    employee_id, shift_date, attendance_status, marked_by, approved_by, marked_source, updated_at
  )
  SELECT DISTINCT ON (r.employee_id, r.shift_date)
    r.employee_id, r.shift_date, r.attendance_status, v_actor_id, v_actor_id, 'schedule_plan', now()
  FROM jsonb_to_recordset(p_entries) AS r(
    employee_id uuid, shift_date date, attendance_status public.attendance_status_enum
  )
  JOIN public.employees e ON e.id = r.employee_id
  WHERE r.employee_id IS NOT NULL
    AND r.shift_date >= v_today_ist
    AND r.attendance_status IN ('week-off', 'leave')
    AND (COALESCE(e.hire_date, e.doj) IS NULL OR r.shift_date >= COALESCE(e.hire_date, e.doj))
    AND (e.exit_date IS NULL OR r.shift_date <= e.exit_date)
  ON CONFLICT (employee_id, shift_date) DO NOTHING;
END;
$$;

-- 4. Fix & harden rpc_clear_ghost_attendances (only clears today/future schedule_plan WO/L rows)
CREATE OR REPLACE FUNCTION public.rpc_clear_ghost_attendances(p_entries jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF public.get_user_permission_level('employees') NOT IN ('editor', 'admin') THEN
    RAISE EXCEPTION 'Unauthorized: Requires editor or admin access';
  END IF;
  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' THEN RETURN; END IF;

  DELETE FROM public.daily_attendances da
  USING jsonb_to_recordset(p_entries) AS r(employee_id uuid, shift_date date)
  WHERE da.employee_id = r.employee_id
    AND da.shift_date = r.shift_date
    AND da.shift_date >= v_today_ist
    AND da.first_login_time IS NULL
    AND da.session_logs_data = '[]'::jsonb
    AND da.attendance_status IN ('week-off', 'leave')
    AND da.marked_source = 'schedule_plan';
END;
$$;

-- 5. Fix pre-existing column typo (`status` -> `plan_status`) in rpc_approve_schedule_plan
CREATE OR REPLACE FUNCTION public.rpc_approve_schedule_plan(
  p_plan_id uuid, p_reviewer_id uuid, p_week_offs jsonb, p_non_week_offs jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF public.get_user_permission_level('employees') NOT IN ('editor', 'admin') THEN
    RAISE EXCEPTION 'Unauthorized: Requires editor or admin access';
  END IF;

  UPDATE public.employee_schedule_plans
  SET plan_status = 'approved',
      reviewed_by = COALESCE(auth.uid(), p_reviewer_id),
      updated_at  = now()
  WHERE id = p_plan_id;

  IF p_non_week_offs IS NOT NULL AND jsonb_array_length(p_non_week_offs) > 0 THEN
    PERFORM public.rpc_clear_ghost_attendances(p_non_week_offs);
  END IF;
  IF p_week_offs IS NOT NULL AND jsonb_array_length(p_week_offs) > 0 THEN
    PERFORM public.rpc_upsert_schedule_attendances(p_week_offs);
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_approve_schedule_plan(uuid, uuid, jsonb, jsonb) TO authenticated;

-- 6. Atomic Roster Manager publish RPC — reuses rpc_clear_ghost_attendances &
--    rpc_upsert_schedule_attendances (no duplicated attendance sync logic).
CREATE OR REPLACE FUNCTION public.rpc_publish_roster_plan(
  p_date_from date, p_date_to date, p_entries jsonb, p_review_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_actor_id        uuid := auth.uid();
  v_started_at      timestamptz := now();
  v_plan_id         uuid;
  v_scoped_entries  jsonb;
  v_entries_saved   integer := 0;
  v_premarked_count integer := 0;
BEGIN
  IF public.get_user_permission_level('employees') NOT IN ('editor', 'admin') THEN
    RAISE EXCEPTION 'Unauthorized: Requires editor or admin access';
  END IF;
  IF p_date_from IS NULL OR p_date_to IS NULL OR p_date_to < p_date_from THEN
    RAISE EXCEPTION 'Invalid roster date range.';
  END IF;
  IF (p_date_to - p_date_from) > 14 THEN
    RAISE EXCEPTION 'Roster upload window cannot exceed 15 days (got % days).', (p_date_to - p_date_from + 1);
  END IF;
  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' OR jsonb_array_length(p_entries) = 0 THEN
    RAISE EXCEPTION 'Roster upload contains no valid entries.';
  END IF;

  INSERT INTO public.employee_schedule_plans (
    submitted_by, reviewed_by, plan_status, date_from, date_to, review_note
  )
  VALUES (v_actor_id, v_actor_id, 'approved', p_date_from, p_date_to, p_review_note)
  RETURNING id INTO v_plan_id;

  INSERT INTO public.employee_schedule_plan_entries (
    plan_id, employee_id, shift_date, attendance_status, shift_type, hub_id
  )
  SELECT DISTINCT ON (r.employee_id, r.shift_date)
    v_plan_id,
    r.employee_id,
    r.shift_date,
    r.attendance_status,
    NULLIF(r.shift_type, '')::public.shift_type_enum,
    NULLIF(r.hub_id, '')::uuid
  FROM jsonb_to_recordset(p_entries) AS r(
    employee_id uuid, shift_date date, attendance_status public.attendance_status_enum,
    shift_type text, hub_id text
  )
  WHERE r.employee_id IS NOT NULL
    AND r.shift_date BETWEEN p_date_from AND p_date_to
    AND r.attendance_status IS NOT NULL
  ON CONFLICT (plan_id, employee_id, shift_date) DO UPDATE SET
    attendance_status = EXCLUDED.attendance_status,
    shift_type        = EXCLUDED.shift_type,
    hub_id            = EXCLUDED.hub_id;

  GET DIAGNOSTICS v_entries_saved = ROW_COUNT;

  -- Scope attendance sync strictly to entries within [p_date_from, p_date_to]
  SELECT COALESCE(jsonb_agg(el), '[]'::jsonb) INTO v_scoped_entries
  FROM jsonb_array_elements(p_entries) AS el
  WHERE (el->>'shift_date')::date BETWEEN p_date_from AND p_date_to;

  -- Clear superseded today/future schedule_plan ghost rows, then pre-mark WO & Leave
  PERFORM public.rpc_clear_ghost_attendances(v_scoped_entries);
  PERFORM public.rpc_upsert_schedule_attendances(v_scoped_entries);

  SELECT count(*)::integer INTO v_premarked_count
  FROM public.daily_attendances da
  JOIN public.employee_schedule_plan_entries e
    ON e.employee_id = da.employee_id AND e.shift_date = da.shift_date
  WHERE e.plan_id = v_plan_id
    AND da.marked_source = 'schedule_plan'
    AND da.updated_at >= v_started_at;

  RETURN jsonb_build_object(
    'plan_id',         v_plan_id,
    'entries_saved',   v_entries_saved,
    'premarked_count', v_premarked_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_publish_roster_plan(date, date, jsonb, text) TO authenticated;

-- 7. Self-read RPC for any active employee's upcoming roster (today + next p_days in IST)
CREATE OR REPLACE FUNCTION public.rpc_get_my_upcoming_roster(p_days integer DEFAULT 3)
RETURNS TABLE (
  shift_date        date,
  attendance_status public.attendance_status_enum,
  shift_type        public.shift_type_enum,
  hub_id            uuid,
  plan_updated_at   timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_employee_id uuid;
  v_is_active   boolean;
  v_today_ist   date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_span        integer := GREATEST(1, LEAST(COALESCE(p_days, 3), 15));
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;

  SELECT up.employee_id, up.is_active
  INTO v_employee_id, v_is_active
  FROM public.user_profiles up
  WHERE up.id = auth.uid();

  IF v_employee_id IS NULL OR NOT COALESCE(v_is_active, false) THEN RETURN; END IF;

  RETURN QUERY
  SELECT DISTINCT ON (e.shift_date)
    e.shift_date, e.attendance_status, e.shift_type, e.hub_id, p.updated_at
  FROM public.employee_schedule_plan_entries e
  JOIN public.employee_schedule_plans p ON p.id = e.plan_id
  WHERE e.employee_id = v_employee_id
    AND p.plan_status = 'approved'
    AND e.shift_date BETWEEN v_today_ist AND (v_today_ist + v_span)
  ORDER BY e.shift_date ASC, p.updated_at DESC, p.created_at DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_my_upcoming_roster(integer) TO authenticated;

-- Mandatory PostgreSQL Kick (database-migration-policy §5)
NOTIFY pgrst, 'reload schema';
