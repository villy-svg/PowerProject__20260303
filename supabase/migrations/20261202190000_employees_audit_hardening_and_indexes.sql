-- =========================================================================
-- POWERPROJECT: Employees Vertical Audit Hardening, Security Fixes & Indexes
-- Migration: 20261202190000_employees_audit_hardening_and_indexes.sql
--
-- SUMMARY
--   1. Fixes create_employee_photo_update_request() crash on task_context_links
--      (source_id/source_type instead of non-existent task_id), restricts photo
--      URLs to Supabase Storage field-submissions, fixes jsonb::text whitespace
--      deduplication, and populates structured tasks.metadata.
--   2. Fixes approve_employee_photo_update() with safe UUID parsing, non-master
--      self/target-master guards, app.employee_photo_approval session flag,
--      user_profiles.updated_at, employee_history logging, and target_id audit.
--   3. Protects employees.avatar_url and user_profiles.avatar_url against
--      direct Maker-Checker bypasses; auto-closes open status/photo requests
--      with whitespace-safe jsonb matching.
--   4. Hardens approve_attendance_edit_request() with active-caller, RBAC,
--      and non-master self-approval checks.
--   5. Fixes check_employee_inactivity() FK crash (assigns employees.id, not
--      user_profiles.id) and revokes PUBLIC/authenticated execute on
--      run_monthly_leave_accrual() and check_employee_inactivity().
--   6. Fixes search_path = public, pg_temp across hardened SECURITY DEFINER
--      functions and adds missing scalability indexes.
-- =========================================================================

-- =========================================================================
-- SECTION 1: Guard employees.avatar_url & user_profiles.avatar_url
-- =========================================================================
CREATE OR REPLACE FUNCTION public.protect_employee_sensitive_updates()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
    v_caller        uuid := auth.uid();
    v_caller_active boolean := false;
BEGIN
    IF v_caller IS NOT NULL THEN
        SELECT COALESCE(is_active, false) INTO v_caller_active
        FROM public.user_profiles
        WHERE id = v_caller;
        v_caller_active := COALESCE(v_caller_active, false);
    END IF;

    -- Active Master Admins may insert/update directly
    IF public.is_master_admin() AND (v_caller IS NULL OR v_caller_active) THEN
        RETURN NEW;
    END IF;

    -- INSERT Guard: prevent Contributors/Editors from inserting attendance_exempt = true directly
    IF TG_OP = 'INSERT' THEN
        IF COALESCE(NEW.attendance_exempt, false) = true
           AND v_caller IS NOT NULL
           AND (NOT COALESCE(v_caller_active, false) OR public.get_user_permission_level('EMPLOYEES') <> 'admin')
           AND COALESCE(current_setting('app.attendance_exempt_update', true), 'off') <> 'on' THEN
            RAISE EXCEPTION 'Forbidden: only Master Admin or Employees Admin can set attendance_exempt.';
        END IF;
        RETURN NEW;
    END IF;

    -- Guard 1: ANY status transition must go through approve_employee_status_change()
    IF OLD.status IS DISTINCT FROM NEW.status
       AND COALESCE(current_setting('app.employee_status_change', true), 'off') <> 'on'
       AND COALESCE(current_setting('app.employee_deactivation', true), 'off') <> 'on' THEN
        RAISE EXCEPTION 'Direct employee status changes are restricted. Please submit a Status Change Request for approval.';
    END IF;

    -- Guard 2: Bank details changes on existing employees must go through approve_employee_bank_update()
    IF (
         COALESCE(OLD.account_number, '') IS DISTINCT FROM COALESCE(NEW.account_number, '')
         OR COALESCE(OLD.ifsc_code, '')   IS DISTINCT FROM COALESCE(NEW.ifsc_code, '')
         OR COALESCE(OLD.account_name, '') IS DISTINCT FROM COALESCE(NEW.account_name, '')
         OR COALESCE(OLD.pan_number, '')  IS DISTINCT FROM COALESCE(NEW.pan_number, '')
       )
       AND COALESCE(current_setting('app.employee_bank_approval', true), 'off') <> 'on' THEN
        RAISE EXCEPTION 'Direct bank detail updates are restricted. Please submit a Bank Details Update request for approval.';
    END IF;

    -- Guard 3: attendance_exempt can only be changed by active Master Admin / Employees Admin
    IF OLD.attendance_exempt IS DISTINCT FROM NEW.attendance_exempt
       AND v_caller IS NOT NULL
       AND (NOT COALESCE(v_caller_active, false) OR public.get_user_permission_level('EMPLOYEES') <> 'admin')
       AND COALESCE(current_setting('app.attendance_exempt_update', true), 'off') <> 'on' THEN
        RAISE EXCEPTION 'Forbidden: only Master Admin or Employees Admin can change attendance_exempt.';
    END IF;

    -- Guard 4: avatar_url changes on existing employees must go through approve_employee_photo_update()
    IF COALESCE(OLD.avatar_url, '') IS DISTINCT FROM COALESCE(NEW.avatar_url, '')
       AND COALESCE(current_setting('app.employee_photo_approval', true), 'off') <> 'on' THEN
        RAISE EXCEPTION 'Direct profile picture updates are restricted. Please submit a Profile Picture Update request for approval.';
    END IF;

    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.protect_user_profile_avatar_updates()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
    v_caller        uuid := auth.uid();
    v_caller_active boolean := false;
BEGIN
    IF COALESCE(OLD.avatar_url, '') IS NOT DISTINCT FROM COALESCE(NEW.avatar_url, '') THEN
        RETURN NEW;
    END IF;

    IF COALESCE(current_setting('app.employee_photo_approval', true), 'off') = 'on' THEN
        RETURN NEW;
    END IF;

    IF v_caller IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT COALESCE(is_active, false) INTO v_caller_active
    FROM public.user_profiles
    WHERE id = v_caller;

    IF public.is_master_admin() AND COALESCE(v_caller_active, false) THEN
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Direct profile picture updates on user_profiles are restricted. Please submit a Profile Picture Update request for approval.';
END;
$function$;

DROP TRIGGER IF EXISTS trg_protect_user_profile_avatar_updates ON public.user_profiles;
CREATE TRIGGER trg_protect_user_profile_avatar_updates
BEFORE UPDATE OF avatar_url ON public.user_profiles
FOR EACH ROW
EXECUTE FUNCTION public.protect_user_profile_avatar_updates();


-- =========================================================================
-- SECTION 2: Fix auto_close_resolved_employee_requests()
-- Whitespace-safe matching for jsonb::text + structured metadata + photo close
-- =========================================================================
CREATE OR REPLACE FUNCTION public.auto_close_resolved_employee_requests()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
    v_emp_id_text text := NEW.id::text;
BEGIN
    -- If bank details changed, close any open BANK_UPDATE request for this employee
    IF COALESCE(OLD.account_number, '') IS DISTINCT FROM COALESCE(NEW.account_number, '')
       OR COALESCE(OLD.ifsc_code, '')   IS DISTINCT FROM COALESCE(NEW.ifsc_code, '')
       OR COALESCE(OLD.account_name, '') IS DISTINCT FROM COALESCE(NEW.account_name, '')
       OR COALESCE(OLD.pan_number, '')  IS DISTINCT FROM COALESCE(NEW.pan_number, '') THEN
        UPDATE public.tasks
        SET    stage_id        = 'COMPLETED',
               last_updated_by = COALESCE(auth.uid(), last_updated_by),
               updated_at      = now()
        WHERE  stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
          AND  (
                   (metadata->>'type' = 'BANK_UPDATE' AND metadata->>'employee_id' = v_emp_id_text)
                   OR (
                       description ~ ('"type"\s*:\s*"BANK_UPDATE"')
                       AND description ~ ('"employeeId"\s*:\s*"' || v_emp_id_text || '"')
                   )
               );
    END IF;

    -- If status changed, close any open EMPLOYEE_STATUS_CHANGE / EMPLOYEE_DEACTIVATION requests
    IF OLD.status IS DISTINCT FROM NEW.status THEN
        UPDATE public.tasks
        SET    stage_id        = 'COMPLETED',
               last_updated_by = COALESCE(auth.uid(), last_updated_by),
               updated_at      = now()
        WHERE  stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
          AND  (
                   (
                       metadata->>'employee_id' = v_emp_id_text
                       AND (
                           metadata->>'type' = 'EMPLOYEE_STATUS_CHANGE'
                           OR (NEW.status = 'Inactive' AND metadata->>'type' = 'EMPLOYEE_DEACTIVATION')
                       )
                   )
                   OR (
                       description ~ ('"employeeId"\s*:\s*"' || v_emp_id_text || '"')
                       AND (
                           description ~ ('"type"\s*:\s*"EMPLOYEE_STATUS_CHANGE"')
                           OR (NEW.status = 'Inactive' AND description ~ ('"type"\s*:\s*"EMPLOYEE_DEACTIVATION"'))
                       )
                   )
               );
    END IF;

    -- If avatar_url changed directly (e.g. Master Admin), close any open PROFILE_PHOTO_UPDATE requests
    IF COALESCE(OLD.avatar_url, '') IS DISTINCT FROM COALESCE(NEW.avatar_url, '') THEN
        UPDATE public.tasks
        SET    stage_id        = 'COMPLETED',
               last_updated_by = COALESCE(auth.uid(), last_updated_by),
               updated_at      = now()
        WHERE  stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
          AND  (
                   (metadata->>'type' = 'PROFILE_PHOTO_UPDATE' AND metadata->>'employee_id' = v_emp_id_text)
                   OR (
                       description ~ ('"type"\s*:\s*"PROFILE_PHOTO_UPDATE"')
                       AND description ~ ('"employeeId"\s*:\s*"' || v_emp_id_text || '"')
                   )
               );
    END IF;

    RETURN NEW;
END;
$function$;


-- =========================================================================
-- SECTION 3: Fix create_employee_status_change_request() deduplication + metadata
-- =========================================================================
CREATE OR REPLACE FUNCTION public.create_employee_status_change_request(
    p_employee_id   uuid,
    p_target_status text,
    p_reason        text DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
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
    v_emp_id_text    text := p_employee_id::text;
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

    -- Deduplicate across ALL open status-change & legacy deactivation requests (whitespace-safe + indexed metadata)
    SELECT t.id INTO v_existing_id
    FROM   public.tasks t
    WHERE  t.stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
      AND  (
               (
                   t.metadata->>'employee_id' = v_emp_id_text
                   AND t.metadata->>'type' IN ('EMPLOYEE_STATUS_CHANGE', 'EMPLOYEE_DEACTIVATION')
               )
               OR (
                   t.description ~ ('"employeeId"\s*:\s*"' || v_emp_id_text || '"')
                   AND t.description ~ ('"type"\s*:\s*"(EMPLOYEE_STATUS_CHANGE|EMPLOYEE_DEACTIVATION)"')
               )
           )
    LIMIT  1;

    IF v_existing_id IS NOT NULL THEN
        RETURN jsonb_build_object('status', 'duplicate', 'task_id', v_existing_id);
    END IF;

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
        jsonb_build_object('type', 'EMPLOYEE_STATUS_CHANGE', 'employee_id', v_emp_id_text),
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


-- =========================================================================
-- SECTION 4: Fix create_employee_photo_update_request(),
--            approve_employee_photo_update(), and reject_employee_request()
-- =========================================================================
CREATE OR REPLACE FUNCTION public.create_employee_photo_update_request(
    p_employee_id    uuid,
    p_new_avatar_url text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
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
    v_emp_id_text    text := p_employee_id::text;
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
    IF v_clean_url IS NULL
       OR v_clean_url !~* '^(https://[a-z0-9.-]+|http://(localhost|127\.0\.0\.1)(:[0-9]+)?)/storage/v1/object/(public|sign)/field-submissions/' THEN
        RAISE EXCEPTION 'A valid uploaded Supabase Storage profile picture URL is required.';
    END IF;

    SELECT * INTO v_emp FROM public.employees WHERE id = p_employee_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Employee not found.';
    END IF;

    IF v_caller_profile.employee_id IS DISTINCT FROM p_employee_id
       AND NOT public.is_master_admin()
       AND public.get_user_permission_level('EMPLOYEES') NOT IN ('editor', 'admin') THEN
        RAISE EXCEPTION 'Unauthorized: you cannot request a profile picture change for another employee.';
    END IF;

    -- Deduplicate open PROFILE_PHOTO_UPDATE tasks (whitespace-safe + indexed metadata)
    SELECT t.id INTO v_existing_id
    FROM   public.tasks t
    WHERE  t.stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
      AND  (
               (t.metadata->>'type' = 'PROFILE_PHOTO_UPDATE' AND t.metadata->>'employee_id' = v_emp_id_text)
               OR (
                   t.description ~ ('"type"\s*:\s*"PROFILE_PHOTO_UPDATE"')
                   AND t.description ~ ('"employeeId"\s*:\s*"' || v_emp_id_text || '"')
               )
           )
    LIMIT  1;

    IF v_existing_id IS NOT NULL THEN
        RETURN jsonb_build_object('status', 'duplicate', 'task_id', v_existing_id);
    END IF;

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
        jsonb_build_object('type', 'PROFILE_PHOTO_UPDATE', 'employee_id', v_emp_id_text),
        v_caller,
        v_caller,
        v_caller,
        now(),
        now()
    );

    -- Link approver assignees (using canonical source_id/source_type columns)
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


CREATE OR REPLACE FUNCTION public.approve_employee_photo_update(
    p_task_id uuid
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
    v_caller          uuid := auth.uid();
    v_is_master       boolean;
    v_caller_profile  record;
    v_task            record;
    v_payload         jsonb;
    v_requested_by    uuid;
    v_emp_id          uuid;
    v_emp             public.employees%ROWTYPE;
    v_target_user     record;
    v_new_url         text;
BEGIN
    SELECT id, employee_id, is_active
    INTO   v_caller_profile
    FROM   public.user_profiles
    WHERE  id = v_caller;

    IF v_caller IS NULL OR NOT FOUND OR COALESCE(v_caller_profile.is_active, false) = false THEN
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

    BEGIN
        v_requested_by := NULLIF(v_payload->>'requestedBy', '')::uuid;
        v_emp_id       := NULLIF(v_payload->>'employeeId', '')::uuid;
    EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'Invalid employee or requester identifier in profile picture request.';
    END;

    IF v_emp_id IS NULL THEN
        RAISE EXCEPTION 'Target employee ID is missing from request payload.';
    END IF;

    -- Non-master Maker-Checker guards: no self-approval and no approving own employee record
    IF NOT v_is_master THEN
        IF v_task.created_by IS NOT DISTINCT FROM v_caller
           OR v_requested_by IS NOT DISTINCT FROM v_caller THEN
            RAISE EXCEPTION 'Unauthorized: you cannot approve your own profile picture request.';
        END IF;

        IF v_caller_profile.employee_id IS NOT NULL
           AND v_caller_profile.employee_id = v_emp_id THEN
            RAISE EXCEPTION 'Unauthorized: you cannot approve a profile picture update for your own record.';
        END IF;
    END IF;

    v_new_url := NULLIF(trim(COALESCE(v_payload->>'newAvatarUrl', '')), '');
    IF v_new_url IS NULL
       OR v_new_url !~* '^(https://[a-z0-9.-]+|http://(localhost|127\.0\.0\.1)(:[0-9]+)?)/storage/v1/object/(public|sign)/field-submissions/' THEN
        RAISE EXCEPTION 'Requested profile picture URL is missing or invalid.';
    END IF;

    SELECT * INTO v_emp FROM public.employees WHERE id = v_emp_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Target employee not found.';
    END IF;

    SELECT id, role_id INTO v_target_user
    FROM   public.user_profiles
    WHERE  employee_id = v_emp_id
    LIMIT  1;

    -- Non-master cannot approve changes targeting a master-level account
    IF NOT v_is_master AND v_target_user.id IS NOT NULL AND v_target_user.role_id LIKE 'master_%' THEN
        RAISE EXCEPTION 'Unauthorized: only Master Admins can approve profile picture updates for Master-level accounts.';
    END IF;

    PERFORM set_config('app.employee_photo_approval', 'on', true);

    UPDATE public.employees
    SET    avatar_url = v_new_url,
           updated_at = now()
    WHERE  id = v_emp_id;

    UPDATE public.user_profiles
    SET    avatar_url = v_new_url,
           updated_at = now()
    WHERE  employee_id = v_emp_id;

    UPDATE public.tasks
    SET    stage_id        = 'COMPLETED',
           last_updated_by = v_caller,
           updated_at      = now()
    WHERE  id = p_task_id
       OR  parent_task_id = p_task_id
       OR  (v_task.parent_task_id IS NOT NULL AND id = v_task.parent_task_id);

    INSERT INTO public.employee_history (
        employee_id, full_name, email, phone, gender, dob,
        hub_id, role_id, department_id, emp_code, badge_id,
        status, hire_date, account_number, ifsc_code, account_name, pan_number,
        changed_by, change_type
    )
    VALUES (
        v_emp.id, v_emp.full_name, v_emp.email, v_emp.phone, v_emp.gender, v_emp.dob,
        v_emp.hub_id, v_emp.role_id, v_emp.department_id, v_emp.emp_code, v_emp.badge_id,
        v_emp.status, v_emp.hire_date, v_emp.account_number, v_emp.ifsc_code, v_emp.account_name, v_emp.pan_number,
        v_caller::text, 'PHOTO_UPDATE_APPROVED'
    );

    INSERT INTO public.security_audit_logs (actor_id, target_id, action, old_payload, new_payload)
    VALUES (
        v_caller,
        v_target_user.id,
        'EMPLOYEE_PHOTO_UPDATE_APPROVED',
        jsonb_build_object('task_id', p_task_id, 'employee_id', v_emp_id, 'old_avatar_url', v_emp.avatar_url),
        jsonb_build_object('avatar_url', v_new_url)
    );

    RETURN jsonb_build_object('ok', true, 'employee_id', v_emp_id, 'avatar_url', v_new_url);
END;
$function$;


CREATE OR REPLACE FUNCTION public.reject_employee_request(p_task_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
    v_caller        uuid := auth.uid();
    v_is_master     boolean;
    v_caller_active boolean;
    v_task          record;
    v_payload       jsonb;
    v_requested_by  uuid;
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

    BEGIN
        v_requested_by := NULLIF(v_payload->>'requestedBy', '')::uuid;
    EXCEPTION WHEN others THEN
        v_requested_by := NULL;
    END;

    IF NOT v_is_master
       AND (
           v_task.created_by IS NOT DISTINCT FROM v_caller
           OR v_requested_by IS NOT DISTINCT FROM v_caller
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


-- =========================================================================
-- SECTION 5: Harden approve_attendance_edit_request() with RBAC & Self-Check
-- =========================================================================
CREATE OR REPLACE FUNCTION public.approve_attendance_edit_request(
  p_request_id  UUID,
  p_reviewer_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_req             RECORD;
  v_old_status      public.attendance_status_enum;
  v_caller          UUID := auth.uid();
  v_approver_id     UUID := COALESCE(v_caller, p_reviewer_id);
  v_caller_active   BOOLEAN := false;
  v_caller_role     TEXT;
  v_reviewer_emp_id UUID;
  v_is_master       BOOLEAN := false;
  v_feat_level      TEXT;
  v_vert_level      TEXT;
  v_effective_level TEXT;
BEGIN
  IF v_approver_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: unauthenticated caller.';
  END IF;

  SELECT employee_id, COALESCE(is_active, false), role_id
  INTO   v_reviewer_emp_id, v_caller_active, v_caller_role
  FROM   public.user_profiles
  WHERE  id = v_approver_id;

  IF NOT FOUND OR NOT v_caller_active THEN
    RAISE EXCEPTION 'Unauthorized: inactive user profile.';
  END IF;

  v_is_master := (v_caller_role = 'master_admin');

  IF NOT v_is_master AND v_caller_role NOT IN ('master_editor') THEN
    SELECT LOWER(access_level) INTO v_vert_level
    FROM   public.vertical_access
    WHERE  user_id = v_approver_id
      AND  UPPER(vertical_id) = 'EMPLOYEES'
    LIMIT  1;

    IF v_vert_level IS NULL OR v_vert_level = 'none' THEN
      RAISE EXCEPTION 'Unauthorized: Attendance Board Editor or Admin permission is required to approve edit requests.';
    END IF;

    SELECT LOWER(access_level) INTO v_feat_level
    FROM   public.feature_access
    WHERE  user_id = v_approver_id
      AND  UPPER(vertical_id) = 'EMPLOYEES'
      AND  feature_id = 'canAccessEmployeeAttendanceBoard'
    LIMIT  1;

    -- Cap feature level by vertical level (matches useRBAC getMinLevel intersection)
    v_effective_level := CASE
      WHEN v_feat_level IS NULL THEN v_vert_level
      WHEN LEAST(
        CASE v_vert_level WHEN 'admin' THEN 4 WHEN 'editor' THEN 3 WHEN 'contributor' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END,
        CASE v_feat_level WHEN 'admin' THEN 4 WHEN 'editor' THEN 3 WHEN 'contributor' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END
      ) >= 4 THEN 'admin'
      WHEN LEAST(
        CASE v_vert_level WHEN 'admin' THEN 4 WHEN 'editor' THEN 3 WHEN 'contributor' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END,
        CASE v_feat_level WHEN 'admin' THEN 4 WHEN 'editor' THEN 3 WHEN 'contributor' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END
      ) = 3 THEN 'editor'
      ELSE 'none'
    END;

    IF v_effective_level NOT IN ('editor', 'admin') THEN
      RAISE EXCEPTION 'Unauthorized: Attendance Board Editor or Admin permission is required to approve edit requests.';
    END IF;
  END IF;

  SELECT * INTO v_req
  FROM   public.attendance_edit_requests
  WHERE  id = p_request_id
  FOR UPDATE;

  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'Attendance edit request not found.';
  END IF;

  IF v_req.request_status != 'pending' THEN
    RAISE EXCEPTION 'Only pending requests can be approved.';
  END IF;

  IF NOT v_is_master AND v_req.requested_by IS NOT DISTINCT FROM v_approver_id THEN
    RAISE EXCEPTION 'Unauthorized: you cannot approve your own attendance edit request.';
  END IF;

  SELECT attendance_status INTO v_old_status
  FROM   public.daily_attendances
  WHERE  employee_id = v_req.employee_id AND shift_date = v_req.shift_date;

  UPDATE public.attendance_edit_requests
  SET    request_status = 'approved',
         reviewed_by    = v_approver_id,
         updated_at     = NOW()
  WHERE  id = p_request_id;

  INSERT INTO public.daily_attendances (
    employee_id, shift_date, attendance_status, shift_type,
    first_login_time, logout_time, marked_by, approved_by,
    marked_source, created_at, updated_at
  ) VALUES (
    v_req.employee_id, v_req.shift_date, v_req.suggested_status, v_req.suggested_shift_type,
    v_req.suggested_first_login_time, v_req.suggested_logout_time, v_req.requested_by, v_approver_id,
    'edit_request', NOW(), NOW()
  )
  ON CONFLICT (employee_id, shift_date)
  DO UPDATE SET
    attendance_status = EXCLUDED.attendance_status,
    shift_type        = EXCLUDED.shift_type,
    first_login_time  = EXCLUDED.first_login_time,
    logout_time       = EXCLUDED.logout_time,
    marked_by         = EXCLUDED.marked_by,
    approved_by       = EXCLUDED.approved_by,
    marked_source     = EXCLUDED.marked_source,
    updated_at        = NOW();

  IF COALESCE(v_old_status::text, '') != 'leave' AND v_req.suggested_status = 'leave' THEN
    INSERT INTO public.employee_leave_ledgers (
      employee_id, transaction_type, amount, description, reference_edit_request_id, created_by, effective_date, leave_type
    ) VALUES (
      v_req.employee_id, 'LEAVE_TAKEN', -1,
      COALESCE(v_req.maker_note, 'Leave approved via Attendance Board'),
      p_request_id, v_reviewer_emp_id, v_req.shift_date, COALESCE(v_req.suggested_leave_type, 'SL')
    );
  END IF;

  IF COALESCE(v_old_status::text, '') = 'leave' AND v_req.suggested_status != 'leave' THEN
    INSERT INTO public.employee_leave_ledgers (
      employee_id, transaction_type, amount, description, reference_edit_request_id, created_by, effective_date, leave_type
    ) VALUES (
      v_req.employee_id, 'LEAVE_REFUND', 1,
      'Leave revoked/changed via Attendance Board',
      p_request_id, v_reviewer_emp_id, v_req.shift_date, COALESCE(v_req.suggested_leave_type, 'SL')
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_attendance_edit_request(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_attendance_edit_request(UUID, UUID) TO authenticated;


-- =========================================================================
-- SECTION 6: Lock Down Cron RPCs & Fix check_employee_inactivity() FK Bug
-- =========================================================================
CREATE OR REPLACE FUNCTION public.run_monthly_leave_accrual(p_admin_employee_id uuid, p_target_date date DEFAULT CURRENT_DATE)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
    v_caller uuid := auth.uid();
    v_active boolean := false;
BEGIN
    IF current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role' THEN
        IF v_caller IS NULL THEN
            RAISE EXCEPTION 'Unauthorized: service_role or active Master Admin required.';
        END IF;
        SELECT COALESCE(is_active, false) INTO v_active FROM public.user_profiles WHERE id = v_caller;
        IF NOT (public.is_master_admin() AND COALESCE(v_active, false)) THEN
            RAISE EXCEPTION 'Unauthorized: only service_role or active Master Admin can run monthly leave accrual.';
        END IF;
    END IF;

    INSERT INTO public.employee_leave_ledgers (
        employee_id, transaction_type, amount, description, created_by, effective_date, leave_type
    )
    SELECT
        e.id,
        'ACCRUAL_MONTHLY',
        CASE
            WHEN date_trunc('month', COALESCE(e.doj, e.hire_date)) = date_trunc('month', p_target_date) THEN
                CASE WHEN EXTRACT(DAY FROM COALESCE(e.doj, e.hire_date)) <= 19 THEN 1.0 ELSE 0.0 END
            WHEN date_trunc('month', COALESCE(e.doj, e.hire_date)) > date_trunc('month', p_target_date) THEN 0.0
            ELSE COALESCE(p.monthly_accrual, 0)
        END,
        'Automated monthly leave accrual (' || to_char(p_target_date, 'Mon YYYY') || ')',
        p_admin_employee_id,
        p_target_date,
        COALESCE(p.default_leave_type, 'SL')
    FROM public.employees e
    JOIN public.employee_status_definitions esd ON esd.code = e.status
    JOIN public.employee_roles r ON e.role_id = r.id
    LEFT JOIN public.employee_leave_policies p ON r.seniority_level = p.seniority_level
    WHERE esd.accrues_leave = true
      AND COALESCE(p.monthly_accrual, 0) > 0
    ON CONFLICT (employee_id, leave_type, (date_trunc('month', effective_date::timestamp))) WHERE transaction_type = 'ACCRUAL_MONTHLY'
    DO NOTHING;
END;
$function$;

REVOKE ALL ON FUNCTION public.run_monthly_leave_accrual(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.run_monthly_leave_accrual(uuid, date) TO authenticated, service_role;


CREATE OR REPLACE FUNCTION public.check_employee_inactivity()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
    emp RECORD;
    v_manager_auth_id      uuid;
    v_manager_emp_id       uuid;
    v_master_admin_auth_id uuid;
    v_master_admin_emp_id  uuid;
    v_parent_task_id       uuid;
BEGIN
    IF current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role' THEN
        IF auth.uid() IS NULL OR NOT public.is_master_admin() THEN
            RAISE EXCEPTION 'Unauthorized: only service_role or Master Admin can run inactivity checks.';
        END IF;
    END IF;

    SELECT id, employee_id
    INTO   v_master_admin_auth_id, v_master_admin_emp_id
    FROM   public.user_profiles
    WHERE  role_id = 'master_admin'
      AND  is_active = true
    LIMIT  1;

    FOR emp IN
        SELECT
            e.id AS employee_id,
            e.full_name,
            e.manager_id,
            e.hub_id,
            u.last_sign_in_at,
            u.created_at AS account_created_at
        FROM public.employees e
        JOIN public.employee_status_definitions esd ON esd.code = e.status
        JOIN public.user_profiles up ON e.id = up.employee_id
        JOIN auth.users u ON up.id = u.id
        WHERE esd.tracks_attendance = true
          AND up.is_active = true
          AND (
              (u.last_sign_in_at IS NOT NULL AND u.last_sign_in_at < NOW() - INTERVAL '3 days')
              OR
              (u.last_sign_in_at IS NULL AND u.created_at < NOW() - INTERVAL '3 days')
          )
    LOOP
        v_manager_auth_id := NULL;
        v_manager_emp_id  := NULL;

        IF emp.manager_id IS NOT NULL THEN
            SELECT id, employee_id INTO v_manager_auth_id, v_manager_emp_id
            FROM   public.user_profiles
            WHERE  employee_id = emp.manager_id
              AND  is_active = true
            LIMIT  1;
        END IF;

        IF v_manager_emp_id IS NULL THEN
            v_manager_emp_id  := v_master_admin_emp_id;
            v_manager_auth_id := COALESCE(v_manager_auth_id, v_master_admin_auth_id);
        END IF;

        IF EXISTS (
            SELECT 1
            FROM   public.tasks
            WHERE  vertical_id = 'escalation_tasks'
              AND  text = 'Employee Inactivity Alert: ' || emp.full_name
              AND  created_at > NOW() - INTERVAL '3 days'
        ) THEN
            CONTINUE;
        END IF;

        v_parent_task_id := NULL;
        SELECT id INTO v_parent_task_id
        FROM   public.tasks
        WHERE  vertical_id = 'escalation_tasks'
          AND  text = 'Employee Inactivity Alert: ' || emp.full_name
          AND  stage_id != 'COMPLETED'
          AND  parent_task_id IS NULL
        ORDER BY created_at DESC
        LIMIT  1;

        INSERT INTO public.tasks (
            text, vertical_id, stage_id, priority, description,
            assigned_to, hub_id, parent_task_id, created_by
        ) VALUES (
            'Employee Inactivity Alert: ' || emp.full_name,
            'escalation_tasks', 'BACKLOG', 'High',
            'Employee has not logged in for over 3 days.' ||
            CASE
                WHEN emp.last_sign_in_at IS NOT NULL THEN ' Last login was: ' || TO_CHAR(emp.last_sign_in_at, 'YYYY-MM-DD HH24:MI:SS')
                ELSE ' Employee has never logged in since account creation.'
            END,
            v_manager_emp_id, emp.hub_id, v_parent_task_id, v_manager_auth_id
        );
    END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.check_employee_inactivity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_employee_inactivity() TO service_role;


-- =========================================================================
-- SECTION 7: Harden employee_status_definitions Write Policy (is_active)
-- =========================================================================
DROP POLICY IF EXISTS "employee_status_definitions_write_master_admin" ON public.employee_status_definitions;
CREATE POLICY "employee_status_definitions_write_master_admin"
    ON public.employee_status_definitions
    FOR ALL
    TO authenticated
    USING (
        public.is_master_admin()
        AND EXISTS (SELECT 1 FROM public.user_profiles up WHERE up.id = auth.uid() AND up.is_active = true)
    )
    WITH CHECK (
        public.is_master_admin()
        AND EXISTS (SELECT 1 FROM public.user_profiles up WHERE up.id = auth.uid() AND up.is_active = true)
    );


-- =========================================================================
-- SECTION 8: Scalability Indexes (Eliminate Full-Table Scans)
-- =========================================================================
CREATE INDEX IF NOT EXISTS idx_employees_manager_id
    ON public.employees (manager_id)
    WHERE manager_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_profiles_employee_id
    ON public.user_profiles (employee_id)
    WHERE employee_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tasks_open_metadata_emp_type
    ON public.tasks ((metadata->>'employee_id'), (metadata->>'type'))
    WHERE stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED');

CREATE INDEX IF NOT EXISTS idx_daily_attendances_shift_date_emp
    ON public.daily_attendances (shift_date DESC, employee_id);


-- =========================================================================
-- SECTION 9: Evolution Ledger & PostgREST Schema Reload (Mandatory)
-- =========================================================================
INSERT INTO public.database_evolution_log (migration_name, summary, affected_tables)
VALUES (
    '20261202190000_employees_audit_hardening_and_indexes',
    'Hardens profile photo Maker-Checker RPCs and triggers (fixes task_context_links crash, URL allowlist, whitespace-safe deduplication, avatar_url direct-update guards), adds RBAC/self-approval checks to approve_attendance_edit_request, locks down cron RPCs and fixes check_employee_inactivity FK bug, and adds scalability indexes.',
    ARRAY['employees', 'user_profiles', 'tasks', 'task_context_links', 'attendance_edit_requests', 'daily_attendances', 'employee_history', 'employee_status_definitions', 'security_audit_logs']
)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
