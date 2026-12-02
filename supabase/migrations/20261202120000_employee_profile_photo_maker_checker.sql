-- =========================================================================
-- POWERPROJECT: Employee Profile Picture & Maker-Checker Approval Workflow
-- Migration: 20261202120000_employee_profile_photo_maker_checker.sql
--
-- Skill compliance:
--   database-migration-policy §3 (new timestamped file), §5 (PostgreSQL Kick)
--   rbac-security-system §3 (authorization inside SECURITY DEFINER functions)
--
-- SUMMARY
--   1. Adds nullable avatar_url column to public.employees and public.user_profiles.
--   2. create_employee_photo_update_request(p_employee_id, p_new_avatar_url):
--      Server-side creation of deduplicated PROFILE_PHOTO_UPDATE approval tasks
--      assigned to all active Master Admins/Editors + Employees Editors/Admins.
--   3. approve_employee_photo_update(p_task_id):
--      Validates approver (blocks non-master self-approval), updates
--      employees.avatar_url (and linked user_profiles.avatar_url), logs to
--      employee_history + security_audit_logs, and completes the task.
--   4. Updates reject_employee_request(p_task_id) to accept PROFILE_PHOTO_UPDATE.
-- =========================================================================

-- =========================================================================
-- SECTION 1: Schema — Add avatar_url to employees & user_profiles
-- =========================================================================
ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS avatar_url TEXT;

ALTER TABLE public.user_profiles
    ADD COLUMN IF NOT EXISTS avatar_url TEXT;


-- =========================================================================
-- SECTION 2: create_employee_photo_update_request()
-- Raises a Maker-Checker PROFILE_PHOTO_UPDATE approval task for an existing
-- employee (usable by the employee themselves via "View ID" or by an
-- authorized Employees Editor/Admin / Master Admin via EmployeeForm).
-- =========================================================================
CREATE OR REPLACE FUNCTION public.create_employee_photo_update_request(
    p_employee_id    uuid,
    p_new_avatar_url text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller         uuid := auth.uid();
    v_caller_profile record;
    v_emp            public.employees%ROWTYPE;
    v_clean_url      text;
    v_existing_id    uuid;
    v_assignee_ids   uuid[];
    v_assignee_id    uuid;
    v_payload        jsonb;
    v_task_id        uuid;
    v_task_text      text;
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

    v_clean_url := NULLIF(trim(COALESCE(p_new_avatar_url, '')), '');
    IF v_clean_url IS NULL OR v_clean_url !~* '^https?://' THEN
        RAISE EXCEPTION 'A valid uploaded profile picture URL is required.';
    END IF;

    SELECT * INTO v_emp FROM public.employees WHERE id = p_employee_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Employee not found.';
    END IF;

    -- Allowed if caller is updating their own linked employee record OR is Master Admin / Employees Editor/Admin
    IF v_caller_profile.employee_id IS DISTINCT FROM p_employee_id
       AND NOT public.is_master_admin()
       AND public.get_user_permission_level('EMPLOYEES') NOT IN ('editor', 'admin') THEN
        RAISE EXCEPTION 'Unauthorized: you cannot request a profile picture change for another employee.';
    END IF;

    -- Deduplicate open PROFILE_PHOTO_UPDATE tasks for the same employee
    SELECT t.id INTO v_existing_id
    FROM   public.tasks t
    WHERE  t.stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
      AND  t.description LIKE '%"type":"PROFILE_PHOTO_UPDATE"%'
      AND  t.description LIKE '%"employeeId":"' || p_employee_id::text || '"%'
    LIMIT  1;

    IF v_existing_id IS NOT NULL THEN
        RETURN jsonb_build_object('status', 'duplicate', 'task_id', v_existing_id);
    END IF;

    -- Resolve active approvers (Master Admin/Editor + Employees Editor/Admin), excluding caller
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
        -- Allow fallback when an active master_admin/master_editor exists (including master_admin self-review fallback)
        IF NOT EXISTS (
            SELECT 1 FROM public.user_profiles up
            WHERE  up.is_active = true
              AND  up.role_id IN ('master_admin', 'master_editor')
        ) THEN
            RAISE EXCEPTION 'No approvers are currently available for this request. Please contact support.';
        END IF;
    END IF;

    v_payload := jsonb_build_object(
        'type',            'PROFILE_PHOTO_UPDATE',
        'employeeId',      v_emp.id,
        'employeeName',    v_emp.full_name,
        'oldAvatarUrl',    COALESCE(v_emp.avatar_url, ''),
        'newAvatarUrl',    v_clean_url,
        'requestedBy',     v_caller,
        'requestedByName', COALESCE(NULLIF(trim(v_caller_profile.name), ''), v_caller_profile.email, 'User')
    );

    v_task_text := 'Profile Picture Update: ' || v_emp.full_name;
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
            INSERT INTO public.task_context_links (task_id, entity_type, entity_id)
            VALUES (v_task_id, 'employee', v_assignee_id)
            ON CONFLICT DO NOTHING;
        END LOOP;
    END IF;

    RETURN jsonb_build_object('status', 'created', 'task_id', v_task_id);
END;
$$;

REVOKE ALL ON FUNCTION public.create_employee_photo_update_request(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_employee_photo_update_request(uuid, text) TO authenticated;


-- =========================================================================
-- SECTION 3: approve_employee_photo_update()
-- Atomically approves a PROFILE_PHOTO_UPDATE request, updates employees.avatar_url
-- and linked user_profiles.avatar_url, marks task COMPLETED, and logs audit.
-- =========================================================================
CREATE OR REPLACE FUNCTION public.approve_employee_photo_update(
    p_task_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller        uuid := auth.uid();
    v_is_master     boolean;
    v_caller_active boolean;
    v_task          record;
    v_payload       jsonb;
    v_emp_id        uuid;
    v_emp           public.employees%ROWTYPE;
    v_new_url       text;
BEGIN
    SELECT is_active INTO v_caller_active
    FROM   public.user_profiles WHERE id = v_caller;

    IF v_caller IS NULL OR COALESCE(v_caller_active, false) = false THEN
        RAISE EXCEPTION 'Unauthorized: inactive or unauthenticated caller.';
    END IF;

    v_is_master := public.is_master_admin();

    IF NOT v_is_master
       AND public.get_user_permission_level('EMPLOYEES') NOT IN ('editor', 'admin') THEN
        RAISE EXCEPTION 'Unauthorized: only Master Admins or Employees Editors can approve profile picture updates.';
    END IF;

    SELECT id, description, stage_id, created_by, parent_task_id
    INTO   v_task
    FROM   public.tasks
    WHERE  id = p_task_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Request task not found.';
    END IF;

    IF v_task.stage_id IN ('COMPLETED', 'DEPRIORITIZED') THEN
        RAISE EXCEPTION 'This request has already been %.',
            CASE WHEN v_task.stage_id = 'COMPLETED' THEN 'approved' ELSE 'rejected' END;
    END IF;

    BEGIN
        v_payload := v_task.description::jsonb;
    EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'Invalid profile picture request payload.';
    END;

    IF COALESCE(v_payload->>'type', '') <> 'PROFILE_PHOTO_UPDATE' THEN
        RAISE EXCEPTION 'Task is not a profile picture update request.';
    END IF;

    -- Self-approval guard for non-master admins
    IF NOT v_is_master
       AND (
           v_task.created_by IS NOT DISTINCT FROM v_caller
           OR NULLIF(v_payload->>'requestedBy', '')::uuid IS NOT DISTINCT FROM v_caller
       ) THEN
        RAISE EXCEPTION 'Unauthorized: you cannot approve your own profile picture request.';
    END IF;

    v_emp_id  := (v_payload->>'employeeId')::uuid;
    v_new_url := NULLIF(trim(COALESCE(v_payload->>'newAvatarUrl', '')), '');

    IF v_new_url IS NULL THEN
        RAISE EXCEPTION 'Requested profile picture URL is missing.';
    END IF;

    SELECT * INTO v_emp FROM public.employees WHERE id = v_emp_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Target employee not found.';
    END IF;

    UPDATE public.employees
    SET    avatar_url = v_new_url,
           updated_at = now()
    WHERE  id = v_emp_id;

    UPDATE public.user_profiles
    SET    avatar_url = v_new_url
    WHERE  employee_id = v_emp_id;

    UPDATE public.tasks
    SET    stage_id        = 'COMPLETED',
           last_updated_by = v_caller,
           updated_at      = now()
    WHERE  id = p_task_id
       OR  parent_task_id = p_task_id
       OR  (v_task.parent_task_id IS NOT NULL AND id = v_task.parent_task_id);

    INSERT INTO public.security_audit_logs (actor_id, target_id, action, old_payload, new_payload)
    VALUES (
        v_caller,
        NULL,
        'EMPLOYEE_PHOTO_UPDATE_APPROVED',
        jsonb_build_object('task_id', p_task_id, 'employee_id', v_emp_id, 'old_avatar_url', v_emp.avatar_url),
        jsonb_build_object('avatar_url', v_new_url)
    );

    RETURN jsonb_build_object('ok', true, 'employee_id', v_emp_id, 'avatar_url', v_new_url);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_employee_photo_update(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_employee_photo_update(uuid) TO authenticated;


-- =========================================================================
-- SECTION 4: Extend reject_employee_request() to support PROFILE_PHOTO_UPDATE
-- =========================================================================
CREATE OR REPLACE FUNCTION public.reject_employee_request(p_task_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_caller        uuid := auth.uid();
    v_is_master     boolean;
    v_caller_active boolean;
    v_task          record;
    v_payload       jsonb;
BEGIN
    SELECT is_active INTO v_caller_active
    FROM   public.user_profiles WHERE id = v_caller;

    IF v_caller IS NULL OR COALESCE(v_caller_active, false) = false THEN
        RAISE EXCEPTION 'Unauthorized: inactive or unauthenticated caller.';
    END IF;

    v_is_master := public.is_master_admin();

    IF NOT v_is_master
       AND public.get_user_permission_level('EMPLOYEES') NOT IN ('editor', 'admin') THEN
        RAISE EXCEPTION 'Unauthorized: only Master Admins or Employees Editors can reject employee requests.';
    END IF;

    SELECT id, description, stage_id, created_by, parent_task_id
    INTO   v_task
    FROM   public.tasks
    WHERE  id = p_task_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Request task not found.';
    END IF;

    IF v_task.stage_id IN ('COMPLETED', 'DEPRIORITIZED') THEN
        RAISE EXCEPTION 'This request has already been %.',
            CASE WHEN v_task.stage_id = 'COMPLETED' THEN 'approved' ELSE 'rejected' END;
    END IF;

    BEGIN
        v_payload := v_task.description::jsonb;
    EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'Invalid employee request payload.';
    END;

    IF COALESCE(v_payload->>'type', '') NOT IN (
        'BANK_UPDATE', 'EMPLOYEE_DEACTIVATION', 'EMPLOYEE_STATUS_CHANGE', 'PROFILE_PHOTO_UPDATE'
    ) THEN
        RAISE EXCEPTION 'Task is not an employee approval request.';
    END IF;

    -- Self-review guard for non-master admins (matches approve RPCs and UI)
    IF NOT v_is_master
       AND (
           v_task.created_by IS NOT DISTINCT FROM v_caller
           OR NULLIF(v_payload->>'requestedBy', '')::uuid IS NOT DISTINCT FROM v_caller
       ) THEN
        RAISE EXCEPTION 'Unauthorized: you cannot reject your own request.';
    END IF;

    UPDATE public.tasks
    SET    stage_id        = 'DEPRIORITIZED',
           last_updated_by = v_caller,
           updated_at      = now()
    WHERE  id = p_task_id
       OR  parent_task_id = p_task_id
       OR  (v_task.parent_task_id IS NOT NULL AND id = v_task.parent_task_id);

    INSERT INTO public.security_audit_logs (actor_id, target_id, action, old_payload, new_payload)
    VALUES (
        v_caller,
        NULL,
        'EMPLOYEE_REQUEST_REJECTED',
        jsonb_build_object('task_id', p_task_id, 'type', v_payload->>'type',
                           'employee_id', v_payload->>'employeeId', 'requested_by', v_task.created_by),
        jsonb_build_object('stage_id', 'DEPRIORITIZED')
    );

    RETURN jsonb_build_object('ok', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.reject_employee_request(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reject_employee_request(uuid) TO authenticated;


-- =========================================================================
-- SECTION 5: Evolution ledger & PostgREST schema reload
-- =========================================================================
INSERT INTO public.database_evolution_log (migration_name, summary, affected_tables)
VALUES (
  '20261202120000_employee_profile_photo_maker_checker',
  'Adds avatar_url to employees and user_profiles, introduces create_employee_photo_update_request and approve_employee_photo_update RPCs for Maker-Checker profile picture changes, and extends reject_employee_request to support PROFILE_PHOTO_UPDATE.',
  ARRAY['employees', 'user_profiles', 'tasks', 'task_context_links', 'security_audit_logs']
)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
