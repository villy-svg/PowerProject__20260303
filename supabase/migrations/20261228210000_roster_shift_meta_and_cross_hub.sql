-- =========================================================================
-- POWERPROJECT: Roster Manager — Cross-Hub & 10-Hour Shift Timings (JSONB)
-- Migration: 20261228210000_roster_shift_meta_and_cross_hub.sql
--
-- Iterative evolution on top of 20261228103000_roster_manager_schedule_enhancements.sql
-- (already pushed to Staging & Production).
--
-- Adds a single extensible `shift_meta jsonb` column on
-- `public.employee_schedule_plan_entries` (e.g. {"slot":"D 8-18","start":"08:00","end":"18:00"})
-- and exposes `shift_meta`, `hub_code`, and `home_hub_id` through the roster
-- view and RPCs without modifying `daily_attendances`.
-- =========================================================================

-- 1. Add extensible JSONB metadata column for shift timings & future roster metadata
ALTER TABLE public.employee_schedule_plan_entries
  ADD COLUMN IF NOT EXISTS shift_meta jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 2. Refresh view (append shift_meta at end to preserve PostgreSQL view column order)
CREATE OR REPLACE VIEW public.vw_latest_approved_schedules WITH (security_invoker = true) AS
SELECT DISTINCT ON (e.employee_id, e.shift_date)
  e.id,
  e.employee_id,
  e.shift_date,
  e.attendance_status,
  e.hub_id,
  p.id         AS plan_id,
  p.updated_at AS plan_updated_at,
  e.shift_type,
  e.shift_meta
FROM public.employee_schedule_plan_entries e
JOIN public.employee_schedule_plans p ON e.plan_id = p.id
WHERE p.plan_status = 'approved'
ORDER BY e.employee_id, e.shift_date, p.updated_at DESC, p.created_at DESC;

GRANT SELECT ON public.vw_latest_approved_schedules TO authenticated;

-- 3. Update rpc_publish_roster_plan to persist shift_meta (backward-compatible signature)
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
    plan_id, employee_id, shift_date, attendance_status, shift_type, hub_id, shift_meta
  )
  SELECT DISTINCT ON (r.employee_id, r.shift_date)
    v_plan_id,
    r.employee_id,
    r.shift_date,
    r.attendance_status,
    NULLIF(r.shift_type, '')::public.shift_type_enum,
    NULLIF(r.hub_id, '')::uuid,
    CASE
      WHEN r.shift_meta IS NOT NULL AND jsonb_typeof(r.shift_meta) = 'object' THEN r.shift_meta
      ELSE '{}'::jsonb
    END
  FROM jsonb_to_recordset(p_entries) AS r(
    employee_id uuid, shift_date date, attendance_status public.attendance_status_enum,
    shift_type text, hub_id text, shift_meta jsonb
  )
  WHERE r.employee_id IS NOT NULL
    AND r.shift_date BETWEEN p_date_from AND p_date_to
    AND r.attendance_status IS NOT NULL
  ON CONFLICT (plan_id, employee_id, shift_date) DO UPDATE SET
    attendance_status = EXCLUDED.attendance_status,
    shift_type        = EXCLUDED.shift_type,
    hub_id            = EXCLUDED.hub_id,
    shift_meta        = EXCLUDED.shift_meta;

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

-- 4. Update self-read RPC to include shift_meta, target hub_code, and employee home_hub_id
--    DROP required because RETURNS TABLE columns are extended.
DROP FUNCTION IF EXISTS public.rpc_get_my_upcoming_roster(integer);

CREATE FUNCTION public.rpc_get_my_upcoming_roster(p_days integer DEFAULT 3)
RETURNS TABLE (
  shift_date        date,
  attendance_status public.attendance_status_enum,
  shift_type        public.shift_type_enum,
  hub_id            uuid,
  plan_updated_at   timestamptz,
  shift_meta        jsonb,
  hub_code          text,
  home_hub_id       uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_employee_id uuid;
  v_is_active   boolean;
  v_home_hub_id uuid;
  v_today_ist   date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_span        integer := GREATEST(1, LEAST(COALESCE(p_days, 3), 15));
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;

  SELECT up.employee_id, up.is_active
  INTO v_employee_id, v_is_active
  FROM public.user_profiles up
  WHERE up.id = auth.uid();

  IF v_employee_id IS NULL OR NOT COALESCE(v_is_active, false) THEN RETURN; END IF;

  SELECT emp.hub_id INTO v_home_hub_id
  FROM public.employees emp
  WHERE emp.id = v_employee_id;

  RETURN QUERY
  SELECT DISTINCT ON (e.shift_date)
    e.shift_date,
    e.attendance_status,
    e.shift_type,
    e.hub_id,
    p.updated_at,
    COALESCE(e.shift_meta, '{}'::jsonb),
    h.hub_code::text,
    v_home_hub_id
  FROM public.employee_schedule_plan_entries e
  JOIN public.employee_schedule_plans p ON p.id = e.plan_id
  LEFT JOIN public.hubs h ON h.id = e.hub_id
  WHERE e.employee_id = v_employee_id
    AND p.plan_status = 'approved'
    AND e.shift_date BETWEEN v_today_ist AND (v_today_ist + v_span)
  ORDER BY e.shift_date ASC, p.updated_at DESC, p.created_at DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_my_upcoming_roster(integer) TO authenticated;

-- Mandatory PostgreSQL Kick (database-migration-policy §5)
NOTIFY pgrst, 'reload schema';
