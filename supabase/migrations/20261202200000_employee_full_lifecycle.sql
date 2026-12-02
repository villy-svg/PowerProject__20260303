-- =========================================================================
-- POWERPROJECT: Employee Full Lifecycle (Pre-Joining, Date of Exit, Rejoiners)
-- Migration: 20261202200000_employee_full_lifecycle.sql
--
-- Skill compliance:
--   database-migration-policy §3 (new timestamped file), §5 (PostgreSQL Kick)
--   rbac-security-system §3 (SET search_path on SECURITY DEFINER)
--
-- Approved Decisions (docs/features/employee_full_lifecycle.md):
--   A1: Option B — Flat exit_date, rejoin_date, rehire_count columns on employees
--       (+ exit_date, rejoin_date on employee_history).
--   A2: Explicit HR/Admin confirmation for Pre-Joining -> Active (no auto-cron).
--   A3: Pre-Joining has allows_login = false (no app login until activated).
--   A4: Backdated exit_date allowed with warning; existing historical attendance
--       rows remain untouched, while any NEW attendance marks after exit_date
--       are blocked at DB and UI levels.
-- =========================================================================

-- -------------------------------------------------------------------------
-- SECTION 1: Seed 'Pre-Joining' in public.employee_status_definitions
-- -------------------------------------------------------------------------
INSERT INTO public.employee_status_definitions (
    code,
    label,
    description,
    allows_login,
    wipes_access_grants,
    tracks_attendance,
    accrues_leave,
    reassigns_reportees,
    can_be_manager,
    can_be_task_assignee,
    badge_variant,
    sort_order,
    is_default_visible,
    is_system
)
VALUES (
    'Pre-Joining',
    'Pre-Joining',
    'Upcoming hire whose joining date is in the future. App login, attendance tracking, leave accrual, and task/manager assignment remain disabled until moved to Active.',
    false,
    false,
    false,
    false,
    false,
    false,
    false,
    'neutral',
    5,
    true,
    true
)
ON CONFLICT (code) DO UPDATE SET
    label                = EXCLUDED.label,
    description          = EXCLUDED.description,
    allows_login         = EXCLUDED.allows_login,
    wipes_access_grants  = EXCLUDED.wipes_access_grants,
    tracks_attendance    = EXCLUDED.tracks_attendance,
    accrues_leave        = EXCLUDED.accrues_leave,
    reassigns_reportees  = EXCLUDED.reassigns_reportees,
    can_be_manager       = EXCLUDED.can_be_manager,
    can_be_task_assignee = EXCLUDED.can_be_task_assignee,
    badge_variant        = EXCLUDED.badge_variant,
    sort_order           = EXCLUDED.sort_order,
    is_default_visible   = EXCLUDED.is_default_visible,
    is_system            = EXCLUDED.is_system;

-- -------------------------------------------------------------------------
-- SECTION 2: Add exit_date, rejoin_date, rehire_count columns
-- -------------------------------------------------------------------------
ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS exit_date    date,
    ADD COLUMN IF NOT EXISTS rejoin_date  date,
    ADD COLUMN IF NOT EXISTS rehire_count integer NOT NULL DEFAULT 0;

ALTER TABLE public.employee_history
    ADD COLUMN IF NOT EXISTS exit_date   date,
    ADD COLUMN IF NOT EXISTS rejoin_date date;

-- -------------------------------------------------------------------------
-- SECTION 3: Upgrade create_employee_status_change_request with exit/rejoin dates
-- Drop old 3-arg signature to prevent PostgREST RPC overload ambiguity.
-- -------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.create_employee_status_change_request(uuid, text, text);

CREATE OR REPLACE FUNCTION public.create_employee_status_change_request(
    p_employee_id   uuid,
    p_target_status text,
    p_reason        text DEFAULT NULL,
    p_exit_date     date DEFAULT NULL,
    p_rejoin_date   date DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
    v_caller         uuid := auth.uid();
    v_caller_profile record;
    v_emp            public.employees%ROWTYPE;
    v_target_def     public.employee_status_definitions%ROWTYPE;
    v_existing_id    uuid;
    v_assignee_ids   uuid[];
    v_assignee_id    uuid;
    v_payload        jsonb;
    v_task_id        uuid;
    v_task_text      text;
    v_clean_reason   text := NULLIF(trim(COALESCE(p_reason, '')), '');
    v_today_ist      date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
    v_exit_date      date := NULL;
    v_rejoin_date    date := NULL;
    v_start_date     date := NULL;
BEGIN
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: unauthenticated caller.';
    END IF;

    SELECT id, name, email, employee_id, is_active
    INTO   v_caller_profile
    FROM   public.user_profiles
    WHERE  id = v_caller;

    IF NOT FOUND OR COALESCE(v_caller_profile.is_active, false) = false THEN
        RAISE EXCEPTION 'Unauthorized: inactive user profile.';
    END IF;

    IF NOT public.is_master_admin()
       AND public.get_user_permission_level('EMPLOYEES') NOT IN ('editor', 'admin') THEN
        RAISE EXCEPTION 'Unauthorized: only Master Admins or Employees Editors/Admins can request employee status changes.';
    END IF;

    SELECT * INTO v_emp FROM public.employees WHERE id = p_employee_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Employee not found.';
    END IF;

    SELECT * INTO v_target_def
    FROM   public.employee_status_definitions
    WHERE  code = p_target_status;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Unsupported target employee status: %', COALESCE(p_target_status, '<null>');
    END IF;

    IF v_emp.status = p_target_status THEN
        RAISE EXCEPTION 'Employee is already in status "%".', p_target_status;
    END IF;

    -- Validate lifecycle dates
    v_start_date := COALESCE(v_emp.rejoin_date, v_emp.hire_date, v_emp.doj);

    IF p_target_status = 'Inactive' THEN
        v_exit_date := COALESCE(p_exit_date, v_today_ist);
        IF v_start_date IS NOT NULL AND v_exit_date < v_start_date THEN
            RAISE EXCEPTION 'Date of exit (%) cannot be earlier than joining/rejoining date (%).',
                v_exit_date, v_start_date;
        END IF;
    ELSIF v_emp.status = 'Inactive' THEN
        v_rejoin_date := COALESCE(p_rejoin_date, v_today_ist);
        IF v_emp.exit_date IS NOT NULL AND v_rejoin_date < v_emp.exit_date THEN
            RAISE EXCEPTION 'Rejoining date (%) cannot be earlier than previous date of exit (%).',
                v_rejoin_date, v_emp.exit_date;
        END IF;
    END IF;

    -- Deduplicate across ALL open status-change & legacy deactivation requests for this employee
    SELECT t.id INTO v_existing_id
    FROM   public.tasks t
    WHERE  t.stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
      AND  t.description LIKE '%"employeeId":"' || p_employee_id::text || '"%'
      AND  (
               t.description LIKE '%"type":"EMPLOYEE_STATUS_CHANGE"%'
               OR t.description LIKE '%"type":"EMPLOYEE_DEACTIVATION"%'
           )
    LIMIT  1;

    IF v_existing_id IS NOT NULL THEN
        RETURN jsonb_build_object('status', 'duplicate', 'task_id', v_existing_id);
    END IF;

    -- Resolve approver employee_ids: active master_admin/master_editor + EMPLOYEES editor/admin, excluding caller
    SELECT array_agg(DISTINCT up.employee_id)
    INTO   v_assignee_ids
    FROM   public.user_profiles up
    WHERE  up.is_active = true
      AND  up.employee_id IS NOT NULL
      AND  up.id <> v_caller
      AND  (
             up.role_id IN ('master_admin', 'master_editor')
             OR EXISTS (
                 SELECT 1 FROM public.vertical_access va
                 WHERE  va.user_id = up.id
                   AND  UPPER(va.vertical_id) = 'EMPLOYEES'
                   AND  va.access_level IN ('editor', 'admin')
             )
           );

    IF v_assignee_ids IS NULL OR array_length(v_assignee_ids, 1) IS NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.user_profiles up
            WHERE  up.is_active = true
              AND  up.id <> v_caller
              AND  up.role_id IN ('master_admin', 'master_editor')
        ) THEN
            RAISE EXCEPTION 'No approvers are currently available for this request. Please contact support.';
        END IF;
    END IF;

    v_payload := jsonb_build_object(
        'type',            'EMPLOYEE_STATUS_CHANGE',
        'employeeId',      v_emp.id,
        'employeeName',    v_emp.full_name,
        'fromStatus',      v_emp.status,
        'targetStatus',    p_target_status,
        'reason',          v_clean_reason,
        'exitDate',        CASE WHEN v_exit_date IS NOT NULL THEN to_char(v_exit_date, 'YYYY-MM-DD') ELSE NULL END,
        'rejoinDate',      CASE WHEN v_rejoin_date IS NOT NULL THEN to_char(v_rejoin_date, 'YYYY-MM-DD') ELSE NULL END,
        'requestedBy',     v_caller,
        'requestedByName', COALESCE(NULLIF(trim(v_caller_profile.name), ''), v_caller_profile.email, 'User')
    );

    v_task_text := 'Status Change Request: ' || v_emp.full_name || ' (' || v_emp.status || ' -> ' || p_target_status || ')';
    v_task_id   := gen_random_uuid();

    INSERT INTO public.tasks (
        id, text, vertical_id, stage_id, priority, description,
        hub_id, function, assigned_to, task_board, metadata,
        user_id, created_by, last_updated_by, created_at, updated_at
    )
    VALUES (
        v_task_id,
        v_task_text,
        'CHARGING_HUBS',
        'REVIEW',
        'High',
        v_payload::text,
        v_emp.hub_id,
        'EMP',
        CASE WHEN v_assignee_ids IS NOT NULL AND array_length(v_assignee_ids, 1) > 0 THEN v_assignee_ids[1] ELSE NULL END,
        '["Escalations"]'::jsonb,
        '{}'::jsonb,
        v_caller,
        v_caller,
        v_caller,
        now(),
        now()
    );

    IF v_assignee_ids IS NOT NULL AND array_length(v_assignee_ids, 1) > 0 THEN
        FOREACH v_assignee_id IN ARRAY v_assignee_ids LOOP
            INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
            VALUES (v_task_id, 'task', 'assignee', v_assignee_id, true)
            ON CONFLICT (source_type, source_id, entity_type, entity_id) DO NOTHING;
        END LOOP;
    END IF;

    IF v_emp.hub_id IS NOT NULL THEN
        INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
        VALUES (v_task_id, 'task', 'hub', v_emp.hub_id, true)
        ON CONFLICT (source_type, source_id, entity_type, entity_id) DO NOTHING;
    END IF;

    INSERT INTO public.task_context_links (source_id, source_type, entity_type, entity_id, is_active)
    VALUES (v_task_id, 'task', 'employee', v_emp.id, true)
    ON CONFLICT (source_type, source_id, entity_type, entity_id) DO NOTHING;

    RETURN jsonb_build_object('status', 'created', 'task_id', v_task_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.create_employee_status_change_request(uuid, text, text, date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_employee_status_change_request(uuid, text, text, date, date) TO authenticated;

-- -------------------------------------------------------------------------
-- SECTION 4: Atomic direct status change RPC for Master Admins
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_employee_status_change_direct(
    p_employee_id   uuid,
    p_target_status text,
    p_reason        text DEFAULT NULL,
    p_exit_date     date DEFAULT NULL,
    p_rejoin_date   date DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
    v_caller         uuid := auth.uid();
    v_caller_active  boolean;
    v_emp            public.employees%ROWTYPE;
    v_dest           public.employee_status_definitions%ROWTYPE;
    v_target_user    record;
    v_reassigned     integer := 0;
    v_today_ist      date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
    v_start_date     date := NULL;
    v_new_exit_date  date;
    v_new_rejoin     date;
    v_new_rehire_cnt integer;
    v_clean_reason   text := NULLIF(trim(COALESCE(p_reason, '')), '');
BEGIN
    SELECT is_active INTO v_caller_active
    FROM   public.user_profiles WHERE id = v_caller;

    IF v_caller IS NULL OR COALESCE(v_caller_active, false) = false THEN
        RAISE EXCEPTION 'Unauthorized: inactive or unauthenticated caller.';
    END IF;

    IF NOT public.is_master_admin() THEN
        RAISE EXCEPTION 'Unauthorized: only Master Admins can apply employee status changes directly.';
    END IF;

    SELECT * INTO v_emp FROM public.employees WHERE id = p_employee_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Employee not found.';
    END IF;

    SELECT * INTO v_dest
    FROM   public.employee_status_definitions
    WHERE  code = p_target_status;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Unsupported target employee status: %', COALESCE(p_target_status, '<null>');
    END IF;

    IF v_emp.status = p_target_status THEN
        RETURN jsonb_build_object(
            'ok', true,
            'already_in_status', true,
            'status', p_target_status
        );
    END IF;

    v_start_date     := COALESCE(v_emp.rejoin_date, v_emp.hire_date, v_emp.doj);
    v_new_exit_date  := v_emp.exit_date;
    v_new_rejoin     := v_emp.rejoin_date;
    v_new_rehire_cnt := COALESCE(v_emp.rehire_count, 0);

    IF p_target_status = 'Inactive' THEN
        v_new_exit_date := COALESCE(p_exit_date, v_today_ist);
        IF v_start_date IS NOT NULL AND v_new_exit_date < v_start_date THEN
            RAISE EXCEPTION 'Date of exit (%) cannot be earlier than joining/rejoining date (%).',
                v_new_exit_date, v_start_date;
        END IF;
    ELSIF v_emp.status = 'Inactive' THEN
        v_new_rejoin := COALESCE(p_rejoin_date, v_today_ist);
        IF v_emp.exit_date IS NOT NULL AND v_new_rejoin < v_emp.exit_date THEN
            RAISE EXCEPTION 'Rejoining date (%) cannot be earlier than previous date of exit (%).',
                v_new_rejoin, v_emp.exit_date;
        END IF;
        v_new_exit_date  := NULL;
        v_new_rehire_cnt := v_new_rehire_cnt + 1;
    END IF;

    IF v_dest.reassigns_reportees THEN
        UPDATE public.employees
        SET    manager_id = v_emp.manager_id,
               updated_at = now()
        WHERE  manager_id = p_employee_id;
        GET DIAGNOSTICS v_reassigned = ROW_COUNT;
    END IF;

    PERFORM set_config('app.employee_status_change', 'on', true);
    IF v_dest.wipes_access_grants THEN
        PERFORM set_config('app.employee_deactivation', 'on', true);
    END IF;

    UPDATE public.employees
    SET    status       = p_target_status,
           exit_date    = v_new_exit_date,
           rejoin_date  = v_new_rejoin,
           rehire_count = v_new_rehire_cnt,
           updated_at   = now()
    WHERE  id = p_employee_id;

    PERFORM set_config('app.employee_status_change', 'off', true);
    IF v_dest.wipes_access_grants THEN
        PERFORM set_config('app.employee_deactivation', 'off', true);
    END IF;

    SELECT id INTO v_target_user
    FROM   public.user_profiles
    WHERE  employee_id = p_employee_id
    LIMIT  1;

    INSERT INTO public.employee_history (
        employee_id, full_name, email, phone, gender, dob, hub_id, role_id,
        department_id, emp_code, badge_id, status, hire_date, exit_date, rejoin_date,
        account_number, ifsc_code, account_name, pan_number,
        changed_by, change_type
    )
    VALUES (
        v_emp.id, v_emp.full_name, v_emp.email, v_emp.phone, v_emp.gender, v_emp.dob,
        v_emp.hub_id, v_emp.role_id, v_emp.department_id, v_emp.emp_code, v_emp.badge_id,
        p_target_status, v_emp.hire_date, v_new_exit_date, v_new_rejoin,
        v_emp.account_number, v_emp.ifsc_code, v_emp.account_name, v_emp.pan_number,
        v_caller::text,
        CASE
            WHEN p_target_status = 'Inactive' THEN 'STATUS_DEACTIVATED_DIRECT'
            WHEN v_emp.status = 'Inactive' THEN 'EMPLOYEE_REHIRED_DIRECT'
            ELSE 'STATUS_CHANGE_DIRECT'
        END
    );

    INSERT INTO public.security_audit_logs (actor_id, target_id, action, old_payload, new_payload)
    VALUES (
        v_caller,
        v_target_user.id,
        'EMPLOYEE_STATUS_CHANGE_DIRECT',
        jsonb_build_object(
            'employee_id',  p_employee_id,
            'status',       v_emp.status,
            'exit_date',    v_emp.exit_date,
            'rejoin_date',  v_emp.rejoin_date,
            'rehire_count', COALESCE(v_emp.rehire_count, 0)
        ),
        jsonb_build_object(
            'status',               p_target_status,
            'exit_date',            v_new_exit_date,
            'rejoin_date',          v_new_rejoin,
            'rehire_count',         v_new_rehire_cnt,
            'reason',               v_clean_reason,
            'reportees_reassigned', v_reassigned
        )
    );

    RETURN jsonb_build_object(
        'ok',                   true,
        'from_status',          v_emp.status,
        'target_status',        p_target_status,
        'exit_date',            v_new_exit_date,
        'rejoin_date',          v_new_rejoin,
        'rehire_count',         v_new_rehire_cnt,
        'reportees_reassigned', v_reassigned
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.apply_employee_status_change_direct(uuid, text, text, date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_employee_status_change_direct(uuid, text, text, date, date) TO authenticated;

-- -------------------------------------------------------------------------
-- SECTION 5: Upgrade approve_employee_status_change to persist exit/rejoin dates
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_employee_status_change(p_task_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
    v_caller         uuid := auth.uid();
    v_is_master      boolean;
    v_caller_active  boolean;
    v_task           record;
    v_payload        jsonb;
    v_req_type       text;
    v_emp_id         uuid;
    v_from_status    text;
    v_target_status  text;
    v_emp            public.employees%ROWTYPE;
    v_dest           public.employee_status_definitions%ROWTYPE;
    v_target_user    record;
    v_reassigned     integer := 0;
    v_today_ist      date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
    v_payload_exit   date := NULL;
    v_payload_rejoin date := NULL;
    v_new_exit_date  date;
    v_new_rejoin     date;
    v_new_rehire_cnt integer;
    v_start_date     date := NULL;
BEGIN
    SELECT is_active INTO v_caller_active
    FROM   public.user_profiles WHERE id = v_caller;

    IF v_caller IS NULL OR COALESCE(v_caller_active, false) = false THEN
        RAISE EXCEPTION 'Unauthorized: inactive or unauthenticated caller.';
    END IF;

    v_is_master := public.is_master_admin();

    IF NOT v_is_master
       AND public.get_user_permission_level('EMPLOYEES') NOT IN ('editor', 'admin') THEN
        RAISE EXCEPTION 'Unauthorized: only Master Admins or Employees Editors can approve status changes.';
    END IF;

    SELECT id, description, stage_id, created_by, parent_task_id
    INTO   v_task
    FROM   public.tasks
    WHERE  id = p_task_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Status change request not found.';
    END IF;

    IF v_task.stage_id IN ('COMPLETED', 'DEPRIORITIZED') THEN
        RAISE EXCEPTION 'This request has already been %.',
            CASE WHEN v_task.stage_id = 'COMPLETED' THEN 'approved' ELSE 'rejected' END;
    END IF;

    BEGIN
        v_payload := v_task.description::jsonb;
    EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'Invalid status change request payload.';
    END;

    v_req_type := COALESCE(v_payload->>'type', '');
    IF v_req_type NOT IN ('EMPLOYEE_STATUS_CHANGE', 'EMPLOYEE_DEACTIVATION') THEN
        RAISE EXCEPTION 'Task is not an employee status change request.';
    END IF;

    BEGIN
        v_emp_id := (v_payload->>'employeeId')::uuid;
    EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'Invalid employee reference in request.';
    END;

    v_from_status   := NULLIF(trim(COALESCE(v_payload->>'fromStatus', '')), '');
    v_target_status := CASE
        WHEN v_req_type = 'EMPLOYEE_DEACTIVATION' THEN 'Inactive'
        ELSE NULLIF(trim(COALESCE(v_payload->>'targetStatus', '')), '')
    END;

    BEGIN
        IF NULLIF(trim(COALESCE(v_payload->>'exitDate', '')), '') IS NOT NULL THEN
            v_payload_exit := (v_payload->>'exitDate')::date;
        END IF;
        IF NULLIF(trim(COALESCE(v_payload->>'rejoinDate', '')), '') IS NOT NULL THEN
            v_payload_rejoin := (v_payload->>'rejoinDate')::date;
        END IF;
    EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'Invalid lifecycle date format in status change request.';
    END;

    SELECT * INTO v_dest
    FROM   public.employee_status_definitions
    WHERE  code = v_target_status;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Unsupported target status "%" in request.', COALESCE(v_target_status, '<null>');
    END IF;

    IF NOT v_is_master
       AND (
           v_task.created_by IS NOT DISTINCT FROM v_caller
           OR COALESCE(v_payload->>'requestedBy', '') = v_caller::text
       ) THEN
        RAISE EXCEPTION 'You cannot approve your own status change request.';
    END IF;

    SELECT * INTO v_emp FROM public.employees WHERE id = v_emp_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Employee no longer exists.';
    END IF;

    IF v_emp.status = v_target_status THEN
        UPDATE public.tasks
        SET    stage_id = 'COMPLETED', last_updated_by = v_caller, updated_at = now()
        WHERE  id = p_task_id
           OR  parent_task_id = p_task_id
           OR  (v_task.parent_task_id IS NOT NULL AND id = v_task.parent_task_id);
        RETURN jsonb_build_object(
            'ok', true,
            'already_in_status', true,
            'already_inactive', (v_target_status = 'Inactive'),
            'status', v_target_status
        );
    END IF;

    IF v_from_status IS NOT NULL AND v_emp.status IS DISTINCT FROM v_from_status THEN
        RAISE EXCEPTION 'Employee status has changed since this request was created (currently "%", expected "%"). Please reject this stale request and raise a new one.',
            v_emp.status, v_from_status;
    END IF;

    SELECT id, role_id INTO v_target_user
    FROM   public.user_profiles
    WHERE  employee_id = v_emp_id
    LIMIT  1;

    IF NOT v_is_master THEN
        IF v_target_user.id IS NOT NULL AND v_target_user.id = v_caller THEN
            RAISE EXCEPTION 'You cannot approve a status change on your own employee record.';
        END IF;

        IF v_target_user.role_id LIKE 'master\_%' THEN
            RAISE EXCEPTION 'Only a Master Admin can approve changing the status of an employee linked to a master-level account.';
        END IF;
    END IF;

    -- Resolve lifecycle dates atomically
    v_start_date     := COALESCE(v_emp.rejoin_date, v_emp.hire_date, v_emp.doj);
    v_new_exit_date  := v_emp.exit_date;
    v_new_rejoin     := v_emp.rejoin_date;
    v_new_rehire_cnt := COALESCE(v_emp.rehire_count, 0);

    IF v_target_status = 'Inactive' THEN
        v_new_exit_date := COALESCE(v_payload_exit, v_today_ist);
        IF v_start_date IS NOT NULL AND v_new_exit_date < v_start_date THEN
            RAISE EXCEPTION 'Date of exit (%) cannot be earlier than joining/rejoining date (%).',
                v_new_exit_date, v_start_date;
        END IF;
    ELSIF v_emp.status = 'Inactive' THEN
        v_new_rejoin := COALESCE(v_payload_rejoin, v_today_ist);
        IF v_emp.exit_date IS NOT NULL AND v_new_rejoin < v_emp.exit_date THEN
            RAISE EXCEPTION 'Rejoining date (%) cannot be earlier than previous date of exit (%).',
                v_new_rejoin, v_emp.exit_date;
        END IF;
        v_new_exit_date  := NULL;
        v_new_rehire_cnt := v_new_rehire_cnt + 1;
    END IF;

    IF v_dest.reassigns_reportees THEN
        UPDATE public.employees
        SET    manager_id = v_emp.manager_id,
               updated_at = now()
        WHERE  manager_id = v_emp_id;
        GET DIAGNOSTICS v_reassigned = ROW_COUNT;
    END IF;

    PERFORM set_config('app.employee_status_change', 'on', true);
    IF v_dest.wipes_access_grants THEN
        PERFORM set_config('app.employee_deactivation', 'on', true);
    END IF;

    UPDATE public.employees
    SET    status       = v_target_status,
           exit_date    = v_new_exit_date,
           rejoin_date  = v_new_rejoin,
           rehire_count = v_new_rehire_cnt,
           updated_at   = now()
    WHERE  id = v_emp_id;

    PERFORM set_config('app.employee_status_change', 'off', true);
    IF v_dest.wipes_access_grants THEN
        PERFORM set_config('app.employee_deactivation', 'off', true);
    END IF;

    UPDATE public.tasks
    SET    stage_id        = 'COMPLETED',
           last_updated_by = v_caller,
           updated_at      = now()
    WHERE  id = p_task_id
       OR  parent_task_id = p_task_id
       OR  (v_task.parent_task_id IS NOT NULL AND id = v_task.parent_task_id);

    INSERT INTO public.employee_history (
        employee_id, full_name, email, phone, gender, dob, hub_id, role_id,
        department_id, emp_code, badge_id, status, hire_date, exit_date, rejoin_date,
        account_number, ifsc_code, account_name, pan_number,
        changed_by, change_type
    )
    VALUES (
        v_emp.id, v_emp.full_name, v_emp.email, v_emp.phone, v_emp.gender, v_emp.dob,
        v_emp.hub_id, v_emp.role_id, v_emp.department_id, v_emp.emp_code, v_emp.badge_id,
        v_target_status, v_emp.hire_date, v_new_exit_date, v_new_rejoin,
        v_emp.account_number, v_emp.ifsc_code, v_emp.account_name, v_emp.pan_number,
        v_caller::text,
        CASE
            WHEN v_req_type = 'EMPLOYEE_DEACTIVATION' THEN 'DEACTIVATION_APPROVED'
            WHEN v_emp.status = 'Inactive' THEN 'EMPLOYEE_REHIRED_APPROVED'
            ELSE 'STATUS_CHANGE_APPROVED'
        END
    );

    INSERT INTO public.security_audit_logs (actor_id, target_id, action, old_payload, new_payload)
    VALUES (
        v_caller,
        v_target_user.id,
        CASE WHEN v_req_type = 'EMPLOYEE_DEACTIVATION' THEN 'EMPLOYEE_DEACTIVATION_APPROVED' ELSE 'EMPLOYEE_STATUS_CHANGE_APPROVED' END,
        jsonb_build_object(
            'employee_id',  v_emp_id,
            'status',       v_emp.status,
            'exit_date',    v_emp.exit_date,
            'rejoin_date',  v_emp.rejoin_date,
            'task_id',      p_task_id,
            'requested_by', v_task.created_by
        ),
        jsonb_build_object(
            'status',               v_target_status,
            'exit_date',            v_new_exit_date,
            'rejoin_date',          v_new_rejoin,
            'rehire_count',         v_new_rehire_cnt,
            'reportees_reassigned', v_reassigned
        )
    );

    RETURN jsonb_build_object(
        'ok',                   true,
        'from_status',          v_emp.status,
        'target_status',        v_target_status,
        'exit_date',            v_new_exit_date,
        'rejoin_date',          v_new_rejoin,
        'rehire_count',         v_new_rehire_cnt,
        'reportees_reassigned', v_reassigned
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.approve_employee_status_change(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_employee_status_change(uuid) TO authenticated;

-- -------------------------------------------------------------------------
-- SECTION 6: Upgrade attendance date guard to enforce BOTH join & exit bounds
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.func_guard_attendance_joining_date()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_join_date    date;
  v_exit_date    date;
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

  SELECT COALESCE(e.hire_date, e.doj), e.exit_date
  INTO   v_join_date, v_exit_date
  FROM   public.employees e
  WHERE  e.id = NEW.employee_id;

  IF v_join_date IS NOT NULL AND NEW.shift_date < v_join_date THEN
    RAISE EXCEPTION 'Cannot mark attendance before employee joining date (%).', v_join_date
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_exit_date IS NOT NULL AND NEW.shift_date > v_exit_date THEN
    RAISE EXCEPTION 'Cannot mark attendance after employee exit date (%).', v_exit_date
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$function$;

-- -------------------------------------------------------------------------
-- SECTION 7: Rejoiner Detection RPC (phone / email / PAN lookup)
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_find_matching_employees(
    p_phone text DEFAULT NULL,
    p_email text DEFAULT NULL,
    p_pan   text DEFAULT NULL
)
 RETURNS TABLE (
    id            uuid,
    full_name     text,
    emp_code      varchar,
    status        text,
    phone         text,
    email         text,
    pan_number    varchar,
    hire_date     date,
    exit_date     date,
    rejoin_date   date,
    rehire_count  integer,
    match_reasons text[]
 )
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
    v_caller       uuid := auth.uid();
    v_caller_ok    boolean;
    v_phone_digits text;
    v_clean_email  text;
    v_clean_pan    text;
BEGIN
    SELECT is_active INTO v_caller_ok
    FROM   public.user_profiles WHERE user_profiles.id = v_caller;

    IF v_caller IS NULL OR COALESCE(v_caller_ok, false) = false THEN
        RAISE EXCEPTION 'Unauthorized: inactive or unauthenticated caller.';
    END IF;

    IF NOT public.is_master_admin()
       AND public.get_user_permission_level('EMPLOYEES') NOT IN ('editor', 'admin') THEN
        RAISE EXCEPTION 'Unauthorized: only Master Admins or Employees Editors/Admins can run rejoiner lookup.';
    END IF;

    v_phone_digits := right(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), 10);
    IF length(v_phone_digits) < 10 THEN
        v_phone_digits := NULL;
    END IF;

    v_clean_email := NULLIF(lower(trim(COALESCE(p_email, ''))), '');
    v_clean_pan   := NULLIF(upper(trim(COALESCE(p_pan, ''))), '');
    IF v_clean_pan IS NOT NULL AND length(v_clean_pan) < 10 THEN
        v_clean_pan := NULL;
    END IF;

    IF v_phone_digits IS NULL AND v_clean_email IS NULL AND v_clean_pan IS NULL THEN
        RETURN;
    END IF;

    RETURN QUERY
    SELECT
        e.id,
        e.full_name,
        e.emp_code,
        e.status,
        e.phone,
        e.email,
        e.pan_number,
        e.hire_date,
        e.exit_date,
        e.rejoin_date,
        COALESCE(e.rehire_count, 0) AS rehire_count,
        array_remove(ARRAY[
            CASE WHEN v_phone_digits IS NOT NULL
                  AND right(regexp_replace(COALESCE(e.phone, ''), '\D', '', 'g'), 10) = v_phone_digits
                 THEN 'Phone' ELSE NULL END,
            CASE WHEN v_clean_email IS NOT NULL
                  AND lower(trim(COALESCE(e.email, ''))) = v_clean_email
                 THEN 'Email' ELSE NULL END,
            CASE WHEN v_clean_pan IS NOT NULL
                  AND upper(trim(COALESCE(e.pan_number, ''))) = v_clean_pan
                 THEN 'PAN' ELSE NULL END
        ], NULL) AS match_reasons
    FROM public.employees e
    WHERE
        (v_phone_digits IS NOT NULL AND right(regexp_replace(COALESCE(e.phone, ''), '\D', '', 'g'), 10) = v_phone_digits)
        OR (v_clean_email IS NOT NULL AND lower(trim(COALESCE(e.email, ''))) = v_clean_email)
        OR (v_clean_pan IS NOT NULL AND upper(trim(COALESCE(e.pan_number, ''))) = v_clean_pan)
    ORDER BY
        CASE WHEN e.status = 'Inactive' THEN 0 ELSE 1 END,
        e.updated_at DESC
    LIMIT 5;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_find_matching_employees(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_find_matching_employees(text, text, text) TO authenticated;

-- -------------------------------------------------------------------------
-- SECTION 8: Post-exit attendance count helper (for backdated exit warnings)
-- -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_count_post_exit_attendance(
    p_employee_id uuid,
    p_exit_date   date
)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
    v_caller    uuid := auth.uid();
    v_caller_ok boolean;
    v_cnt       integer := 0;
BEGIN
    SELECT is_active INTO v_caller_ok
    FROM   public.user_profiles WHERE id = v_caller;

    IF v_caller IS NULL OR COALESCE(v_caller_ok, false) = false THEN
        RAISE EXCEPTION 'Unauthorized: inactive or unauthenticated caller.';
    END IF;

    IF NOT public.is_master_admin()
       AND public.get_user_permission_level('EMPLOYEES') NOT IN ('editor', 'admin') THEN
        RAISE EXCEPTION 'Unauthorized.';
    END IF;

    IF p_employee_id IS NULL OR p_exit_date IS NULL THEN
        RETURN 0;
    END IF;

    SELECT COUNT(*)::integer
    INTO   v_cnt
    FROM   public.daily_attendances da
    WHERE  da.employee_id = p_employee_id
      AND  da.shift_date > p_exit_date;

    RETURN COALESCE(v_cnt, 0);
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_count_post_exit_attendance(uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_count_post_exit_attendance(uuid, date) TO authenticated;

NOTIFY pgrst, 'reload schema';
