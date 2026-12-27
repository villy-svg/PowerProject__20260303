-- =========================================================================
-- POWERPROJECT: Viewer Self-Service Future Leave (7-60d, Maker-Checker)
--               & Attendance Edit Request Batch Submission / Supersede RPC
--
-- Migration: 20261227110000_viewer_self_leave_and_rbac_fixes.sql
--
-- Skill compliance:
--   rbac-security-system      §3, §8 (RLS parity + feature-level intersection)
--   database-migration-policy §2, §3, §5 (Idempotent, forward-only, PG kick)
-- =========================================================================

-- -------------------------------------------------------------------------
-- 1. Feature-Level Effective Permission Helper (min(vertical, feature))
--    Mirrors src/hooks/useRBAC.js getMinLevel() so DB RLS & RPCs honor
--    explicit feature downgrades (e.g. EMPLOYEES=editor, Attendance=viewer).
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_effective_feature_permission_level(
  p_vertical_id text,
  p_feature_id  text
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid        uuid := auth.uid();
  v_role_id    text;
  v_is_active  boolean;
  v_vert_level text;
  v_feat_level text;
  v_vert_rank  int;
  v_feat_rank  int;
  v_min_rank   int;
BEGIN
  IF v_uid IS NULL THEN
    RETURN 'none';
  END IF;

  SELECT role_id, COALESCE(is_active, false)
  INTO   v_role_id, v_is_active
  FROM   public.user_profiles
  WHERE  id = v_uid
  LIMIT  1;

  IF NOT COALESCE(v_is_active, false) OR v_role_id IS NULL THEN
    RETURN 'none';
  END IF;

  -- Global Master roles bypass vertical_access / feature_access overrides
  IF v_role_id = 'master_admin'       THEN RETURN 'admin';       END IF;
  IF v_role_id = 'master_editor'      THEN RETURN 'editor';      END IF;
  IF v_role_id = 'master_contributor' THEN RETURN 'contributor'; END IF;
  IF v_role_id = 'master_viewer'      THEN RETURN 'viewer';      END IF;

  SELECT LOWER(access_level)
  INTO   v_vert_level
  FROM   public.vertical_access
  WHERE  user_id = v_uid
    AND  UPPER(vertical_id) = UPPER(p_vertical_id)
  LIMIT  1;

  IF v_vert_level IS NULL OR v_vert_level = 'none' THEN
    RETURN 'none';
  END IF;

  SELECT LOWER(access_level)
  INTO   v_feat_level
  FROM   public.feature_access
  WHERE  user_id = v_uid
    AND  UPPER(vertical_id) = UPPER(p_vertical_id)
    AND  feature_id = p_feature_id
  LIMIT  1;

  -- No explicit feature override -> inherits vertical level
  IF v_feat_level IS NULL THEN
    RETURN v_vert_level;
  END IF;

  v_vert_rank := CASE v_vert_level WHEN 'admin' THEN 4 WHEN 'editor' THEN 3 WHEN 'contributor' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END;
  v_feat_rank := CASE v_feat_level WHEN 'admin' THEN 4 WHEN 'editor' THEN 3 WHEN 'contributor' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END;
  v_min_rank  := LEAST(v_vert_rank, v_feat_rank);

  RETURN CASE v_min_rank
    WHEN 4 THEN 'admin'
    WHEN 3 THEN 'editor'
    WHEN 2 THEN 'contributor'
    WHEN 1 THEN 'viewer'
    ELSE 'none'
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.get_effective_feature_permission_level(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_effective_feature_permission_level(text, text) TO authenticated;

-- -------------------------------------------------------------------------
-- 2. attendance_edit_requests RLS:
--    - SELECT: Editor/Admin (effective Attendance Board) see all;
--              Contributor & Viewer see their OWN submissions (requested_by = auth.uid()).
--    - INSERT: Contributor+ (effective Attendance Board) can submit as self;
--              Viewer (effective Attendance Board) can ONLY submit self-only
--              future 'leave' requests in [today_IST + 7, today_IST + 60].
-- -------------------------------------------------------------------------
DROP POLICY IF EXISTS "EditRequests: SELECT own or all for editor+"                ON public.attendance_edit_requests;
DROP POLICY IF EXISTS "EditRequests: INSERT for contributor+"                      ON public.attendance_edit_requests;
DROP POLICY IF EXISTS "EditRequests: INSERT for contributor+ or viewer self-leave" ON public.attendance_edit_requests;

CREATE POLICY "EditRequests: SELECT own or all for editor+"
  ON public.attendance_edit_requests
  FOR SELECT
  USING (
    public.get_effective_feature_permission_level('EMPLOYEES', 'canAccessEmployeeAttendanceBoard') IN ('editor', 'admin')
    OR (
      public.get_effective_feature_permission_level('EMPLOYEES', 'canAccessEmployeeAttendanceBoard') IN ('contributor', 'viewer')
      AND requested_by = auth.uid()
    )
  );

CREATE POLICY "EditRequests: INSERT for contributor+ or viewer self-leave"
  ON public.attendance_edit_requests
  FOR INSERT
  WITH CHECK (
    requested_by = auth.uid()
    AND request_status = 'pending'
    AND (
      public.get_effective_feature_permission_level('EMPLOYEES', 'canAccessEmployeeAttendanceBoard') IN ('contributor', 'editor', 'admin')
      OR (
        public.get_effective_feature_permission_level('EMPLOYEES', 'canAccessEmployeeAttendanceBoard') = 'viewer'
        AND employee_id = (SELECT employee_id FROM public.user_profiles WHERE id = auth.uid())
        AND suggested_status = 'leave'
        AND shift_date >= ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + 7)
        AND shift_date <= ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + 60)
      )
    )
  );

-- -------------------------------------------------------------------------
-- 3. Atomic Batch Submit + Optional Supersede RPC (1 network call for N dates)
--    - Eliminates N-loop client HTTP flooding on multi-day leave/edit submits.
--    - Supports confirmed resubmission over existing pending requests by
--      atomically marking prior pending rows as 'rejected' (superseded).
--    - Strictly enforces Maker-Checker (only inserts 'pending' rows; never
--      writes daily_attendances).
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_attendance_edit_requests_batch(
  p_employee_id          uuid,
  p_dates                date[],
  p_suggested_status     public.attendance_status_enum,
  p_suggested_shift_type public.shift_type_enum DEFAULT NULL,
  p_maker_note           text DEFAULT NULL,
  p_supersede_existing   boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id      uuid := auth.uid();
  v_caller_emp_id  uuid;
  v_eff_level      text;
  v_today_ist      date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_min_viewer_dt  date := v_today_ist + 7;
  v_max_viewer_dt  date := v_today_ist + 60;
  v_clean_dates    date[];
  v_note           text := NULLIF(TRIM(COALESCE(p_maker_note, '')), '');
  v_inserted_ids   uuid[];
  v_superseded_cnt int := 0;
  v_d              date;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required.';
  END IF;

  IF p_employee_id IS NULL THEN
    RAISE EXCEPTION 'Employee ID is required.';
  END IF;

  -- Deduplicate & sort incoming dates
  SELECT ARRAY(
    SELECT DISTINCT d
    FROM   unnest(COALESCE(p_dates, ARRAY[]::date[])) AS d
    WHERE  d IS NOT NULL
    ORDER  BY d
  ) INTO v_clean_dates;

  IF array_length(v_clean_dates, 1) IS NULL OR array_length(v_clean_dates, 1) = 0 THEN
    RAISE EXCEPTION 'At least one date is required.';
  END IF;

  -- Hard batch cap to prevent payload flooding
  IF array_length(v_clean_dates, 1) > 60 THEN
    RAISE EXCEPTION 'Cannot submit more than 60 dates in a single request.';
  END IF;

  v_eff_level := public.get_effective_feature_permission_level('EMPLOYEES', 'canAccessEmployeeAttendanceBoard');

  IF v_eff_level = 'viewer' THEN
    SELECT employee_id INTO v_caller_emp_id
    FROM   public.user_profiles
    WHERE  id = v_caller_id
    LIMIT  1;

    IF v_caller_emp_id IS NULL OR v_caller_emp_id <> p_employee_id THEN
      RAISE EXCEPTION 'Unauthorized: Viewers can only apply for leave for themselves.';
    END IF;

    IF p_suggested_status <> 'leave' THEN
      RAISE EXCEPTION 'Unauthorized: Viewers can only submit Leave requests.';
    END IF;

    IF v_note IS NULL THEN
      RAISE EXCEPTION 'A reason for leave is required.';
    END IF;

    FOREACH v_d IN ARRAY v_clean_dates LOOP
      IF v_d < v_min_viewer_dt THEN
        RAISE EXCEPTION 'Leave must be applied at least 7 days in advance (earliest: %).', v_min_viewer_dt;
      END IF;
      IF v_d > v_max_viewer_dt THEN
        RAISE EXCEPTION 'Leave can only be applied up to 60 days in advance (latest: %).', v_max_viewer_dt;
      END IF;
    END LOOP;
  ELSIF v_eff_level NOT IN ('contributor', 'editor', 'admin') THEN
    RAISE EXCEPTION 'Unauthorized: Attendance Board access required to submit requests.';
  END IF;

  IF p_suggested_status = 'leave' AND v_note IS NULL THEN
    RAISE EXCEPTION 'A reason for leave is required.';
  END IF;

  IF p_suggested_status = 'present' AND p_suggested_shift_type IS NULL THEN
    RAISE EXCEPTION 'Shift type (day or night) is required for Present.';
  END IF;

  -- Supersede existing pending requests for the same employee + dates when confirmed
  IF COALESCE(p_supersede_existing, false) THEN
    UPDATE public.attendance_edit_requests
    SET    request_status = 'rejected',
           review_note    = 'Superseded by resubmission',
           updated_at     = NOW()
    WHERE  employee_id    = p_employee_id
      AND  shift_date     = ANY(v_clean_dates)
      AND  request_status = 'pending';

    GET DIAGNOSTICS v_superseded_cnt = ROW_COUNT;
  END IF;

  -- Atomic set-based insert (joining_date / exit_date trigger still runs on each row)
  WITH inserted AS (
    INSERT INTO public.attendance_edit_requests (
      employee_id,
      shift_date,
      suggested_status,
      suggested_shift_type,
      suggested_first_login_time,
      suggested_logout_time,
      daily_attendance_id,
      requested_by,
      request_status,
      maker_note
    )
    SELECT
      p_employee_id,
      d.shift_date,
      p_suggested_status,
      CASE WHEN p_suggested_status = 'present' THEN p_suggested_shift_type ELSE NULL END,
      CASE
        WHEN p_suggested_status = 'present' AND p_suggested_shift_type = 'night'
          THEN (d.shift_date::text || ' 20:00:00+05:30')::timestamptz
        WHEN p_suggested_status = 'present'
          THEN (d.shift_date::text || ' 09:00:00+05:30')::timestamptz
        ELSE NULL
      END,
      CASE
        WHEN p_suggested_status = 'present' AND p_suggested_shift_type = 'night'
          THEN ((d.shift_date + 1)::text || ' 07:00:00+05:30')::timestamptz
        WHEN p_suggested_status = 'present'
          THEN (d.shift_date::text || ' 20:00:00+05:30')::timestamptz
        ELSE NULL
      END,
      da.id,
      v_caller_id,
      'pending',
      CASE WHEN p_suggested_status = 'leave' THEN v_note ELSE NULL END
    FROM unnest(v_clean_dates) AS d(shift_date)
    LEFT JOIN public.daily_attendances da
      ON da.employee_id = p_employee_id
     AND da.shift_date  = d.shift_date
    RETURNING id
  )
  SELECT COALESCE(array_agg(id), ARRAY[]::uuid[]) INTO v_inserted_ids FROM inserted;

  RETURN jsonb_build_object(
    'inserted_count',   COALESCE(array_length(v_inserted_ids, 1), 0),
    'superseded_count', v_superseded_cnt,
    'inserted_ids',     to_jsonb(v_inserted_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_attendance_edit_requests_batch(uuid, date[], public.attendance_status_enum, public.shift_type_enum, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_attendance_edit_requests_batch(uuid, date[], public.attendance_status_enum, public.shift_type_enum, text, boolean) TO authenticated;

-- -------------------------------------------------------------------------
-- 4. Evolution Log + PostgreSQL Kick
-- -------------------------------------------------------------------------
INSERT INTO public.database_evolution_log (migration_name, summary, affected_tables)
VALUES (
  '20261227110000_viewer_self_leave_and_rbac_fixes',
  'Added get_effective_feature_permission_level() helper matching useRBAC min(vertical, feature); '
  || 'updated attendance_edit_requests SELECT/INSERT RLS so Attendance Board Viewers can view own '
  || 'submissions and submit self-only future leave requests (7 to 60 days ahead, Maker-Checker); '
  || 'added atomic submit_attendance_edit_requests_batch() RPC supporting single-call multi-day '
  || 'submissions and confirmed superseding of duplicate pending requests.',
  ARRAY['attendance_edit_requests']
)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
