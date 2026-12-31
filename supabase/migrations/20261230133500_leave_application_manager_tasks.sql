-- =========================================================================
-- POWERPROJECT: Leave Application Manager Tasks (Maker-Checker)
-- Migration: 20261230133500_leave_application_manager_tasks.sql
--
-- Purpose:
--   Extends the Attendance Closure Maker-Checker framework
--   (CHARGING_HUBS / ["Escalations"]) with a dedicated LEAVE_APPLICATION
--   task type so any pending Leave request (Leave Management or Attendance
--   Board, including Viewer self-leave) automatically creates an actionable
--   "Mark Attendance" task for the employee's reporting manager.
--
-- Key Safeguards & Future-Case Guarantees:
--   1. Dedicated open-only unique index (idx_tasks_leave_application_open_unique)
--      so re-applying after a prior rejection never collides with closed history.
--   2. Trigger recursion guard (app.suppress_leave_task_trigger) so marking an
--      attendance closure task as 'leave' never loops back into task creation.
--   3. Batch push-storm suppression in submit_attendance_edit_requests_batch
--      (1 consolidated summary push per manager for multi-day leave).
--   4. Dual-channel sync:
--      - Approving via rpc_approve_attendance_task writes daily_attendances,
--        deducts/refunds employee_leave_ledgers (-1 LEAVE_TAKEN / +1 LEAVE_REFUND),
--        and closes both source_edit_request_id & edit_request_id.
--      - Approving via Attendance Board (approve_attendance_edit_request) auto-closes
--        the LEAVE_APPLICATION task via trg_daily_attendances_auto_close_closure_tasks
--        with zero double-deduction.
--      - Rejecting/cancelling directly on Attendance Board auto-closes the open
--        LEAVE_APPLICATION task via trg_attendance_edit_requests_sync_leave_task_on_reject.
--   5. Resubmissions (p_supersede_existing = true) update the open LEAVE_APPLICATION
--      task in place; retroactive leaves on a date with an existing open
--      UNMARKED_ATTENDANCE / CONSECUTIVE_WEEKOFF_ESCALATION task enrich it in place.
--   6. Unmarked Attendance generator skips dates with an open LEAVE_APPLICATION
--      task while excluding LEAVE_APPLICATION from the 3-task open cap.
--
-- Skill compliance:
--   database-migration-policy §2 (Idempotent), §3 (Timestamped), §5 (NOTIFY pgrst)
--   database-table-naming-convention (trg_[table]_[action] / func_[table]_[action])
--   rbac-security-system §3 (Least-privilege SECURITY DEFINER + RLS parity)
--   production-safeguards (Fault-isolated triggers, push-storm guard, preserve latest RPCs)
-- =========================================================================

-- -------------------------------------------------------------------------
-- SECTION 1: Partial Unique Index for Open LEAVE_APPLICATION Tasks
-- Keeps idx_tasks_attendance_closure_unique untouched on production data,
-- while guaranteeing at most 1 open LEAVE_APPLICATION per (employee, date)
-- and allowing fresh re-application after a previously closed/rejected leave.
-- -------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_leave_application_open_unique
  ON public.tasks ((metadata->>'employee_id'), (metadata->>'shift_date'))
  WHERE (
    (metadata->>'type') = 'LEAVE_APPLICATION'
    AND stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
  );


-- -------------------------------------------------------------------------
-- SECTION 2: Update Tamper-Protection Trigger on public.tasks
-- Preserves NULL-safe handling from 20261126180600 and adds LEAVE_APPLICATION.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.func_tasks_protect_attendance_closure()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(OLD.metadata->>'type', '') NOT IN ('UNMARKED_ATTENDANCE', 'CONSECUTIVE_WEEKOFF_ESCALATION', 'LEAVE_APPLICATION')
     AND (
       TG_OP = 'DELETE'
       OR COALESCE(NEW.metadata->>'type', '') NOT IN ('UNMARKED_ATTENDANCE', 'CONSECUTIVE_WEEKOFF_ESCALATION', 'LEAVE_APPLICATION')
     ) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  IF current_user = 'service_role'
     OR auth.uid() IS NULL
     OR current_setting('app.bypass_task_column_guard', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF NOT public.is_master_admin() THEN
      RAISE EXCEPTION 'Attendance closure escalations cannot be deleted. Resolve them via the Attendance Closure review flow.';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.stage_id    IS DISTINCT FROM OLD.stage_id
     OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
     OR NEW.metadata    IS DISTINCT FROM OLD.metadata
     OR NEW.vertical_id IS DISTINCT FROM OLD.vertical_id
     OR NEW.task_board  IS DISTINCT FROM OLD.task_board THEN
    RAISE EXCEPTION 'Attendance closure tasks must be updated via the Mark Attendance / Review Attendance flow (direct stage or assignment edits are blocked).';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tasks_protect_attendance_closure ON public.tasks;
CREATE TRIGGER trg_tasks_protect_attendance_closure
  BEFORE UPDATE OR DELETE ON public.tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.func_tasks_protect_attendance_closure();


-- -------------------------------------------------------------------------
-- SECTION 3: Update SELECT-Only RLS Level 2b on public.tasks
-- Allows subject employee read-only awareness in Home -> Track Requests
-- and EMPLOYEES Editor/Admin oversight for LEAVE_APPLICATION tasks.
-- -------------------------------------------------------------------------
DROP POLICY IF EXISTS "Permit SELECT based on hybrid junction" ON public.tasks;
CREATE POLICY "Permit SELECT based on hybrid junction" ON public.tasks
FOR SELECT USING (
    -- Level 1: Admin/Editor override for the task's vertical
    public.get_user_permission_level(vertical_id) IN ('editor', 'admin')

    -- Level 2: Personal Ownership (direct employee_id match or multi-assignee junction)
    OR EXISTS (
        SELECT 1 FROM public.user_profiles up
        WHERE up.id = auth.uid()
          AND up.is_active = true
          AND up.employee_id = tasks.assigned_to
    )
    OR EXISTS (
        SELECT 1 FROM public.task_context_links tcl
        JOIN public.user_profiles up ON up.employee_id = tcl.entity_id
        WHERE tcl.source_id = tasks.id
          AND tcl.entity_type = 'assignee'
          AND tcl.is_active = true
          AND up.is_active = true
          AND up.id = auth.uid()
    )

    -- Level 2b: Subject Employee Read-Only Awareness + EMPLOYEES Editor/Admin Oversight
    OR (
        (tasks.metadata->>'type') IN ('UNMARKED_ATTENDANCE', 'CONSECUTIVE_WEEKOFF_ESCALATION', 'LEAVE_APPLICATION')
        AND (
            EXISTS (
                SELECT 1 FROM public.user_profiles up
                WHERE up.id = auth.uid()
                  AND up.is_active = true
                  AND up.employee_id::text = (tasks.metadata->>'employee_id')
            )
            OR public.get_user_permission_level('EMPLOYEES') IN ('editor', 'admin')
        )
    )

    -- Level 3: The Multi-Hub Junction
    OR public.check_task_junction(id)
);


-- -------------------------------------------------------------------------
-- SECTION 4: Auto-Create / Update LEAVE_APPLICATION Task on Leave Request Insert
-- Fires AFTER INSERT on attendance_edit_requests when suggested_status = 'leave'
-- and request_status = 'pending'. Guarded against recursion & fault-isolated.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.func_attendance_edit_requests_create_leave_task()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_emp                 public.employees%ROWTYPE;
  v_hub_name            text;
  v_manager_emp_id      uuid;
  v_is_orphan_employee  boolean := false;
  v_actor_user_id       uuid;
  v_leave_reason        text;
  v_leave_type          text;
  v_description         text;
  v_existing_task       record;
  v_task_id             uuid;
  v_metadata            jsonb;
  v_prev_bypass_guard   text;
  v_prev_suppress_close text;
  v_old_source_req_id   uuid;
  v_old_edit_req_id     uuid;
BEGIN
  IF NEW.suggested_status IS DISTINCT FROM 'leave'::public.attendance_status_enum
     OR COALESCE(NEW.request_status, '') <> 'pending' THEN
    RETURN NEW;
  END IF;

  -- Skip when inserted internally by rpc_submit_attendance_task_choice
  IF current_setting('app.suppress_leave_task_trigger', true) = 'on' THEN
    RETURN NEW;
  END IF;

  v_prev_bypass_guard   := current_setting('app.bypass_task_column_guard', true);
  v_prev_suppress_close := current_setting('app.suppress_leave_task_close', true);

  BEGIN
    SELECT * INTO v_emp
    FROM public.employees
    WHERE id = NEW.employee_id;

    IF NOT FOUND THEN
      RETURN NEW;
    END IF;

    IF v_emp.hub_id IS NOT NULL THEN
      SELECT h.name INTO v_hub_name FROM public.hubs h WHERE h.id = v_emp.hub_id;
    END IF;

    -- Resolve active reporting manager (can_be_manager + active login profile + not self)
    IF v_emp.manager_id IS NOT NULL AND v_emp.manager_id <> v_emp.id THEN
      SELECT m.id INTO v_manager_emp_id
      FROM public.employees m
      JOIN public.employee_status_definitions esd_m ON esd_m.code = m.status
      WHERE m.id = v_emp.manager_id
        AND esd_m.can_be_manager = true
        AND EXISTS (
          SELECT 1
          FROM public.user_profiles up_m
          WHERE up_m.employee_id = m.id
            AND up_m.is_active = true
        );
    END IF;

    IF v_manager_emp_id IS NULL THEN
      v_is_orphan_employee := true;
      v_manager_emp_id := public.fn_get_fallback_master_admin_employee(NULL);
    END IF;

    v_actor_user_id := COALESCE(NEW.requested_by, auth.uid());
    IF v_actor_user_id IS NULL THEN
      SELECT up.id INTO v_actor_user_id
      FROM public.user_profiles up
      WHERE up.role_id = 'master_admin' AND up.is_active = true
      ORDER BY up.created_at ASC NULLS LAST
      LIMIT 1;
    END IF;

    v_leave_reason := NULLIF(trim(COALESCE(NEW.maker_note, '')), '');
    v_leave_type   := NULLIF(UPPER(trim(COALESCE(NEW.suggested_leave_type, ''))), '');

    v_description :=
      CASE
        WHEN v_is_orphan_employee THEN
          '⚠️ ORPHAN EMPLOYEE: This employee has no active reporting manager (with app access) assigned in the system.' || E'\n\n'
        ELSE ''
      END
      || v_emp.full_name
      || COALESCE(' (' || NULLIF(trim(v_emp.emp_code), '') || ')', '')
      || ' applied for Leave'
      || COALESCE(' (' || v_leave_type || ')', '')
      || ' for ' || to_char(NEW.shift_date, 'DD Mon YYYY') || '.'
      || CASE WHEN v_leave_reason IS NOT NULL THEN E'\n\nReason: ' || v_leave_reason ELSE '' END
      || E'\n\nPlease review and mark the appropriate attendance status for approval.';

    -- Check if an OPEN attendance closure task already exists for (employee_id, shift_date)
    SELECT id, stage_id, metadata, description
    INTO v_existing_task
    FROM public.tasks
    WHERE (metadata->>'type') IN ('LEAVE_APPLICATION', 'UNMARKED_ATTENDANCE', 'CONSECUTIVE_WEEKOFF_ESCALATION')
      AND (metadata->>'employee_id') = NEW.employee_id::text
      AND (metadata->>'shift_date') = NEW.shift_date::text
      AND stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
    ORDER BY
      CASE WHEN (metadata->>'type') = 'LEAVE_APPLICATION' THEN 0 ELSE 1 END,
      created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      PERFORM set_config('app.bypass_task_column_guard', 'on', true);

      IF (v_existing_task.metadata->>'type') = 'LEAVE_APPLICATION' THEN
        -- Safely parse and supersede any prior pending edit requests linked to this open task
        -- (handles direct inserts from Leave Management as well as batch resubmissions).
        BEGIN
          v_old_source_req_id := NULLIF(v_existing_task.metadata->>'source_edit_request_id', '')::uuid;
        EXCEPTION WHEN OTHERS THEN
          v_old_source_req_id := NULL;
        END;

        BEGIN
          v_old_edit_req_id := NULLIF(v_existing_task.metadata->>'edit_request_id', '')::uuid;
        EXCEPTION WHEN OTHERS THEN
          v_old_edit_req_id := NULL;
        END;

        PERFORM set_config('app.suppress_leave_task_close', 'on', true);
        IF v_old_source_req_id IS NOT NULL AND v_old_source_req_id <> NEW.id THEN
          UPDATE public.attendance_edit_requests
          SET request_status = 'rejected',
              review_note    = 'Superseded by resubmission',
              updated_at     = now()
          WHERE id = v_old_source_req_id AND request_status = 'pending';
        END IF;

        IF v_old_edit_req_id IS NOT NULL AND v_old_edit_req_id <> NEW.id THEN
          UPDATE public.attendance_edit_requests
          SET request_status = 'rejected',
              review_note    = 'Superseded by resubmission',
              updated_at     = now()
          WHERE id = v_old_edit_req_id AND request_status = 'pending';
        END IF;
        PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);

        -- Resubmission / supersede: refresh existing open LEAVE_APPLICATION task in place
        -- and clear any stale Maker/Checker fields from a superseded prior round.
        UPDATE public.tasks
        SET
          stage_id        = 'BACKLOG',
          assigned_to     = COALESCE(v_manager_emp_id, assigned_to),
          description     = v_description,
          metadata        = COALESCE(v_existing_task.metadata, '{}'::jsonb) || jsonb_build_object(
            'source_edit_request_id', NEW.id,
            'leave_reason',           v_leave_reason,
            'leave_type',             v_leave_type,
            'suggested_status',       'leave',
            'suggested_shift_type',   NULL,
            'is_orphan_employee',     v_is_orphan_employee,
            'is_orphan_manager',      false,
            'maker_employee_id',      v_manager_emp_id,
            'maker_user_id',          NULL,
            'maker_name',             NULL,
            'maker_note',             NULL,
            'submitted_at',           NULL,
            'edit_request_id',        NULL,
            'checker_employee_id',    NULL,
            'checker_user_id',        NULL,
            'checker_name',           NULL,
            'reviewed_at',            NULL,
            'review_note',            NULL
          ),
          last_updated_by = COALESCE(v_actor_user_id, last_updated_by),
          updated_at      = now()
        WHERE id = v_existing_task.id;

        IF v_manager_emp_id IS NOT NULL THEN
          UPDATE public.task_context_links
          SET is_active = false
          WHERE source_type = 'task'
            AND source_id = v_existing_task.id
            AND entity_type = 'assignee';

          INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
          VALUES (v_existing_task.id, 'task', 'assignee', v_manager_emp_id, true)
          ON CONFLICT (source_type, source_id, entity_type, entity_id)
          DO UPDATE SET is_active = true;
        END IF;
      ELSE
        -- Retroactive leave applied on a date that already has an open UNMARKED_ATTENDANCE
        -- or CONSECUTIVE_WEEKOFF_ESCALATION task: enrich metadata in place without duplicate.
        UPDATE public.tasks
        SET
          metadata = COALESCE(v_existing_task.metadata, '{}'::jsonb) || jsonb_build_object(
            'source_edit_request_id', NEW.id,
            'leave_reason',           v_leave_reason,
            'leave_type',             v_leave_type,
            'suggested_status',       CASE
                                        WHEN v_existing_task.stage_id = 'BACKLOG'
                                             AND NULLIF(v_existing_task.metadata->>'suggested_status', '') IS NULL
                                          THEN 'leave'
                                        ELSE v_existing_task.metadata->>'suggested_status'
                                      END
          ),
          last_updated_by = COALESCE(v_actor_user_id, last_updated_by),
          updated_at      = now()
        WHERE id = v_existing_task.id;
      END IF;

      PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
      RETURN NEW;
    END IF;

    -- Insert new LEAVE_APPLICATION task on CHARGING_HUBS / ["Escalations"]
    v_task_id := gen_random_uuid();
    v_metadata := jsonb_build_object(
      'type',                   'LEAVE_APPLICATION',
      'employee_id',            v_emp.id,
      'employee_name',          v_emp.full_name,
      'emp_code',               COALESCE(v_emp.emp_code, ''),
      'hub_name',               COALESCE(v_hub_name, 'Unassigned Hub'),
      'shift_date',             NEW.shift_date::text,
      'source_edit_request_id', NEW.id,
      'leave_reason',           v_leave_reason,
      'leave_type',             v_leave_type,
      'is_orphan_employee',     v_is_orphan_employee,
      'is_orphan_manager',      false,
      'maker_employee_id',      v_manager_emp_id,
      'maker_user_id',          NULL,
      'maker_name',             NULL,
      'suggested_status',       'leave',
      'suggested_shift_type',   NULL,
      'maker_note',             NULL,
      'submitted_at',           NULL,
      'edit_request_id',        NULL,
      'checker_employee_id',    NULL,
      'checker_user_id',        NULL,
      'checker_name',           NULL,
      'reviewed_at',            NULL,
      'review_note',            NULL
    );

    BEGIN
      INSERT INTO public.tasks (
        id, text, vertical_id, stage_id, priority, description,
        hub_id, function, assigned_to, task_board, metadata,
        user_id, created_by, last_updated_by, created_at, updated_at
      )
      VALUES (
        v_task_id,
        'Leave Request: ' || v_emp.full_name || ' (' || to_char(NEW.shift_date, 'DD Mon') || ')',
        'CHARGING_HUBS',
        'BACKLOG',
        'High',
        v_description,
        v_emp.hub_id,
        'EMP',
        v_manager_emp_id,
        '["Escalations"]'::jsonb,
        v_metadata,
        v_actor_user_id,
        v_actor_user_id,
        v_actor_user_id,
        now(),
        now()
      );
    EXCEPTION
      WHEN unique_violation THEN
        RETURN NEW;
    END;

    IF v_manager_emp_id IS NOT NULL THEN
      INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
      VALUES (v_task_id, 'task', 'assignee', v_manager_emp_id, true)
      ON CONFLICT (source_type, source_id, entity_type, entity_id) DO NOTHING;
    END IF;

    IF v_emp.hub_id IS NOT NULL THEN
      INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
      VALUES (v_task_id, 'task', 'hub', v_emp.hub_id, true)
      ON CONFLICT (source_type, source_id, entity_type, entity_id) DO NOTHING;
    END IF;

    INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
    VALUES (v_task_id, 'task', 'employee', v_emp.id, true)
    ON CONFLICT (source_type, source_id, entity_type, entity_id) DO NOTHING;

  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
    PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
    RAISE WARNING '[func_attendance_edit_requests_create_leave_task] Non-fatal error for edit_request %, employee %, date %: %',
      NEW.id, NEW.employee_id, NEW.shift_date, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_attendance_edit_requests_create_leave_task ON public.attendance_edit_requests;
CREATE TRIGGER trg_attendance_edit_requests_create_leave_task
  AFTER INSERT ON public.attendance_edit_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.func_attendance_edit_requests_create_leave_task();


-- -------------------------------------------------------------------------
-- SECTION 5: Auto-Close Open LEAVE_APPLICATION Task on Direct Rejection
-- When an Editor rejects a leave request directly in the Attendance Board
-- Approval Drawer (or future self-cancel), close the linked open task so
-- managers never act on an already-rejected/cancelled leave.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.func_attendance_edit_requests_sync_leave_task_on_reject()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_prev_suppress_push text;
  v_prev_bypass_guard  text;
BEGIN
  IF OLD.request_status IS DISTINCT FROM 'pending'
     OR NEW.request_status IS DISTINCT FROM 'rejected' THEN
    RETURN NEW;
  END IF;

  -- Skip internal superseding / Maker-Checker task transitions
  IF current_setting('app.suppress_leave_task_close', true) = 'on'
     OR COALESCE(NEW.review_note, '') IN ('Superseded by resubmission', 'Superseded by manager attendance task') THEN
    RETURN NEW;
  END IF;

  v_prev_suppress_push := current_setting('app.suppress_task_push', true);
  v_prev_bypass_guard  := current_setting('app.bypass_task_column_guard', true);

  BEGIN
    PERFORM set_config('app.suppress_task_push', 'on', true);
    PERFORM set_config('app.bypass_task_column_guard', 'on', true);

    UPDATE public.tasks
    SET
      stage_id = 'COMPLETED',
      metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
        'auto_resolved',        true,
        'auto_resolved_at',     now(),
        'auto_resolved_source', 'attendance_board_rejection',
        'review_note',          COALESCE(
          NULLIF(trim(COALESCE(NEW.review_note, '')), ''),
          'Auto-closed: leave request rejected on Attendance Board.'
        )
      ),
      last_updated_by = COALESCE(NEW.reviewed_by, auth.uid(), last_updated_by),
      updated_at      = now()
    WHERE (metadata->>'type') = 'LEAVE_APPLICATION'
      AND (
        (metadata->>'source_edit_request_id') = NEW.id::text
        OR (metadata->>'edit_request_id') = NEW.id::text
      )
      AND stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED');

    PERFORM set_config('app.suppress_task_push', COALESCE(NULLIF(v_prev_suppress_push, ''), 'off'), true);
    PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.suppress_task_push', COALESCE(NULLIF(v_prev_suppress_push, ''), 'off'), true);
    PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
    RAISE WARNING '[func_attendance_edit_requests_sync_leave_task_on_reject] Non-fatal error for edit_request %: %',
      NEW.id, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_attendance_edit_requests_sync_leave_task_on_reject ON public.attendance_edit_requests;
CREATE TRIGGER trg_attendance_edit_requests_sync_leave_task_on_reject
  AFTER UPDATE OF request_status ON public.attendance_edit_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.func_attendance_edit_requests_sync_leave_task_on_reject();


-- -------------------------------------------------------------------------
-- SECTION 6: Update submit_attendance_edit_requests_batch
-- Preserves 20261227110000 logic verbatim, plus:
--   - Sets app.suppress_leave_task_close during supersede so existing open
--     LEAVE_APPLICATION tasks are refreshed in place (not auto-closed).
--   - Suppresses per-row task pushes on multi-day leave (>1 day) and sends
--     1 consolidated push summary to the reporting manager.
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
  v_caller_id          uuid := auth.uid();
  v_caller_emp_id      uuid;
  v_eff_level          text;
  v_today_ist          date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_min_viewer_dt      date := v_today_ist + 7;
  v_max_viewer_dt      date := v_today_ist + 60;
  v_clean_dates        date[];
  v_note               text := NULLIF(TRIM(COALESCE(p_maker_note, '')), '');
  v_inserted_ids       uuid[];
  v_superseded_cnt     int := 0;
  v_d                  date;
  v_is_multi_leave     boolean := false;
  v_prev_suppress_push text;
  v_prev_suppress_close text;
  v_emp_name           text;
  v_emp_manager_id     uuid;
  v_mgr_emp_id         uuid;
  v_mgr_user_id        uuid;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required.';
  END IF;

  IF p_employee_id IS NULL THEN
    RAISE EXCEPTION 'Employee ID is required.';
  END IF;

  SELECT ARRAY(
    SELECT DISTINCT d
    FROM   unnest(COALESCE(p_dates, ARRAY[]::date[])) AS d
    WHERE  d IS NOT NULL
    ORDER  BY d
  ) INTO v_clean_dates;

  IF array_length(v_clean_dates, 1) IS NULL OR array_length(v_clean_dates, 1) = 0 THEN
    RAISE EXCEPTION 'At least one date is required.';
  END IF;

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

  v_is_multi_leave      := (p_suggested_status = 'leave' AND array_length(v_clean_dates, 1) > 1);
  v_prev_suppress_push  := current_setting('app.suppress_task_push', true);
  v_prev_suppress_close := current_setting('app.suppress_leave_task_close', true);

  BEGIN
    IF COALESCE(p_supersede_existing, false) THEN
      PERFORM set_config('app.suppress_leave_task_close', 'on', true);
      UPDATE public.attendance_edit_requests
      SET    request_status = 'rejected',
             review_note    = 'Superseded by resubmission',
             updated_at     = NOW()
      WHERE  employee_id    = p_employee_id
        AND  shift_date     = ANY(v_clean_dates)
        AND  request_status = 'pending';

      GET DIAGNOSTICS v_superseded_cnt = ROW_COUNT;
      PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
    END IF;

    IF v_is_multi_leave THEN
      PERFORM set_config('app.suppress_task_push', 'on', true);
    END IF;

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

    IF v_is_multi_leave THEN
      PERFORM set_config('app.suppress_task_push', COALESCE(NULLIF(v_prev_suppress_push, ''), 'off'), true);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.suppress_task_push', COALESCE(NULLIF(v_prev_suppress_push, ''), 'off'), true);
    PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
    RAISE;
  END;

  -- Consolidated single summary push for multi-day leave (fault-isolated)
  IF v_is_multi_leave AND COALESCE(array_length(v_inserted_ids, 1), 0) > 0 THEN
    BEGIN
      SELECT e.full_name, e.manager_id
      INTO v_emp_name, v_emp_manager_id
      FROM public.employees e
      WHERE e.id = p_employee_id;

      IF v_emp_manager_id IS NOT NULL AND v_emp_manager_id <> p_employee_id THEN
        SELECT m.id INTO v_mgr_emp_id
        FROM public.employees m
        JOIN public.employee_status_definitions esd_m ON esd_m.code = m.status
        WHERE m.id = v_emp_manager_id
          AND esd_m.can_be_manager = true
          AND EXISTS (
            SELECT 1 FROM public.user_profiles up_m
            WHERE up_m.employee_id = m.id AND up_m.is_active = true
          );
      END IF;

      IF v_mgr_emp_id IS NULL THEN
        v_mgr_emp_id := public.fn_get_fallback_master_admin_employee(NULL);
      END IF;

      IF v_mgr_emp_id IS NOT NULL THEN
        SELECT up.id INTO v_mgr_user_id
        FROM public.user_profiles up
        WHERE up.employee_id = v_mgr_emp_id
          AND up.is_active = true
        ORDER BY up.created_at ASC NULLS LAST
        LIMIT 1;

        IF v_mgr_user_id IS NOT NULL AND v_mgr_user_id <> v_caller_id THEN
          PERFORM public.trigger_push_notification(
            jsonb_build_object(
              'user_id',     v_mgr_user_id,
              'title',       'Leave Requests for Review',
              'body',        COALESCE(v_emp_name, 'An employee') || ' applied for '
                             || array_length(v_clean_dates, 1) || ' days of leave ('
                             || to_char(v_clean_dates[1], 'DD Mon') || ' – '
                             || to_char(v_clean_dates[array_length(v_clean_dates, 1)], 'DD Mon') || ').',
              'type',        'task_assigned',
              'entity_type', 'task'
            )
          );
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[submit_attendance_edit_requests_batch] Non-fatal summary push error: %', SQLERRM;
    END;
  END IF;

  RETURN jsonb_build_object(
    'inserted_count',   COALESCE(array_length(v_inserted_ids, 1), 0),
    'superseded_count', v_superseded_cnt,
    'inserted_ids',     to_jsonb(v_inserted_ids)
  );
END;
$$;


-- -------------------------------------------------------------------------
-- SECTION 7: Update rpc_submit_attendance_task_choice
-- Preserves 20261127213500 verbatim, plus:
--   - Accepts LEAVE_APPLICATION task type.
--   - Sets app.suppress_leave_task_trigger = 'on' to prevent recursion.
--   - Supersedes any pending source_edit_request_id so Approval Drawer stays clean.
--   - Carries suggested_leave_type from task metadata when p_status = 'leave'.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_submit_attendance_task_choice(
  p_task_id    uuid,
  p_status     text,
  p_note       text DEFAULT NULL,
  p_shift_type text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_caller                     uuid := auth.uid();
  v_caller_profile             record;
  v_task                       public.tasks%ROWTYPE;
  v_task_type                  text;
  v_subject_emp_id             uuid;
  v_shift_date                 date;
  v_maker_emp_id               uuid;
  v_maker_name                 text;
  v_checker_rec                record;
  v_edit_request_id            uuid;
  v_source_edit_request_id     uuid;
  v_clean_note                 text := NULLIF(trim(COALESCE(p_note, '')), '');
  v_clean_shift_type           text := NULLIF(LOWER(TRIM(COALESCE(p_shift_type, ''))), '');
  v_leave_type                 text;
  v_new_description            text;
  v_orphan_mgr_prefix          text;
  v_new_metadata               jsonb;
  v_existing_da                record;
  v_prev_bypass_guard          text;
  v_prev_suppress_trigger      text;
  v_prev_suppress_close        text;
  v_emp_vertical_level         text;
  v_attendance_feature_level   text;
  v_effective_attendance_level text;
  v_vertical_rank              integer;
  v_feature_rank               integer;
  v_is_direct_assignee         boolean := false;
  v_is_upward_manager          boolean := false;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: unauthenticated caller.';
  END IF;

  IF COALESCE(p_status, '') NOT IN ('present', 'week-off', 'leave', 'absent', 'no-show', 'no-call-no-show') THEN
    RAISE EXCEPTION 'Invalid attendance status "%".', COALESCE(p_status, 'NULL');
  END IF;

  IF p_status = 'present' THEN
    IF COALESCE(v_clean_shift_type, '') NOT IN ('day', 'night') THEN
      RAISE EXCEPTION 'Shift type ("day" or "night") is required when marking Present.';
    END IF;
  ELSE
    v_clean_shift_type := NULL;
  END IF;

  SELECT id, name, email, employee_id, role_id, is_active
  INTO v_caller_profile
  FROM public.user_profiles
  WHERE id = v_caller;

  IF NOT FOUND OR NOT COALESCE(v_caller_profile.is_active, false) THEN
    RAISE EXCEPTION 'Unauthorized: inactive user profile.';
  END IF;

  SELECT * INTO v_task
  FROM public.tasks
  WHERE id = p_task_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Task not found.';
  END IF;

  v_task_type := v_task.metadata->>'type';
  IF COALESCE(v_task_type, '') NOT IN ('CONSECUTIVE_WEEKOFF_ESCALATION', 'UNMARKED_ATTENDANCE', 'LEAVE_APPLICATION') THEN
    RAISE EXCEPTION 'Task is not an attendance closure task.';
  END IF;

  IF v_task.stage_id <> 'BACKLOG' THEN
    RAISE EXCEPTION 'Attendance status can only be submitted while the task is in BACKLOG (current stage: %).', v_task.stage_id;
  END IF;

  v_subject_emp_id := NULLIF(v_task.metadata->>'employee_id', '')::uuid;
  IF v_subject_emp_id IS NULL THEN
    RAISE EXCEPTION 'Attendance closure task metadata is missing employee_id.';
  END IF;

  IF v_caller_profile.employee_id IS NOT NULL
     AND v_caller_profile.employee_id = v_subject_emp_id
     AND NOT public.is_master_admin() THEN
    RAISE EXCEPTION 'Unauthorized: you cannot mark your own attendance closure task.';
  END IF;

  IF NOT public.is_master_admin() THEN
    IF COALESCE(v_caller_profile.role_id, '') = 'master_editor' THEN
      v_effective_attendance_level := 'editor';
    ELSIF COALESCE(v_caller_profile.role_id, '') = 'master_contributor' THEN
      v_effective_attendance_level := 'contributor';
    ELSIF COALESCE(v_caller_profile.role_id, '') = 'master_viewer' THEN
      v_effective_attendance_level := 'viewer';
    ELSE
      v_emp_vertical_level := LOWER(TRIM(COALESCE(public.get_user_permission_level('EMPLOYEES'), 'none')));

      SELECT LOWER(TRIM(fa.access_level))
      INTO v_attendance_feature_level
      FROM public.feature_access fa
      WHERE fa.user_id = v_caller
        AND UPPER(TRIM(fa.vertical_id)) = 'EMPLOYEES'
        AND fa.feature_id = 'canAccessEmployeeAttendanceBoard'
      LIMIT 1;

      v_attendance_feature_level := COALESCE(v_attendance_feature_level, v_emp_vertical_level);

      v_vertical_rank := CASE v_emp_vertical_level
        WHEN 'admin' THEN 4
        WHEN 'editor' THEN 3
        WHEN 'contributor' THEN 2
        WHEN 'viewer' THEN 1
        ELSE 0
      END;

      v_feature_rank := CASE v_attendance_feature_level
        WHEN 'admin' THEN 4
        WHEN 'editor' THEN 3
        WHEN 'contributor' THEN 2
        WHEN 'viewer' THEN 1
        ELSE 0
      END;

      v_effective_attendance_level := CASE LEAST(v_vertical_rank, v_feature_rank)
        WHEN 4 THEN 'admin'
        WHEN 3 THEN 'editor'
        WHEN 2 THEN 'contributor'
        WHEN 1 THEN 'viewer'
        ELSE 'none'
      END;
    END IF;

    IF v_effective_attendance_level NOT IN ('contributor', 'editor', 'admin') THEN
      RAISE EXCEPTION 'Unauthorized: you need at least Contributor access on the Attendance Board to mark attendance.';
    END IF;

    v_is_direct_assignee := (
      v_caller_profile.employee_id IS NOT NULL
      AND v_task.assigned_to IS NOT NULL
      AND v_caller_profile.employee_id = v_task.assigned_to
    );

    IF NOT v_is_direct_assignee AND COALESCE(v_emp_vertical_level, '') <> 'admin' THEN
      IF v_effective_attendance_level IN ('editor', 'admin') AND v_caller_profile.employee_id IS NOT NULL THEN
        WITH RECURSIVE upward_chain AS (
          SELECT
            e.manager_id AS emp_id,
            1 AS depth,
            ARRAY[e.id, e.manager_id] AS visited_ids
          FROM public.employees e
          WHERE (e.id = v_subject_emp_id OR (v_task.assigned_to IS NOT NULL AND e.id = v_task.assigned_to))
            AND e.manager_id IS NOT NULL

          UNION ALL

          SELECT
            e.manager_id AS emp_id,
            u.depth + 1 AS depth,
            u.visited_ids || e.manager_id
          FROM upward_chain u
          JOIN public.employees e ON e.id = u.emp_id
          WHERE u.depth < 10
            AND e.manager_id IS NOT NULL
            AND NOT (e.manager_id = ANY(u.visited_ids))
        )
        SELECT EXISTS (
          SELECT 1
          FROM upward_chain
          WHERE emp_id = v_caller_profile.employee_id
        ) INTO v_is_upward_manager;
      END IF;

      IF NOT v_is_upward_manager THEN
        RAISE EXCEPTION 'Unauthorized: only the assigned reporting manager (Contributor+), an upward reporting manager with Attendance Board Editor+ access, or an Employees Admin can submit this attendance mark.';
      END IF;
    END IF;
  END IF;

  v_shift_date   := NULLIF(v_task.metadata->>'shift_date', '')::date;
  IF v_shift_date IS NULL THEN
    RAISE EXCEPTION 'Attendance closure task metadata is missing shift_date.';
  END IF;
  v_maker_emp_id := COALESCE(v_caller_profile.employee_id, v_task.assigned_to);
  v_maker_name   := COALESCE(NULLIF(trim(v_caller_profile.name), ''), v_caller_profile.email, 'Manager');
  v_leave_type   := NULLIF(UPPER(trim(COALESCE(v_task.metadata->>'leave_type', ''))), '');

  BEGIN
    v_source_edit_request_id := NULLIF(v_task.metadata->>'source_edit_request_id', '')::uuid;
  EXCEPTION WHEN OTHERS THEN
    v_source_edit_request_id := NULL;
  END;

  SELECT attendance_status, marked_source INTO v_existing_da
  FROM public.daily_attendances
  WHERE employee_id = v_subject_emp_id
    AND shift_date = v_shift_date;

  -- For UNMARKED_ATTENDANCE / CONSECUTIVE_WEEKOFF_ESCALATION, any existing row auto-closes.
  -- For LEAVE_APPLICATION, only auto-close when already Present (preserve GPS check-in)
  -- or already Leave; allow converting non-present statuses (e.g. Absent / Week-Off -> Leave).
  IF FOUND AND (
    v_task_type <> 'LEAVE_APPLICATION'
    OR v_existing_da.attendance_status IN ('present'::public.attendance_status_enum, 'leave'::public.attendance_status_enum)
  ) THEN
    v_new_metadata := COALESCE(v_task.metadata, '{}'::jsonb) || jsonb_build_object(
      'auto_resolved',        true,
      'auto_resolved_at',     now(),
      'auto_resolved_status', v_existing_da.attendance_status::text,
      'auto_resolved_source', COALESCE(v_existing_da.marked_source, 'attendance_board'),
      'review_note',          'Auto-closed: attendance already marked as ' || COALESCE(v_existing_da.attendance_status::text, 'recorded')
                              || ' via ' || COALESCE(v_existing_da.marked_source, 'attendance_board') || '.'
    );

    v_prev_bypass_guard   := current_setting('app.bypass_task_column_guard', true);
    v_prev_suppress_close := current_setting('app.suppress_leave_task_close', true);
    BEGIN
      PERFORM set_config('app.bypass_task_column_guard', 'on', true);
      PERFORM set_config('app.suppress_leave_task_close', 'on', true);

      IF v_source_edit_request_id IS NOT NULL THEN
        UPDATE public.attendance_edit_requests
        SET request_status = 'rejected',
            review_note    = 'Auto-closed: attendance already marked.',
            updated_at     = now()
        WHERE id = v_source_edit_request_id AND request_status = 'pending';
      END IF;

      UPDATE public.tasks
      SET stage_id = 'COMPLETED', metadata = v_new_metadata, last_updated_by = v_caller, updated_at = now()
      WHERE id = p_task_id;

      PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
      PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
    EXCEPTION WHEN OTHERS THEN
      PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
      PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
      RAISE;
    END;

    RETURN jsonb_build_object(
      'status', 'already_marked',
      'task_id', p_task_id,
      'attendance_status', v_existing_da.attendance_status::text
    );
  END IF;

  -- Guard against recursive leave-task creation and premature auto-close
  v_prev_suppress_trigger := current_setting('app.suppress_leave_task_trigger', true);
  v_prev_suppress_close   := current_setting('app.suppress_leave_task_close', true);
  BEGIN
    PERFORM set_config('app.suppress_leave_task_trigger', 'on', true);
    PERFORM set_config('app.suppress_leave_task_close', 'on', true);

    -- Supersede employee's original pending edit request so Approval Drawer stays clean
    IF v_source_edit_request_id IS NOT NULL THEN
      UPDATE public.attendance_edit_requests
      SET
        request_status = 'rejected',
        review_note    = 'Superseded by manager attendance task',
        updated_at     = now()
      WHERE id = v_source_edit_request_id
        AND request_status = 'pending';
    END IF;

    INSERT INTO public.attendance_edit_requests (
      employee_id, shift_date, suggested_status, suggested_shift_type, suggested_leave_type,
      requested_by, request_status, maker_note, created_at, updated_at
    )
    VALUES (
      v_subject_emp_id, v_shift_date, p_status::public.attendance_status_enum,
      v_clean_shift_type::public.shift_type_enum,
      CASE WHEN p_status = 'leave' THEN COALESCE(v_leave_type, 'SL') ELSE NULL END,
      v_caller, 'pending',
      COALESCE(v_clean_note, NULLIF(trim(COALESCE(v_task.metadata->>'leave_reason', '')), ''), 'Submitted via attendance closure task'),
      now(), now()
    )
    RETURNING id INTO v_edit_request_id;

    PERFORM set_config('app.suppress_leave_task_trigger', COALESCE(NULLIF(v_prev_suppress_trigger, ''), 'off'), true);
    PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.suppress_leave_task_trigger', COALESCE(NULLIF(v_prev_suppress_trigger, ''), 'off'), true);
    PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
    RAISE;
  END;

  SELECT * INTO v_checker_rec
  FROM public.fn_find_first_editor_in_hierarchy(v_maker_emp_id, v_caller);

  v_new_description := COALESCE(v_task.description, '');
  IF COALESCE(v_checker_rec.is_orphan_manager, false) THEN
    v_orphan_mgr_prefix := '⚠️ ORPHAN MANAGER: Submitting manager ' || v_maker_name
      || ' has no Editor or above in their reporting hierarchy.';
    IF position('⚠️ ORPHAN MANAGER:' IN v_new_description) = 0 THEN
      v_new_description := v_orphan_mgr_prefix || E'\n\n' || v_new_description;
    END IF;
  END IF;

  v_new_metadata := COALESCE(v_task.metadata, '{}'::jsonb) || jsonb_build_object(
    'is_orphan_manager',    COALESCE(v_checker_rec.is_orphan_manager, false),
    'maker_employee_id',    v_maker_emp_id,
    'maker_user_id',        v_caller,
    'maker_name',           v_maker_name,
    'suggested_status',     p_status,
    'suggested_shift_type', v_clean_shift_type,
    'maker_note',           v_clean_note,
    'submitted_at',         now(),
    'edit_request_id',      v_edit_request_id,
    'checker_employee_id',  v_checker_rec.checker_employee_id,
    'checker_user_id',      v_checker_rec.checker_user_id
  );

  v_prev_bypass_guard := current_setting('app.bypass_task_column_guard', true);
  BEGIN
    PERFORM set_config('app.bypass_task_column_guard', 'on', true);

    UPDATE public.tasks
    SET
      stage_id        = 'REVIEW',
      assigned_to     = v_checker_rec.checker_employee_id,
      description     = v_new_description,
      metadata        = v_new_metadata,
      last_updated_by = v_caller,
      updated_at      = now()
    WHERE id = p_task_id;

    PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
    RAISE;
  END;

  UPDATE public.task_context_links
  SET is_active = false
  WHERE source_type = 'task'
    AND source_id = p_task_id
    AND entity_type = 'assignee';

  IF v_checker_rec.checker_employee_id IS NOT NULL THEN
    INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
    VALUES (p_task_id, 'task', 'assignee', v_checker_rec.checker_employee_id, true)
    ON CONFLICT (source_type, source_id, entity_type, entity_id)
    DO UPDATE SET is_active = true;
  END IF;

  RETURN jsonb_build_object(
    'status', 'submitted',
    'task_id', p_task_id,
    'edit_request_id', v_edit_request_id,
    'checker_employee_id', v_checker_rec.checker_employee_id,
    'is_orphan_manager', COALESCE(v_checker_rec.is_orphan_manager, false)
  );
END;
$$;


-- -------------------------------------------------------------------------
-- SECTION 8: Update rpc_approve_attendance_task
-- Preserves 20261128101500 verbatim, plus:
--   - Accepts LEAVE_APPLICATION task type.
--   - Syncs employee_leave_ledgers (-1 LEAVE_TAKEN / +1 LEAVE_REFUND) identical
--     to approve_attendance_edit_request so Leave Wallet stays 100% accurate.
--   - Closes any remaining pending source_edit_request_id alongside edit_request_id.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_approve_attendance_task(
  p_task_id     uuid,
  p_review_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_caller                     uuid := auth.uid();
  v_caller_profile             record;
  v_task                       public.tasks%ROWTYPE;
  v_task_type                  text;
  v_subject_emp_id             uuid;
  v_shift_date                 date;
  v_suggested_status           text;
  v_suggested_shift_type       text;
  v_maker_user_id              uuid;
  v_edit_request_id            uuid;
  v_source_edit_request_id     uuid;
  v_leave_type                 text;
  v_leave_desc                 text;
  v_existing_status            public.attendance_status_enum;
  v_checker_name               text;
  v_clean_note                 text := NULLIF(trim(COALESCE(p_review_note, '')), '');
  v_rows_affected              integer := 0;
  v_new_metadata               jsonb;
  v_prev_bypass_guard          text;
  v_prev_suppress_close        text;
  v_emp_vertical_level         text;
  v_attendance_feature_level   text;
  v_effective_attendance_level text;
  v_vertical_rank              integer;
  v_feature_rank               integer;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: unauthenticated caller.';
  END IF;

  SELECT id, name, email, employee_id, role_id, is_active
  INTO v_caller_profile
  FROM public.user_profiles
  WHERE id = v_caller;

  IF NOT FOUND OR NOT COALESCE(v_caller_profile.is_active, false) THEN
    RAISE EXCEPTION 'Unauthorized: inactive user profile.';
  END IF;

  SELECT * INTO v_task
  FROM public.tasks
  WHERE id = p_task_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Task not found.';
  END IF;

  v_task_type := v_task.metadata->>'type';
  IF COALESCE(v_task_type, '') NOT IN ('CONSECUTIVE_WEEKOFF_ESCALATION', 'UNMARKED_ATTENDANCE', 'LEAVE_APPLICATION') THEN
    RAISE EXCEPTION 'Task is not an attendance closure task.';
  END IF;

  IF v_task.stage_id <> 'REVIEW' THEN
    RAISE EXCEPTION 'Only tasks in REVIEW can be approved (current stage: %).', v_task.stage_id;
  END IF;

  v_subject_emp_id := NULLIF(v_task.metadata->>'employee_id', '')::uuid;
  IF v_subject_emp_id IS NULL THEN
    RAISE EXCEPTION 'Attendance closure task metadata is missing employee_id.';
  END IF;

  IF v_caller_profile.employee_id IS NOT NULL
     AND v_caller_profile.employee_id = v_subject_emp_id
     AND NOT public.is_master_admin() THEN
    RAISE EXCEPTION 'Unauthorized: you cannot approve your own attendance closure task.';
  END IF;

  IF NOT public.is_master_admin() THEN
    IF COALESCE(v_caller_profile.role_id, '') = 'master_editor' THEN
      v_effective_attendance_level := 'editor';
    ELSIF COALESCE(v_caller_profile.role_id, '') = 'master_contributor' THEN
      v_effective_attendance_level := 'contributor';
    ELSIF COALESCE(v_caller_profile.role_id, '') = 'master_viewer' THEN
      v_effective_attendance_level := 'viewer';
    ELSE
      v_emp_vertical_level := LOWER(TRIM(COALESCE(public.get_user_permission_level('EMPLOYEES'), 'none')));

      SELECT LOWER(TRIM(fa.access_level))
      INTO v_attendance_feature_level
      FROM public.feature_access fa
      WHERE fa.user_id = v_caller
        AND UPPER(TRIM(fa.vertical_id)) = 'EMPLOYEES'
        AND fa.feature_id = 'canAccessEmployeeAttendanceBoard'
      LIMIT 1;

      v_attendance_feature_level := COALESCE(v_attendance_feature_level, v_emp_vertical_level);

      v_vertical_rank := CASE v_emp_vertical_level
        WHEN 'admin' THEN 4
        WHEN 'editor' THEN 3
        WHEN 'contributor' THEN 2
        WHEN 'viewer' THEN 1
        ELSE 0
      END;

      v_feature_rank := CASE v_attendance_feature_level
        WHEN 'admin' THEN 4
        WHEN 'editor' THEN 3
        WHEN 'contributor' THEN 2
        WHEN 'viewer' THEN 1
        ELSE 0
      END;

      v_effective_attendance_level := CASE LEAST(v_vertical_rank, v_feature_rank)
        WHEN 4 THEN 'admin'
        WHEN 3 THEN 'editor'
        WHEN 2 THEN 'contributor'
        WHEN 1 THEN 'viewer'
        ELSE 'none'
      END;
    END IF;

    IF v_effective_attendance_level NOT IN ('editor', 'admin') THEN
      RAISE EXCEPTION 'Unauthorized: you need at least Editor access on the Attendance Board to approve this task.';
    END IF;
  END IF;

  v_maker_user_id := NULLIF(v_task.metadata->>'maker_user_id', '')::uuid;

  IF v_maker_user_id IS NOT NULL
     AND v_maker_user_id = v_caller
     AND NOT public.is_master_admin() THEN
    RAISE EXCEPTION 'Unauthorized: you cannot approve your own attendance submission.';
  END IF;

  v_shift_date           := NULLIF(v_task.metadata->>'shift_date', '')::date;
  IF v_shift_date IS NULL THEN
    RAISE EXCEPTION 'Attendance closure task metadata is missing shift_date.';
  END IF;
  v_suggested_status     := v_task.metadata->>'suggested_status';
  v_suggested_shift_type := NULLIF(LOWER(TRIM(COALESCE(v_task.metadata->>'suggested_shift_type', ''))), '');
  v_edit_request_id      := NULLIF(v_task.metadata->>'edit_request_id', '')::uuid;
  v_checker_name         := COALESCE(NULLIF(trim(v_caller_profile.name), ''), v_caller_profile.email, 'Checker');
  v_leave_type           := COALESCE(NULLIF(UPPER(trim(COALESCE(v_task.metadata->>'leave_type', ''))), ''), 'SL');

  BEGIN
    v_source_edit_request_id := NULLIF(v_task.metadata->>'source_edit_request_id', '')::uuid;
  EXCEPTION WHEN OTHERS THEN
    v_source_edit_request_id := NULL;
  END;

  IF COALESCE(v_suggested_status, '') NOT IN ('present', 'week-off', 'leave', 'absent', 'no-show', 'no-call-no-show') THEN
    RAISE EXCEPTION 'Invalid suggested status on task metadata.';
  END IF;

  IF v_suggested_status = 'present' THEN
    IF COALESCE(v_suggested_shift_type, '') NOT IN ('day', 'night') THEN
      RAISE EXCEPTION 'Invalid or missing shift type on task metadata for Present status.';
    END IF;
  ELSE
    v_suggested_shift_type := NULL;
  END IF;

  SELECT attendance_status INTO v_existing_status
  FROM public.daily_attendances
  WHERE employee_id = v_subject_emp_id
    AND shift_date = v_shift_date;

  v_prev_suppress_close := current_setting('app.suppress_leave_task_close', true);

  IF v_existing_status = 'present' THEN
    BEGIN
      PERFORM set_config('app.suppress_leave_task_close', 'on', true);
      IF v_edit_request_id IS NOT NULL THEN
        UPDATE public.attendance_edit_requests
        SET request_status = 'rejected', reviewed_by = v_caller, review_note = 'Preserved existing Present record.', updated_at = now()
        WHERE id = v_edit_request_id AND request_status = 'pending';
      END IF;
      IF v_source_edit_request_id IS NOT NULL THEN
        UPDATE public.attendance_edit_requests
        SET request_status = 'rejected', reviewed_by = v_caller, review_note = 'Preserved existing Present record.', updated_at = now()
        WHERE id = v_source_edit_request_id AND request_status = 'pending';
      END IF;
      PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
    EXCEPTION WHEN OTHERS THEN
      PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
      RAISE;
    END;

    v_new_metadata := COALESCE(v_task.metadata, '{}'::jsonb) || jsonb_build_object(
      'auto_resolved',   true,
      'checker_user_id', v_caller,
      'checker_name',    v_checker_name,
      'reviewed_at',     now(),
      'review_note',     COALESCE(v_clean_note, 'Employee already marked Present — existing record preserved.')
    );

    v_prev_bypass_guard := current_setting('app.bypass_task_column_guard', true);
    BEGIN
      PERFORM set_config('app.bypass_task_column_guard', 'on', true);
      UPDATE public.tasks
      SET stage_id = 'COMPLETED', metadata = v_new_metadata, last_updated_by = v_caller, updated_at = now()
      WHERE id = p_task_id;
      PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
    EXCEPTION WHEN OTHERS THEN
      PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
      RAISE;
    END;

    RETURN jsonb_build_object('status', 'preserved_present', 'task_id', p_task_id);
  END IF;

  INSERT INTO public.daily_attendances (
    employee_id, shift_date, attendance_status, shift_type, session_logs_data,
    marked_by, approved_by, marked_source, created_at, updated_at
  )
  VALUES (
    v_subject_emp_id, v_shift_date, v_suggested_status::public.attendance_status_enum,
    v_suggested_shift_type::public.shift_type_enum, '[]'::jsonb,
    v_maker_user_id, v_caller, 'unmarked_task', now(), now()
  )
  ON CONFLICT (employee_id, shift_date) DO UPDATE SET
    attendance_status = EXCLUDED.attendance_status,
    shift_type        = EXCLUDED.shift_type,
    marked_by         = EXCLUDED.marked_by,
    approved_by       = EXCLUDED.approved_by,
    marked_source     = EXCLUDED.marked_source,
    updated_at        = now()
  WHERE daily_attendances.attendance_status <> 'present';

  GET DIAGNOSTICS v_rows_affected = ROW_COUNT;

  IF v_rows_affected = 0 THEN
    BEGIN
      PERFORM set_config('app.suppress_leave_task_close', 'on', true);
      IF v_edit_request_id IS NOT NULL THEN
        UPDATE public.attendance_edit_requests
        SET request_status = 'rejected', reviewed_by = v_caller, review_note = 'Preserved existing Present record.', updated_at = now()
        WHERE id = v_edit_request_id AND request_status = 'pending';
      END IF;
      IF v_source_edit_request_id IS NOT NULL THEN
        UPDATE public.attendance_edit_requests
        SET request_status = 'rejected', reviewed_by = v_caller, review_note = 'Preserved existing Present record.', updated_at = now()
        WHERE id = v_source_edit_request_id AND request_status = 'pending';
      END IF;
      PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
    EXCEPTION WHEN OTHERS THEN
      PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
      RAISE;
    END;

    v_new_metadata := COALESCE(v_task.metadata, '{}'::jsonb) || jsonb_build_object(
      'auto_resolved',   true,
      'checker_user_id', v_caller,
      'checker_name',    v_checker_name,
      'reviewed_at',     now(),
      'review_note',     COALESCE(v_clean_note, 'Employee already marked Present — existing record preserved.')
    );

    v_prev_bypass_guard := current_setting('app.bypass_task_column_guard', true);
    BEGIN
      PERFORM set_config('app.bypass_task_column_guard', 'on', true);
      UPDATE public.tasks
      SET stage_id = 'COMPLETED', metadata = v_new_metadata, last_updated_by = v_caller, updated_at = now()
      WHERE id = p_task_id;
      PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
    EXCEPTION WHEN OTHERS THEN
      PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
      RAISE;
    END;

    RETURN jsonb_build_object('status', 'preserved_present', 'task_id', p_task_id);
  END IF;

  -- Close linked edit requests (Maker submission + any still-pending original request)
  BEGIN
    PERFORM set_config('app.suppress_leave_task_close', 'on', true);
    IF v_edit_request_id IS NOT NULL THEN
      UPDATE public.attendance_edit_requests
      SET request_status = 'approved', reviewed_by = v_caller, review_note = v_clean_note, updated_at = now()
      WHERE id = v_edit_request_id AND request_status = 'pending';
    END IF;
    IF v_source_edit_request_id IS NOT NULL THEN
      UPDATE public.attendance_edit_requests
      SET request_status = CASE WHEN v_suggested_status = 'leave' THEN 'approved' ELSE 'rejected' END,
          reviewed_by    = v_caller,
          review_note    = COALESCE(v_clean_note, 'Resolved via attendance closure task'),
          updated_at     = now()
      WHERE id = v_source_edit_request_id AND request_status = 'pending';
    END IF;
    PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
    RAISE;
  END;

  -- Sync Leave Wallet ledger (matches approve_attendance_edit_request parity)
  v_leave_desc := COALESCE(
    NULLIF(trim(COALESCE(v_task.metadata->>'leave_reason', '')), ''),
    NULLIF(trim(COALESCE(v_task.metadata->>'maker_note', '')), ''),
    'Leave approved via Escalations Task Board'
  );

  IF COALESCE(v_existing_status::text, '') <> 'leave' AND v_suggested_status = 'leave' THEN
    INSERT INTO public.employee_leave_ledgers (
      employee_id, transaction_type, amount, description,
      reference_edit_request_id, created_by, effective_date, leave_type
    )
    VALUES (
      v_subject_emp_id, 'LEAVE_TAKEN', -1, v_leave_desc,
      COALESCE(v_edit_request_id, v_source_edit_request_id),
      v_caller_profile.employee_id, v_shift_date, v_leave_type
    );
  END IF;

  IF COALESCE(v_existing_status::text, '') = 'leave' AND v_suggested_status <> 'leave' THEN
    INSERT INTO public.employee_leave_ledgers (
      employee_id, transaction_type, amount, description,
      reference_edit_request_id, created_by, effective_date, leave_type
    )
    VALUES (
      v_subject_emp_id, 'LEAVE_REFUND', 1, 'Leave revoked/changed via Escalations Task Board',
      COALESCE(v_edit_request_id, v_source_edit_request_id),
      v_caller_profile.employee_id, v_shift_date, v_leave_type
    );
  END IF;

  v_new_metadata := COALESCE(v_task.metadata, '{}'::jsonb) || jsonb_build_object(
    'checker_user_id', v_caller,
    'checker_name',    v_checker_name,
    'reviewed_at',     now(),
    'review_note',     v_clean_note
  );

  v_prev_bypass_guard := current_setting('app.bypass_task_column_guard', true);
  BEGIN
    PERFORM set_config('app.bypass_task_column_guard', 'on', true);
    UPDATE public.tasks
    SET stage_id = 'COMPLETED', metadata = v_new_metadata, last_updated_by = v_caller, updated_at = now()
    WHERE id = p_task_id;
    PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
    RAISE;
  END;

  RETURN jsonb_build_object(
    'status', 'approved',
    'task_id', p_task_id,
    'attendance_status', v_suggested_status,
    'shift_type', v_suggested_shift_type
  );
END;
$$;


-- -------------------------------------------------------------------------
-- SECTION 9: Update rpc_reject_attendance_task
-- Preserves 20261201120000 (can_be_manager) + 20261128101500 (Checker RBAC),
-- adds LEAVE_APPLICATION, and suppresses leave-task auto-close when rejecting
-- the Maker's submission so the task returns to BACKLOG cleanly.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_reject_attendance_task(
  p_task_id     uuid,
  p_review_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $$
DECLARE
  v_caller                     uuid := auth.uid();
  v_caller_profile             record;
  v_task                       public.tasks%ROWTYPE;
  v_task_type                  text;
  v_subject_emp_id             uuid;
  v_maker_emp_id               uuid;
  v_maker_user_id              uuid;
  v_reassign_emp_id            uuid;
  v_edit_request_id            uuid;
  v_checker_name               text;
  v_clean_note                 text := NULLIF(trim(COALESCE(p_review_note, '')), '');
  v_new_metadata               jsonb;
  v_prev_bypass_guard          text;
  v_prev_suppress_close        text;
  v_emp_vertical_level         text;
  v_attendance_feature_level   text;
  v_effective_attendance_level text;
  v_vertical_rank              integer;
  v_feature_rank               integer;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: unauthenticated caller.';
  END IF;

  SELECT id, name, email, employee_id, role_id, is_active
  INTO v_caller_profile
  FROM public.user_profiles
  WHERE id = v_caller;

  IF NOT FOUND OR NOT COALESCE(v_caller_profile.is_active, false) THEN
    RAISE EXCEPTION 'Unauthorized: inactive user profile.';
  END IF;

  SELECT * INTO v_task
  FROM public.tasks
  WHERE id = p_task_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Task not found.';
  END IF;

  v_task_type := v_task.metadata->>'type';
  IF COALESCE(v_task_type, '') NOT IN ('CONSECUTIVE_WEEKOFF_ESCALATION', 'UNMARKED_ATTENDANCE', 'LEAVE_APPLICATION') THEN
    RAISE EXCEPTION 'Task is not an attendance closure task.';
  END IF;

  IF v_task.stage_id <> 'REVIEW' THEN
    RAISE EXCEPTION 'Only tasks in REVIEW can be rejected (current stage: %).', v_task.stage_id;
  END IF;

  v_subject_emp_id := NULLIF(v_task.metadata->>'employee_id', '')::uuid;
  IF v_subject_emp_id IS NULL THEN
    RAISE EXCEPTION 'Attendance closure task metadata is missing employee_id.';
  END IF;

  IF v_caller_profile.employee_id IS NOT NULL
     AND v_caller_profile.employee_id = v_subject_emp_id
     AND NOT public.is_master_admin() THEN
    RAISE EXCEPTION 'Unauthorized: you cannot reject your own attendance closure task.';
  END IF;

  IF NOT public.is_master_admin() THEN
    IF COALESCE(v_caller_profile.role_id, '') = 'master_editor' THEN
      v_effective_attendance_level := 'editor';
    ELSIF COALESCE(v_caller_profile.role_id, '') = 'master_contributor' THEN
      v_effective_attendance_level := 'contributor';
    ELSIF COALESCE(v_caller_profile.role_id, '') = 'master_viewer' THEN
      v_effective_attendance_level := 'viewer';
    ELSE
      v_emp_vertical_level := LOWER(TRIM(COALESCE(public.get_user_permission_level('EMPLOYEES'), 'none')));

      SELECT LOWER(TRIM(fa.access_level))
      INTO v_attendance_feature_level
      FROM public.feature_access fa
      WHERE fa.user_id = v_caller
        AND UPPER(TRIM(fa.vertical_id)) = 'EMPLOYEES'
        AND fa.feature_id = 'canAccessEmployeeAttendanceBoard'
      LIMIT 1;

      v_attendance_feature_level := COALESCE(v_attendance_feature_level, v_emp_vertical_level);

      v_vertical_rank := CASE v_emp_vertical_level
        WHEN 'admin' THEN 4
        WHEN 'editor' THEN 3
        WHEN 'contributor' THEN 2
        WHEN 'viewer' THEN 1
        ELSE 0
      END;

      v_feature_rank := CASE v_attendance_feature_level
        WHEN 'admin' THEN 4
        WHEN 'editor' THEN 3
        WHEN 'contributor' THEN 2
        WHEN 'viewer' THEN 1
        ELSE 0
      END;

      v_effective_attendance_level := CASE LEAST(v_vertical_rank, v_feature_rank)
        WHEN 4 THEN 'admin'
        WHEN 3 THEN 'editor'
        WHEN 2 THEN 'contributor'
        WHEN 1 THEN 'viewer'
        ELSE 'none'
      END;
    END IF;

    IF v_effective_attendance_level NOT IN ('editor', 'admin') THEN
      RAISE EXCEPTION 'Unauthorized: you need at least Editor access on the Attendance Board to reject this task.';
    END IF;
  END IF;

  v_maker_user_id := NULLIF(v_task.metadata->>'maker_user_id', '')::uuid;
  IF v_maker_user_id IS NOT NULL
     AND v_maker_user_id = v_caller
     AND NOT public.is_master_admin() THEN
    RAISE EXCEPTION 'Unauthorized: you cannot reject your own attendance submission.';
  END IF;

  v_maker_emp_id    := NULLIF(v_task.metadata->>'maker_employee_id', '')::uuid;
  v_edit_request_id := NULLIF(v_task.metadata->>'edit_request_id', '')::uuid;
  v_checker_name    := COALESCE(NULLIF(trim(v_caller_profile.name), ''), v_caller_profile.email, 'Checker');

  IF v_edit_request_id IS NOT NULL THEN
    v_prev_suppress_close := current_setting('app.suppress_leave_task_close', true);
    BEGIN
      PERFORM set_config('app.suppress_leave_task_close', 'on', true);
      UPDATE public.attendance_edit_requests
      SET
        request_status = 'rejected',
        reviewed_by    = v_caller,
        review_note    = v_clean_note,
        updated_at     = now()
      WHERE id = v_edit_request_id AND request_status = 'pending';
      PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
    EXCEPTION WHEN OTHERS THEN
      PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
      RAISE;
    END;
  END IF;

  v_new_metadata := COALESCE(v_task.metadata, '{}'::jsonb) || jsonb_build_object(
    'last_rejection_note', COALESCE(v_clean_note, 'Rejected by reviewer — please re-verify and re-submit.'),
    'rejected_by_name',    v_checker_name,
    'rejected_at',         now(),
    'checker_user_id',     v_caller,
    'checker_name',        v_checker_name,
    'review_note',         v_clean_note
  );

  IF v_maker_emp_id IS NOT NULL THEN
    SELECT m.id INTO v_reassign_emp_id
    FROM public.employees m
    JOIN public.employee_status_definitions esd_m ON esd_m.code = m.status
    WHERE m.id = v_maker_emp_id
      AND esd_m.can_be_manager = true
      AND EXISTS (
        SELECT 1
        FROM public.user_profiles up_m
        WHERE up_m.employee_id = m.id
          AND up_m.is_active = true
      );
  END IF;

  IF v_reassign_emp_id IS NULL THEN
    v_reassign_emp_id := public.fn_get_fallback_master_admin_employee(NULL);
  END IF;

  v_prev_bypass_guard := current_setting('app.bypass_task_column_guard', true);
  BEGIN
    PERFORM set_config('app.bypass_task_column_guard', 'on', true);

    UPDATE public.tasks
    SET
      stage_id        = 'BACKLOG',
      assigned_to     = v_reassign_emp_id,
      metadata        = v_new_metadata,
      last_updated_by = v_caller,
      updated_at      = now()
    WHERE id = p_task_id;

    PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
    RAISE;
  END;

  UPDATE public.task_context_links
  SET is_active = false
  WHERE source_type = 'task'
    AND source_id = p_task_id
    AND entity_type = 'assignee';

  IF v_reassign_emp_id IS NOT NULL THEN
    INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
    VALUES (p_task_id, 'task', 'assignee', v_reassign_emp_id, true)
    ON CONFLICT (source_type, source_id, entity_type, entity_id)
    DO UPDATE SET is_active = true;
  END IF;

  RETURN jsonb_build_object('status', 'rejected', 'task_id', p_task_id);
END;
$$;


-- -------------------------------------------------------------------------
-- SECTION 10: Update Auto-Close Trigger on daily_attendances
-- Includes LEAVE_APPLICATION and closes both edit_request_id & source_edit_request_id.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.func_daily_attendances_auto_close_closure_tasks()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_task                   record;
  v_edit_request_id        uuid;
  v_source_edit_request_id uuid;
  v_source_label           text;
  v_prev_suppress_push     text;
  v_prev_bypass_guard      text;
  v_prev_suppress_close    text;
BEGIN
  IF NEW.marked_source = 'unmarked_task' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.attendance_status IS NOT DISTINCT FROM NEW.attendance_status THEN
    RETURN NEW;
  END IF;

  v_source_label        := COALESCE(NEW.marked_source, 'attendance_board');
  v_prev_suppress_push  := current_setting('app.suppress_task_push', true);
  v_prev_bypass_guard   := current_setting('app.bypass_task_column_guard', true);
  v_prev_suppress_close := current_setting('app.suppress_leave_task_close', true);

  BEGIN
    PERFORM set_config('app.suppress_task_push', 'on', true);
    PERFORM set_config('app.bypass_task_column_guard', 'on', true);
    PERFORM set_config('app.suppress_leave_task_close', 'on', true);

    FOR v_task IN
      SELECT id, metadata
      FROM public.tasks
      WHERE vertical_id IN ('CHARGING_HUBS', 'EMPLOYEES')
        AND (metadata->>'type') IN ('UNMARKED_ATTENDANCE', 'CONSECUTIVE_WEEKOFF_ESCALATION', 'LEAVE_APPLICATION')
        AND (metadata->>'employee_id') = NEW.employee_id::text
        AND (metadata->>'shift_date') = NEW.shift_date::text
        AND stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
      FOR UPDATE SKIP LOCKED
    LOOP
      BEGIN
        v_edit_request_id := NULLIF(v_task.metadata->>'edit_request_id', '')::uuid;
      EXCEPTION WHEN OTHERS THEN
        v_edit_request_id := NULL;
      END;

      BEGIN
        v_source_edit_request_id := NULLIF(v_task.metadata->>'source_edit_request_id', '')::uuid;
      EXCEPTION WHEN OTHERS THEN
        v_source_edit_request_id := NULL;
      END;

      IF v_edit_request_id IS NOT NULL THEN
        UPDATE public.attendance_edit_requests
        SET
          request_status = 'rejected',
          review_note    = 'Auto-closed: attendance marked as ' || COALESCE(NEW.attendance_status::text, 'recorded') || ' via ' || v_source_label,
          updated_at     = now()
        WHERE id = v_edit_request_id
          AND request_status = 'pending';
      END IF;

      IF v_source_edit_request_id IS NOT NULL THEN
        UPDATE public.attendance_edit_requests
        SET
          request_status = 'rejected',
          review_note    = 'Auto-closed: attendance marked as ' || COALESCE(NEW.attendance_status::text, 'recorded') || ' via ' || v_source_label,
          updated_at     = now()
        WHERE id = v_source_edit_request_id
          AND request_status = 'pending';
      END IF;

      UPDATE public.tasks
      SET
        stage_id        = 'COMPLETED',
        metadata        = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
          'auto_resolved',        true,
          'auto_resolved_at',     now(),
          'auto_resolved_status', NEW.attendance_status::text,
          'auto_resolved_source', v_source_label,
          'review_note',          'Auto-closed: attendance marked as ' || COALESCE(NEW.attendance_status::text, 'recorded') || ' via ' || v_source_label || '.'
        ),
        last_updated_by = COALESCE(auth.uid(), NEW.marked_by, last_updated_by),
        updated_at      = now()
      WHERE id = v_task.id
        AND stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED');
    END LOOP;

    PERFORM set_config('app.suppress_task_push', COALESCE(NULLIF(v_prev_suppress_push, ''), 'off'), true);
    PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
    PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.suppress_task_push', COALESCE(NULLIF(v_prev_suppress_push, ''), 'off'), true);
    PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
    PERFORM set_config('app.suppress_leave_task_close', COALESCE(NULLIF(v_prev_suppress_close, ''), 'off'), true);
    RAISE WARNING '[func_daily_attendances_auto_close_closure_tasks] Non-fatal cleanup error for employee %, date %: %',
      NEW.employee_id, NEW.shift_date, SQLERRM;
  END;

  RETURN NEW;
END;
$$;


-- -------------------------------------------------------------------------
-- SECTION 11: Update rpc_generate_unmarked_attendance_tasks
-- Preserves 20261201120000 (tracks_attendance / can_be_manager):
--   - Skips dates that already have an OPEN LEAVE_APPLICATION task (prevents
--     duplicate unmarked-attendance task on a pending leave date).
--   - Excludes LEAVE_APPLICATION from p_max_open_per_employee cap so future
--     multi-day leaves never pause unmarked-attendance monitoring.
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_generate_unmarked_attendance_tasks(
  p_target_date           date    DEFAULT NULL::date,
  p_hub_ids               uuid[]  DEFAULT NULL::uuid[],
  p_dry_run               boolean DEFAULT false,
  p_max_tasks_per_run     integer DEFAULT 50,
  p_max_open_per_employee integer DEFAULT 3
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_dry_run               boolean := COALESCE(p_dry_run, false);
  v_now_ist               timestamp;
  v_logical_today         date;
  v_target_date           date;
  v_master_admin_user_id  uuid;
  v_emp                   record;
  v_hub_name              text;
  v_manager_emp_id        uuid;
  v_is_orphan_employee    boolean;
  v_task_id               uuid;
  v_description           text;
  v_metadata              jsonb;
  v_open_emp_tasks        integer;
  v_eligible_count        integer := 0;
  v_created_count         integer := 0;
  v_skipped_dup_count     integer := 0;
  v_skipped_cap_count     integer := 0;
  v_orphan_count          integer := 0;
  v_unassigned_count      integer := 0;
  v_sample_employees      jsonb   := '[]'::jsonb;
  v_manager_counts        jsonb   := '{}'::jsonb;
  v_mgr_key               text;
  v_mgr_count             integer;
  v_mgr_user_id           uuid;
  v_push_attempted_count  integer := 0;
  v_prev_suppress_push    text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('rpc_generate_unmarked_attendance_tasks'));

  IF p_max_tasks_per_run IS NOT NULL AND p_max_tasks_per_run < 0 THEN
    RAISE EXCEPTION 'p_max_tasks_per_run must be >= 0 or NULL (got %).', p_max_tasks_per_run;
  END IF;
  IF p_max_open_per_employee IS NOT NULL AND p_max_open_per_employee < 0 THEN
    RAISE EXCEPTION 'p_max_open_per_employee must be >= 0 or NULL (got %).', p_max_open_per_employee;
  END IF;

  v_now_ist := now() AT TIME ZONE 'Asia/Kolkata';
  v_logical_today := CASE
    WHEN v_now_ist::time < time '05:00' THEN (v_now_ist::date - 1)
    ELSE v_now_ist::date
  END;

  v_target_date := COALESCE(p_target_date, v_logical_today - 2);

  IF v_target_date >= v_logical_today THEN
    RAISE EXCEPTION 'Target date (%) must be earlier than logical today (%).', v_target_date, v_logical_today;
  END IF;

  SELECT count(*) INTO v_eligible_count
  FROM public.employees e
  JOIN public.employee_status_definitions esd ON esd.code = e.status
  WHERE esd.tracks_attendance = true
    AND COALESCE(e.attendance_exempt, false) = false
    AND COALESCE(e.hire_date, e.doj, (e.created_at AT TIME ZONE 'Asia/Kolkata')::date) <= v_target_date
    AND (
      p_hub_ids IS NULL
      OR cardinality(p_hub_ids) = 0
      OR e.hub_id = ANY(p_hub_ids)
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.user_profiles up_ma
      WHERE up_ma.employee_id = e.id
        AND up_ma.role_id = 'master_admin'
        AND up_ma.is_active = true
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.daily_attendances da
      WHERE da.employee_id = e.id
        AND da.shift_date = v_target_date
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.tasks t
      WHERE (
          (t.metadata->>'type') IN ('UNMARKED_ATTENDANCE', 'CONSECUTIVE_WEEKOFF_ESCALATION')
          OR (
            (t.metadata->>'type') = 'LEAVE_APPLICATION'
            AND t.stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
          )
        )
        AND (t.metadata->>'employee_id') = e.id::text
        AND (t.metadata->>'shift_date') = v_target_date::text
    )
    -- Open-task cap intentionally excludes LEAVE_APPLICATION
    AND (
      p_max_open_per_employee IS NULL
      OR (
        SELECT count(*)
        FROM public.tasks t_open
        WHERE t_open.vertical_id IN ('CHARGING_HUBS', 'EMPLOYEES')
          AND (t_open.metadata->>'type') IN ('UNMARKED_ATTENDANCE', 'CONSECUTIVE_WEEKOFF_ESCALATION')
          AND (t_open.metadata->>'employee_id') = e.id::text
          AND t_open.stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
      ) < p_max_open_per_employee
    );

  IF NOT v_dry_run
     AND p_max_tasks_per_run IS NOT NULL
     AND v_eligible_count > p_max_tasks_per_run THEN
    RETURN jsonb_build_object(
      'status',              'aborted_circuit_breaker',
      'dry_run',             false,
      'target_date',         v_target_date,
      'logical_today_ist',   v_logical_today,
      'eligible_count',      v_eligible_count,
      'max_tasks_per_run',   p_max_tasks_per_run,
      'created_count',       0,
      'message',             'Circuit breaker tripped: eligible count (' || v_eligible_count || ') exceeds max_tasks_per_run (' || p_max_tasks_per_run || '). Run dry_run=true to inspect before overriding.'
    );
  END IF;

  SELECT up.id INTO v_master_admin_user_id
  FROM public.user_profiles up
  WHERE up.role_id = 'master_admin'
    AND up.is_active = true
  ORDER BY up.created_at ASC NULLS LAST
  LIMIT 1;

  v_prev_suppress_push := current_setting('app.suppress_task_push', true);
  BEGIN
  PERFORM set_config('app.suppress_task_push', 'on', true);

  FOR v_emp IN
    SELECT
      e.id,
      e.full_name,
      e.emp_code,
      e.hub_id,
      e.manager_id
    FROM public.employees e
    JOIN public.employee_status_definitions esd ON esd.code = e.status
    WHERE esd.tracks_attendance = true
      AND COALESCE(e.attendance_exempt, false) = false
      AND COALESCE(e.hire_date, e.doj, (e.created_at AT TIME ZONE 'Asia/Kolkata')::date) <= v_target_date
      AND (
        p_hub_ids IS NULL
        OR cardinality(p_hub_ids) = 0
        OR e.hub_id = ANY(p_hub_ids)
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.user_profiles up_ma
        WHERE up_ma.employee_id = e.id
          AND up_ma.role_id = 'master_admin'
          AND up_ma.is_active = true
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.daily_attendances da
        WHERE da.employee_id = e.id
          AND da.shift_date = v_target_date
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.tasks t
        WHERE (
            (t.metadata->>'type') IN ('UNMARKED_ATTENDANCE', 'CONSECUTIVE_WEEKOFF_ESCALATION')
            OR (
              (t.metadata->>'type') = 'LEAVE_APPLICATION'
              AND t.stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
            )
          )
          AND (t.metadata->>'employee_id') = e.id::text
          AND (t.metadata->>'shift_date') = v_target_date::text
      )
    ORDER BY e.full_name ASC
  LOOP
    IF NOT v_dry_run AND p_max_tasks_per_run IS NOT NULL AND v_created_count >= p_max_tasks_per_run THEN
      EXIT;
    END IF;

    IF p_max_open_per_employee IS NOT NULL THEN
      SELECT count(*) INTO v_open_emp_tasks
      FROM public.tasks t_open
      WHERE t_open.vertical_id IN ('CHARGING_HUBS', 'EMPLOYEES')
        AND (t_open.metadata->>'type') IN ('UNMARKED_ATTENDANCE', 'CONSECUTIVE_WEEKOFF_ESCALATION')
        AND (t_open.metadata->>'employee_id') = v_emp.id::text
        AND t_open.stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED');

      IF v_open_emp_tasks >= p_max_open_per_employee THEN
        v_skipped_cap_count := v_skipped_cap_count + 1;
        CONTINUE;
      END IF;
    END IF;

    v_hub_name           := NULL;
    v_manager_emp_id     := NULL;
    v_is_orphan_employee := false;

    IF v_emp.hub_id IS NOT NULL THEN
      SELECT h.name INTO v_hub_name FROM public.hubs h WHERE h.id = v_emp.hub_id;
    END IF;

    IF v_emp.manager_id IS NOT NULL AND v_emp.manager_id <> v_emp.id THEN
      SELECT m.id INTO v_manager_emp_id
      FROM public.employees m
      JOIN public.employee_status_definitions esd_m ON esd_m.code = m.status
      WHERE m.id = v_emp.manager_id
        AND esd_m.can_be_manager = true
        AND EXISTS (
          SELECT 1
          FROM public.user_profiles up_m
          WHERE up_m.employee_id = m.id
            AND up_m.is_active = true
        );
    END IF;

    IF v_manager_emp_id IS NULL THEN
      v_is_orphan_employee := true;
      v_manager_emp_id := public.fn_get_fallback_master_admin_employee(NULL);
    END IF;

    IF v_dry_run THEN
      IF v_is_orphan_employee THEN
        v_orphan_count := v_orphan_count + 1;
      END IF;
      IF v_manager_emp_id IS NULL THEN
        v_unassigned_count := v_unassigned_count + 1;
      END IF;
      IF jsonb_array_length(v_sample_employees) < 25 THEN
        v_sample_employees := v_sample_employees || jsonb_build_array(
          jsonb_build_object(
            'employee_id',        v_emp.id,
            'employee_name',      v_emp.full_name,
            'emp_code',           COALESCE(v_emp.emp_code, ''),
            'hub_name',           COALESCE(v_hub_name, 'Unassigned Hub'),
            'assigned_to',        v_manager_emp_id,
            'is_orphan_employee', v_is_orphan_employee
          )
        );
      END IF;
      CONTINUE;
    END IF;

    v_description :=
      CASE
        WHEN v_is_orphan_employee THEN
          '⚠️ ORPHAN EMPLOYEE: This employee has no active reporting manager (with app access) assigned in the system.' || E'\n\n'
        ELSE ''
      END
      || v_emp.full_name
      || COALESCE(' (' || NULLIF(trim(v_emp.emp_code), '') || ')', '')
      || ' has no attendance recorded for ' || to_char(v_target_date, 'DD Mon YYYY') || '.'
      || E'\n\nPlease select the appropriate non-present attendance status for manager approval. '
      || 'If the employee was actually Present, submit an Attendance Edit Request on the Attendance Board instead (this task will auto-close upon approval).';

    v_metadata := jsonb_build_object(
      'type',                'UNMARKED_ATTENDANCE',
      'employee_id',         v_emp.id,
      'employee_name',       v_emp.full_name,
      'emp_code',            COALESCE(v_emp.emp_code, ''),
      'hub_name',            COALESCE(v_hub_name, 'Unassigned Hub'),
      'shift_date',          v_target_date::text,
      'is_orphan_employee',  v_is_orphan_employee,
      'is_orphan_manager',   false,
      'maker_employee_id',   v_manager_emp_id,
      'maker_user_id',       NULL,
      'maker_name',          NULL,
      'suggested_status',    NULL,
      'maker_note',          NULL,
      'submitted_at',        NULL,
      'edit_request_id',     NULL,
      'checker_employee_id', NULL,
      'checker_user_id',     NULL,
      'checker_name',        NULL,
      'reviewed_at',         NULL,
      'review_note',         NULL
    );

    v_task_id := gen_random_uuid();

    BEGIN
      INSERT INTO public.tasks (
        id, text, vertical_id, stage_id, priority, description,
        hub_id, function, assigned_to, task_board, metadata,
        user_id, created_by, last_updated_by, created_at, updated_at
      )
      VALUES (
        v_task_id,
        'Unmarked Attendance: ' || v_emp.full_name || ' (' || to_char(v_target_date, 'DD Mon') || ')',
        'CHARGING_HUBS', 'BACKLOG', 'High', v_description,
        v_emp.hub_id, 'EMP', v_manager_emp_id, '["Escalations"]'::jsonb, v_metadata,
        v_master_admin_user_id, v_master_admin_user_id, v_master_admin_user_id,
        now(), now()
      );
    EXCEPTION
      WHEN unique_violation THEN
        v_skipped_dup_count := v_skipped_dup_count + 1;
        CONTINUE;
    END;

    IF v_is_orphan_employee THEN
      v_orphan_count := v_orphan_count + 1;
    END IF;

    IF v_manager_emp_id IS NOT NULL THEN
      INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
      VALUES (v_task_id, 'task', 'assignee', v_manager_emp_id, true)
      ON CONFLICT (source_type, source_id, entity_type, entity_id) DO NOTHING;

      v_mgr_key := v_manager_emp_id::text;
      v_mgr_count := COALESCE((v_manager_counts->>v_mgr_key)::integer, 0) + 1;
      v_manager_counts := jsonb_set(v_manager_counts, ARRAY[v_mgr_key], to_jsonb(v_mgr_count));
    ELSE
      v_unassigned_count := v_unassigned_count + 1;
      RAISE WARNING '[rpc_generate_unmarked_attendance_tasks] Task % for employee % created unassigned (no active fallback master_admin employee linked).',
        v_task_id, v_emp.id;
    END IF;

    IF v_emp.hub_id IS NOT NULL THEN
      INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
      VALUES (v_task_id, 'task', 'hub', v_emp.hub_id, true)
      ON CONFLICT (source_type, source_id, entity_type, entity_id) DO NOTHING;
    END IF;

    INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
    VALUES (v_task_id, 'task', 'employee', v_emp.id, true)
    ON CONFLICT (source_type, source_id, entity_type, entity_id) DO NOTHING;

    v_created_count := v_created_count + 1;
  END LOOP;

  PERFORM set_config('app.suppress_task_push', COALESCE(NULLIF(v_prev_suppress_push, ''), 'off'), true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.suppress_task_push', COALESCE(NULLIF(v_prev_suppress_push, ''), 'off'), true);
    RAISE;
  END;

  IF NOT v_dry_run AND v_created_count > 0 THEN
    FOR v_mgr_key, v_mgr_count IN
      SELECT key, value::integer
      FROM jsonb_each_text(v_manager_counts)
    LOOP
      BEGIN
        SELECT up.id INTO v_mgr_user_id
        FROM public.user_profiles up
        WHERE up.employee_id = v_mgr_key::uuid
          AND up.is_active = true
        ORDER BY up.created_at ASC NULLS LAST
        LIMIT 1;

        IF v_mgr_user_id IS NOT NULL THEN
          PERFORM public.trigger_push_notification(
            jsonb_build_object(
              'user_id',     v_mgr_user_id,
              'title',       'Unmarked Attendance Summary',
              'body',        v_mgr_count || ' unmarked attendance ' || CASE WHEN v_mgr_count = 1 THEN 'task' ELSE 'tasks' END
                             || ' for ' || to_char(v_target_date, 'DD Mon') || ' need your review.',
              'type',        'task_assigned',
              'entity_type', 'task'
            )
          );
          v_push_attempted_count := v_push_attempted_count + 1;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING '[rpc_generate_unmarked_attendance_tasks] Non-fatal push summary error for manager %: %', v_mgr_key, SQLERRM;
      END;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'status',                       'ok',
    'dry_run',                      v_dry_run,
    'target_date',                  v_target_date,
    'logical_today_ist',            v_logical_today,
    'hub_filter_count',             COALESCE(cardinality(p_hub_ids), 0),
    'max_tasks_per_run',            p_max_tasks_per_run,
    'max_open_per_employee',        p_max_open_per_employee,
    'eligible_count',               v_eligible_count,
    'created_count',                v_created_count,
    'skipped_duplicate_count',      v_skipped_dup_count,
    'skipped_cap_count',            v_skipped_cap_count,
    'orphan_employee_count',        v_orphan_count,
    'unassigned_task_count',        v_unassigned_count,
    'manager_push_attempted_count', v_push_attempted_count,
    'sample_employees',             CASE WHEN v_dry_run THEN v_sample_employees ELSE '[]'::jsonb END
  );
END;
$$;


-- -------------------------------------------------------------------------
-- SECTION 11B: Update rpc_claim_yesterday_weekoff
-- Preserves 20261201120000 verbatim, plus recognizes open LEAVE_APPLICATION
-- tasks so claiming consecutive week-off never spawns a second open closure
-- task for the same (employee_id, shift_date).
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_claim_yesterday_weekoff(p_target_date date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $$
DECLARE
  v_caller               uuid := auth.uid();
  v_employee_id          uuid;
  v_is_active            boolean;
  v_emp                  public.employees%ROWTYPE;
  v_hub_name             text;
  v_ist_now              timestamp;
  v_logical_today        date;
  v_expected_date        date;
  v_join_date            date;
  v_prev_was_weekoff     boolean;
  v_existing_task_id     uuid;
  v_manager_emp_id       uuid;
  v_is_orphan_employee   boolean := false;
  v_task_id              uuid;
  v_description          text;
  v_metadata             jsonb;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: unauthenticated caller.';
  END IF;

  SELECT employee_id, is_active
  INTO v_employee_id, v_is_active
  FROM public.user_profiles
  WHERE id = v_caller;

  IF v_employee_id IS NULL OR NOT COALESCE(v_is_active, false) THEN
    RAISE EXCEPTION 'Unauthorized: no active employee profile linked to your account.';
  END IF;

  SELECT e.* INTO v_emp
  FROM public.employees e
  JOIN public.employee_status_definitions esd ON esd.code = e.status
  WHERE e.id = v_employee_id
    AND esd.tracks_attendance = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Employee attendance tracking is not active for your current status.';
  END IF;

  IF COALESCE(v_emp.attendance_exempt, false) THEN
    RAISE EXCEPTION 'Attendance-exempt employees cannot claim self-service Week-Off.';
  END IF;

  v_ist_now := now() AT TIME ZONE 'Asia/Kolkata';
  v_logical_today := CASE
    WHEN extract(hour FROM v_ist_now) < 5 THEN v_ist_now::date - 1
    ELSE v_ist_now::date
  END;
  v_expected_date := v_logical_today - 1;

  IF p_target_date IS DISTINCT FROM v_expected_date THEN
    RAISE EXCEPTION 'Self-service Week-Off can only be claimed for the previous shift day (%).', v_expected_date;
  END IF;

  v_join_date := COALESCE(v_emp.hire_date, v_emp.doj);
  IF v_join_date IS NOT NULL AND v_join_date > p_target_date THEN
    RAISE EXCEPTION 'Target date precedes employee joining date.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.daily_attendances
    WHERE employee_id = v_employee_id
      AND shift_date = p_target_date
  ) THEN
    RETURN jsonb_build_object(
      'status', 'already_marked',
      'shift_date', p_target_date
    );
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.daily_attendances
    WHERE employee_id = v_employee_id
      AND shift_date = (p_target_date - 1)
      AND attendance_status = 'week-off'
  ) INTO v_prev_was_weekoff;

  IF NOT v_prev_was_weekoff THEN
    INSERT INTO public.daily_attendances (
      employee_id, shift_date, attendance_status, session_logs_data,
      marked_by, approved_by, marked_source, created_at, updated_at
    )
    VALUES (
      v_employee_id, p_target_date, 'week-off', '[]'::jsonb,
      v_caller, NULL, 'self_weekoff', now(), now()
    )
    ON CONFLICT (employee_id, shift_date) DO NOTHING;

    RETURN jsonb_build_object(
      'status', 'marked',
      'shift_date', p_target_date
    );
  END IF;

  SELECT id INTO v_existing_task_id
  FROM public.tasks
  WHERE (
      (metadata->>'type') IN ('CONSECUTIVE_WEEKOFF_ESCALATION', 'UNMARKED_ATTENDANCE')
      OR (
        (metadata->>'type') = 'LEAVE_APPLICATION'
        AND stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
      )
    )
    AND (metadata->>'employee_id') = v_employee_id::text
    AND (metadata->>'shift_date') = p_target_date::text
  LIMIT 1;

  IF v_existing_task_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'status', 'escalated',
      'task_id', v_existing_task_id,
      'duplicate', true,
      'shift_date', p_target_date
    );
  END IF;

  IF v_emp.hub_id IS NOT NULL THEN
    SELECT name INTO v_hub_name FROM public.hubs WHERE id = v_emp.hub_id;
  END IF;

  IF v_emp.manager_id IS NOT NULL AND v_emp.manager_id <> v_emp.id THEN
    SELECT m.id INTO v_manager_emp_id
    FROM public.employees m
    JOIN public.employee_status_definitions esd_m ON esd_m.code = m.status
    WHERE m.id = v_emp.manager_id
      AND esd_m.can_be_manager = true
      AND EXISTS (
        SELECT 1
        FROM public.user_profiles up_m
        WHERE up_m.employee_id = m.id
          AND up_m.is_active = true
      );
  END IF;

  IF v_manager_emp_id IS NULL THEN
    v_is_orphan_employee := true;
    v_manager_emp_id := public.fn_get_fallback_master_admin_employee(NULL);
  END IF;

  v_description :=
    CASE
      WHEN v_is_orphan_employee THEN
        '⚠️ ORPHAN EMPLOYEE: This employee has no active reporting manager (with app access) assigned in the system.' || E'\n\n'
      ELSE ''
    END
    || v_emp.full_name
    || COALESCE(' (' || NULLIF(trim(v_emp.emp_code), '') || ')', '')
    || ' requested a consecutive Week-Off for ' || to_char(p_target_date, 'DD Mon YYYY')
    || ' (previous day ' || to_char(p_target_date - 1, 'DD Mon YYYY') || ' was already marked Week-Off).'
    || E'\n\nPlease review and mark the appropriate non-present attendance status for manager approval.';

  v_metadata := jsonb_build_object(
    'type',                'CONSECUTIVE_WEEKOFF_ESCALATION',
    'employee_id',         v_emp.id,
    'employee_name',       v_emp.full_name,
    'emp_code',            COALESCE(v_emp.emp_code, ''),
    'hub_name',            COALESCE(v_hub_name, 'Unassigned Hub'),
    'shift_date',          p_target_date::text,
    'is_orphan_employee',  v_is_orphan_employee,
    'is_orphan_manager',   false,
    'maker_employee_id',   v_manager_emp_id,
    'maker_user_id',       NULL,
    'maker_name',          NULL,
    'suggested_status',    NULL,
    'maker_note',          NULL,
    'submitted_at',        NULL,
    'edit_request_id',     NULL,
    'checker_employee_id', NULL,
    'checker_user_id',     NULL,
    'checker_name',        NULL,
    'reviewed_at',         NULL,
    'review_note',         NULL
  );

  v_task_id := gen_random_uuid();

  BEGIN
    INSERT INTO public.tasks (
      id, text, vertical_id, stage_id, priority, description,
      hub_id, function, assigned_to, task_board, metadata,
      user_id, created_by, last_updated_by, created_at, updated_at
    )
    VALUES (
      v_task_id,
      'Consecutive Week-Off: ' || v_emp.full_name || ' (' || to_char(p_target_date, 'DD Mon') || ')',
      'CHARGING_HUBS', 'BACKLOG', 'High', v_description,
      v_emp.hub_id, 'EMP', v_manager_emp_id, '["Escalations"]'::jsonb, v_metadata,
      v_caller, v_caller, v_caller, now(), now()
    );
  EXCEPTION
    WHEN unique_violation THEN
      SELECT id INTO v_existing_task_id
      FROM public.tasks
      WHERE (metadata->>'type') IN ('CONSECUTIVE_WEEKOFF_ESCALATION', 'UNMARKED_ATTENDANCE')
        AND (metadata->>'employee_id') = v_employee_id::text
        AND (metadata->>'shift_date') = p_target_date::text
      LIMIT 1;

      RETURN jsonb_build_object(
        'status', 'escalated',
        'task_id', v_existing_task_id,
        'duplicate', true,
        'shift_date', p_target_date
      );
  END;

  IF v_manager_emp_id IS NOT NULL THEN
    INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
    VALUES (v_task_id, 'task', 'assignee', v_manager_emp_id, true)
    ON CONFLICT (source_type, source_id, entity_type, entity_id) DO NOTHING;
  END IF;

  IF v_emp.hub_id IS NOT NULL THEN
    INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
    VALUES (v_task_id, 'task', 'hub', v_emp.hub_id, true)
    ON CONFLICT (source_type, source_id, entity_type, entity_id) DO NOTHING;
  END IF;

  INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
  VALUES (v_task_id, 'task', 'employee', v_emp.id, true)
  ON CONFLICT (source_type, source_id, entity_type, entity_id) DO NOTHING;

  RETURN jsonb_build_object(
    'status', 'escalated',
    'task_id', v_task_id,
    'is_orphan_employee', v_is_orphan_employee,
    'shift_date', p_target_date
  );
END;
$$;


-- -------------------------------------------------------------------------
-- SECTION 12: Least-Privilege Grants, Evolution Ledger & Schema Reload
-- -------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.func_tasks_protect_attendance_closure() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.func_attendance_edit_requests_create_leave_task() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.func_attendance_edit_requests_sync_leave_task_on_reject() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.func_daily_attendances_auto_close_closure_tasks() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.submit_attendance_edit_requests_batch(uuid, date[], public.attendance_status_enum, public.shift_type_enum, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_attendance_edit_requests_batch(uuid, date[], public.attendance_status_enum, public.shift_type_enum, text, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_submit_attendance_task_choice(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_submit_attendance_task_choice(uuid, text, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_approve_attendance_task(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_approve_attendance_task(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_reject_attendance_task(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_reject_attendance_task(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_generate_unmarked_attendance_tasks(date, uuid[], boolean, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_generate_unmarked_attendance_tasks(date, uuid[], boolean, integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_claim_yesterday_weekoff(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_claim_yesterday_weekoff(date) TO authenticated;

INSERT INTO public.database_evolution_log (migration_name, summary, affected_tables)
VALUES (
  '20261230133500_leave_application_manager_tasks',
  'Added LEAVE_APPLICATION attendance closure task type (CHARGING_HUBS/["Escalations"]) triggered automatically on pending leave requests in attendance_edit_requests, with open-only unique index, multi-day consolidated push, Approval Drawer sync on approve/reject/supersede, Leave Wallet ledger sync in rpc_approve_attendance_task, tamper/RLS parity, and unmarked-attendance open-cap isolation.',
  ARRAY['tasks', 'task_context_links', 'attendance_edit_requests', 'daily_attendances', 'employee_leave_ledgers']
)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
