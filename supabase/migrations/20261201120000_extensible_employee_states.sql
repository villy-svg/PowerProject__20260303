-- =========================================================================
-- POWERPROJECT: Extensible Employee States & "On Hold" Lifecycle
-- Migration: 20261201120000_extensible_employee_states.sql
--
-- Skill compliance:
--   database-migration-policy §3 (new timestamped file), §5 (PostgreSQL Kick)
--   database-table-naming-convention (employee_status_definitions, fk_*, idx_*)
--   rbac-security-system §3 (authorization inside SECURITY DEFINER functions)
--
-- SUMMARY OF WHAT THIS MIGRATION DOES:
--   1. Creates public.employee_status_definitions (DB-driven status registry
--      with capability flags) and seeds Active, On Hold, and Inactive.
--      Zero existing employees are moved into On Hold.
--   2. Adds FK fk_employees_employee_status_definitions_status on
--      public.employees(status) referencing employee_status_definitions(code).
--   3. Updates handle_employee_sync() to apply destination-state rules
--      absolutely (allows_login, wipes_access_grants) AND auto-deprioritize
--      open UNMARKED_ATTENDANCE / CONSECUTIVE_WEEKOFF_ESCALATION tasks
--      (plus reject linked pending edit requests) when transitioning to a
--      state with tracks_attendance = false.
--   4. Updates protect_employee_sensitive_updates() so ALL status transitions
--      (any-to-any) require Maker-Checker approval for non-master callers,
--      while active Master Admins retain direct execution (Decision 1B).
--   5. Adds create_employee_status_change_request() and
--      approve_employee_status_change(), updates approve_employee_deactivation()
--      to delegate for full OTA backward compatibility, updates
--      reject_employee_request() and auto_close_resolved_employee_requests().
--   6. Updates all attendance, leave, hierarchy, and task-junction SQL
--      functions to read capability flags from employee_status_definitions
--      instead of hardcoding status = 'Active'.
-- =========================================================================


-- =========================================================================
-- SECTION 1: Status Registry Table (public.employee_status_definitions)
-- =========================================================================
CREATE TABLE IF NOT EXISTS public.employee_status_definitions (
    code                 text PRIMARY KEY,
    label                text NOT NULL,
    description          text NOT NULL DEFAULT '',
    allows_login         boolean NOT NULL DEFAULT true,
    wipes_access_grants  boolean NOT NULL DEFAULT false,
    tracks_attendance    boolean NOT NULL DEFAULT true,
    accrues_leave        boolean NOT NULL DEFAULT true,
    reassigns_reportees  boolean NOT NULL DEFAULT false,
    can_be_manager       boolean NOT NULL DEFAULT true,
    can_be_task_assignee boolean NOT NULL DEFAULT true,
    badge_variant        text NOT NULL DEFAULT 'neutral'
                         CHECK (badge_variant IN ('success', 'warning', 'danger', 'neutral')),
    sort_order           integer NOT NULL DEFAULT 100,
    is_default_visible   boolean NOT NULL DEFAULT true,
    is_system            boolean NOT NULL DEFAULT false,
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employee_status_definitions_sort_order
    ON public.employee_status_definitions (sort_order, code);

-- Seed canonical states (idempotent — safe for re-runs / repair)
INSERT INTO public.employee_status_definitions (
    code, label, description,
    allows_login, wipes_access_grants, tracks_attendance, accrues_leave,
    reassigns_reportees, can_be_manager, can_be_task_assignee,
    badge_variant, sort_order, is_default_visible, is_system
)
VALUES
(
    'Active',
    'Active',
    'Full active employee. App login enabled, attendance tracked, monthly leave accrued, and eligible as reporting manager or task assignee.',
    true,  false, true,  true,  false, true,  true,
    'success', 10, true,  true
),
(
    'On Hold',
    'On Hold',
    'Temporarily paused employee. App login and reporting hierarchy stay intact, but attendance tracking and monthly leave accrual are paused.',
    true,  false, false, false, false, true,  true,
    'warning', 20, true,  true
),
(
    'Inactive',
    'Inactive',
    'Deactivated employee. App login disabled, RBAC grants wiped, attendance and leave stopped, and direct reportees reassigned upward.',
    false, true,  false, false, true,  false, false,
    'danger',  30, false, true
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
    is_system            = EXCLUDED.is_system,
    updated_at           = now();

-- RLS on employee_status_definitions: all active authenticated users can read;
-- only Master Admins may mutate.
ALTER TABLE public.employee_status_definitions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "employee_status_definitions_select_authenticated" ON public.employee_status_definitions;
CREATE POLICY "employee_status_definitions_select_authenticated"
    ON public.employee_status_definitions
    FOR SELECT
    TO authenticated
    USING (true);

DROP POLICY IF EXISTS "employee_status_definitions_write_master_admin" ON public.employee_status_definitions;
CREATE POLICY "employee_status_definitions_write_master_admin"
    ON public.employee_status_definitions
    FOR ALL
    TO authenticated
    USING (public.is_master_admin())
    WITH CHECK (public.is_master_admin());

GRANT SELECT ON public.employee_status_definitions TO authenticated, service_role;
GRANT INSERT, UPDATE, DELETE ON public.employee_status_definitions TO authenticated, service_role;

-- Backfill any NULL employee status to 'Active' before adding FK (defensive)
UPDATE public.employees
SET    status = 'Active'
WHERE  status IS NULL;

-- Attach FK from employees.status -> employee_status_definitions(code)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'fk_employees_employee_status_definitions_status'
          AND conrelid = 'public.employees'::regclass
    ) THEN
        ALTER TABLE public.employees
            ADD CONSTRAINT fk_employees_employee_status_definitions_status
            FOREIGN KEY (status)
            REFERENCES public.employee_status_definitions (code)
            ON UPDATE CASCADE
            ON DELETE RESTRICT;
    END IF;
END $$;


-- =========================================================================
-- SECTION 2: handle_employee_sync() — Destination-State Absolute Rules +
--            Auto-Deprioritize Open Attendance Closure Tasks (Decision 2B)
-- =========================================================================
CREATE OR REPLACE FUNCTION public.handle_employee_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_dest               public.employee_status_definitions%ROWTYPE;
    v_task               record;
    v_edit_request_id    uuid;
    v_prev_suppress_push text;
    v_prev_bypass_guard  text;
BEGIN
    -- =======================================================================
    -- A. INSERT OR UPDATE
    -- =======================================================================
    IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' THEN

        -- A-i. Profile linking
        UPDATE public.user_profiles
        SET    employee_id = NEW.id,
               updated_at  = now()
        WHERE  LOWER(email) = LOWER(NEW.email)
          AND  employee_id IS NULL;

        -- A-ii. Status cascade → apply destination state's rules ABSOLUTELY
        IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN

            SELECT * INTO v_dest
            FROM   public.employee_status_definitions
            WHERE  code = NEW.status;

            IF FOUND THEN
                IF v_dest.wipes_access_grants THEN
                    -- Wipe access grants first (while we can still navigate via employee_id)
                    DELETE FROM public.vertical_access
                    WHERE  user_id IN (
                               SELECT id FROM public.user_profiles
                               WHERE  employee_id = NEW.id
                           );

                    DELETE FROM public.feature_access
                    WHERE  user_id IN (
                               SELECT id FROM public.user_profiles
                               WHERE  employee_id = NEW.id
                           );

                    -- Deactivate and demote
                    UPDATE public.user_profiles
                    SET    is_active   = false,
                           role_id     = 'vertical_viewer',
                           updated_at  = now()
                    WHERE  employee_id = NEW.id;

                ELSIF NOT v_dest.allows_login THEN
                    -- Future state: suspend login without wiping RBAC grants
                    UPDATE public.user_profiles
                    SET    is_active  = false,
                           updated_at = now()
                    WHERE  employee_id = NEW.id;

                ELSE
                    -- Destination allows login (e.g. Active, On Hold): ensure is_active = true.
                    -- Existing permissions stay intact when moving between login-enabled states;
                    -- when moving from Inactive, permissions remain empty until re-granted by admin.
                    UPDATE public.user_profiles
                    SET    is_active  = true,
                           updated_at = now()
                    WHERE  employee_id = NEW.id;
                END IF;

                -- Decision 2B: Auto-deprioritize open unmarked attendance & consecutive
                -- week-off escalation tasks when moving to a non-attendance-tracked state.
                IF NOT v_dest.tracks_attendance THEN
                    v_prev_suppress_push := current_setting('app.suppress_task_push', true);
                    v_prev_bypass_guard  := current_setting('app.bypass_task_column_guard', true);

                    BEGIN
                        PERFORM set_config('app.suppress_task_push', 'on', true);
                        PERFORM set_config('app.bypass_task_column_guard', 'on', true);

                        FOR v_task IN
                            SELECT id, metadata
                            FROM   public.tasks
                            WHERE  vertical_id IN ('CHARGING_HUBS', 'EMPLOYEES')
                              AND  (metadata->>'type') IN ('UNMARKED_ATTENDANCE', 'CONSECUTIVE_WEEKOFF_ESCALATION')
                              AND  (metadata->>'employee_id') = NEW.id::text
                              AND  stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
                            FOR UPDATE SKIP LOCKED
                        LOOP
                            BEGIN
                                v_edit_request_id := NULLIF(v_task.metadata->>'edit_request_id', '')::uuid;
                            EXCEPTION WHEN OTHERS THEN
                                v_edit_request_id := NULL;
                            END;

                            IF v_edit_request_id IS NOT NULL THEN
                                UPDATE public.attendance_edit_requests
                                SET    request_status = 'rejected',
                                       review_note    = 'Auto-closed: employee status changed to ' || NEW.status,
                                       updated_at     = now()
                                WHERE  id = v_edit_request_id
                                  AND  request_status = 'pending';
                            END IF;

                            UPDATE public.tasks
                            SET    stage_id        = 'DEPRIORITIZED',
                                   metadata        = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
                                       'auto_resolved',        true,
                                       'auto_resolved_at',     now(),
                                       'auto_resolved_status', NEW.status,
                                       'auto_resolved_source', 'employee_status_change',
                                       'review_note',          'Auto-deprioritized: employee status changed to ' || NEW.status || '.'
                                   ),
                                   last_updated_by = COALESCE(auth.uid(), last_updated_by),
                                   updated_at      = now()
                            WHERE  id = v_task.id
                              AND  stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED');
                        END LOOP;

                        PERFORM set_config('app.suppress_task_push', COALESCE(NULLIF(v_prev_suppress_push, ''), 'off'), true);
                        PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
                    EXCEPTION WHEN OTHERS THEN
                        PERFORM set_config('app.suppress_task_push', COALESCE(NULLIF(v_prev_suppress_push, ''), 'off'), true);
                        PERFORM set_config('app.bypass_task_column_guard', COALESCE(NULLIF(v_prev_bypass_guard, ''), 'off'), true);
                        RAISE WARNING '[handle_employee_sync] Non-fatal attendance task cleanup error for employee %: %',
                            NEW.id, SQLERRM;
                    END;
                END IF;
            END IF;

        END IF;

        -- A-iii. Email change → re-wire the profile link
        IF TG_OP = 'UPDATE' AND OLD.email IS DISTINCT FROM NEW.email THEN
            UPDATE public.user_profiles
            SET    employee_id = NULL,
                   updated_at  = now()
            WHERE  employee_id = NEW.id
              AND  LOWER(email) != LOWER(NEW.email);

            UPDATE public.user_profiles
            SET    employee_id = NEW.id,
                   updated_at  = now()
            WHERE  LOWER(email) = LOWER(NEW.email)
              AND  employee_id IS NULL;
        END IF;

        RETURN NEW;
    END IF;

    -- =======================================================================
    -- B. DELETE (preserved verbatim from 20260624150000)
    -- =======================================================================
    IF TG_OP = 'DELETE' THEN
        DELETE FROM public.vertical_access
        WHERE  user_id IN (
                   SELECT id FROM public.user_profiles
                   WHERE  employee_id = OLD.id
               );

        DELETE FROM public.feature_access
        WHERE  user_id IN (
                   SELECT id FROM public.user_profiles
                   WHERE  employee_id = OLD.id
               );

        UPDATE public.user_profiles
        SET    employee_id = NULL,
               is_active   = false,
               updated_at  = now()
        WHERE  employee_id = OLD.id;

        RETURN OLD;
    END IF;

    RETURN NULL;
END;
$function$;


-- =========================================================================
-- SECTION 3: protect_employee_sensitive_updates() — Guard ALL Status Moves
--            for Non-Master Callers (Decision 1B)
-- =========================================================================
CREATE OR REPLACE FUNCTION public.protect_employee_sensitive_updates()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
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

    -- Active Master Admins may insert/update directly (Decision 1B)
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

    RETURN NEW;
END;
$function$;


-- =========================================================================
-- SECTION 4: auto_close_resolved_employee_requests() — Close Pending Status
--            Requests When Status Changes Directly (e.g. by Master Admin)
-- =========================================================================
CREATE OR REPLACE FUNCTION public.auto_close_resolved_employee_requests()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
          AND  description LIKE '%"type":"BANK_UPDATE"%'
          AND  description LIKE '%"employeeId":"' || NEW.id::text || '"%';
    END IF;

    -- If status changed, close any open EMPLOYEE_STATUS_CHANGE (and matching EMPLOYEE_DEACTIVATION) requests
    IF OLD.status IS DISTINCT FROM NEW.status THEN
        UPDATE public.tasks
        SET    stage_id        = 'COMPLETED',
               last_updated_by = COALESCE(auth.uid(), last_updated_by),
               updated_at      = now()
        WHERE  stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED')
          AND  description LIKE '%"employeeId":"' || NEW.id::text || '"%'
          AND  (
                   description LIKE '%"type":"EMPLOYEE_STATUS_CHANGE"%'
                   OR (NEW.status = 'Inactive' AND description LIKE '%"type":"EMPLOYEE_DEACTIVATION"%')
               );
    END IF;

    RETURN NEW;
END;
$function$;


-- =========================================================================
-- SECTION 5: Generalized Status-Change Maker-Checker RPCs
--   - create_employee_status_change_request(p_employee_id, p_target_status, p_reason)
--   - approve_employee_status_change(p_task_id)
--   - approve_employee_deactivation(p_task_id) [backward-compatible delegate]
--   - reject_employee_request(p_task_id) [supports EMPLOYEE_STATUS_CHANGE]
-- =========================================================================
CREATE OR REPLACE FUNCTION public.create_employee_status_change_request(
    p_employee_id   uuid,
    p_target_status text,
    p_reason        text DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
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

REVOKE ALL ON FUNCTION public.create_employee_status_change_request(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_employee_status_change_request(uuid, text, text) TO authenticated;


CREATE OR REPLACE FUNCTION public.approve_employee_status_change(p_task_id uuid)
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
    v_req_type      text;
    v_emp_id        uuid;
    v_from_status   text;
    v_target_status text;
    v_emp           public.employees%ROWTYPE;
    v_dest          public.employee_status_definitions%ROWTYPE;
    v_target_user   record;
    v_reassigned    integer := 0;
BEGIN
    -- STEP 0: Caller must be an active user
    SELECT is_active INTO v_caller_active
    FROM   public.user_profiles WHERE id = v_caller;

    IF v_caller IS NULL OR COALESCE(v_caller_active, false) = false THEN
        RAISE EXCEPTION 'Unauthorized: inactive or unauthenticated caller.';
    END IF;

    -- STEP 1: Caller must be master_admin OR an EMPLOYEES editor/admin
    v_is_master := public.is_master_admin();

    IF NOT v_is_master
       AND public.get_user_permission_level('EMPLOYEES') NOT IN ('editor', 'admin') THEN
        RAISE EXCEPTION 'Unauthorized: only Master Admins or Employees Editors can approve status changes.';
    END IF;

    -- STEP 2: Load and lock the task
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

    SELECT * INTO v_dest
    FROM   public.employee_status_definitions
    WHERE  code = v_target_status;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Unsupported target status "%" in request.', COALESCE(v_target_status, '<null>');
    END IF;

    -- STEP 3: Self-approval guard for non-master approvers
    IF NOT v_is_master
       AND (
           v_task.created_by IS NOT DISTINCT FROM v_caller
           OR COALESCE(v_payload->>'requestedBy', '') = v_caller::text
       ) THEN
        RAISE EXCEPTION 'You cannot approve your own status change request.';
    END IF;

    -- STEP 4: Load and lock target employee
    SELECT * INTO v_emp FROM public.employees WHERE id = v_emp_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Employee no longer exists.';
    END IF;

    -- Idempotent completion if employee is already in target status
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

    -- Stale-snapshot check: prevent approving an outdated transition if status drifted
    IF v_from_status IS NOT NULL AND v_emp.status IS DISTINCT FROM v_from_status THEN
        RAISE EXCEPTION 'Employee status has changed since this request was created (currently "%", expected "%"). Please reject this stale request and raise a new one.',
            v_emp.status, v_from_status;
    END IF;

    -- STEP 5: Target-user safeguards (non-master approvers only)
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

    -- STEP 6: Destination-state hierarchy rule (reassign direct reportees ONLY if destination requires it)
    IF v_dest.reassigns_reportees THEN
        UPDATE public.employees
        SET    manager_id = v_emp.manager_id,
               updated_at = now()
        WHERE  manager_id = v_emp_id;
        GET DIAGNOSTICS v_reassigned = ROW_COUNT;
    END IF;

    -- STEP 7: Apply destination status (trigger handle_employee_sync applies login/RBAC/attendance cleanup)
    PERFORM set_config('app.employee_status_change', 'on', true);
    IF v_dest.wipes_access_grants THEN
        PERFORM set_config('app.employee_deactivation', 'on', true);
    END IF;

    UPDATE public.employees
    SET    status     = v_target_status,
           updated_at = now()
    WHERE  id = v_emp_id;

    PERFORM set_config('app.employee_status_change', 'off', true);
    IF v_dest.wipes_access_grants THEN
        PERFORM set_config('app.employee_deactivation', 'off', true);
    END IF;

    -- STEP 8: Complete the task (and any fan-out parent/child tasks)
    UPDATE public.tasks
    SET    stage_id        = 'COMPLETED',
           last_updated_by = v_caller,
           updated_at      = now()
    WHERE  id = p_task_id
       OR  parent_task_id = p_task_id
       OR  (v_task.parent_task_id IS NOT NULL AND id = v_task.parent_task_id);

    -- STEP 9: Audit trail
    INSERT INTO public.employee_history (
        employee_id, full_name, email, phone, gender, dob, hub_id, role_id,
        department_id, emp_code, badge_id, status, hire_date,
        account_number, ifsc_code, account_name, pan_number,
        changed_by, change_type
    )
    VALUES (
        v_emp.id, v_emp.full_name, v_emp.email, v_emp.phone, v_emp.gender, v_emp.dob,
        v_emp.hub_id, v_emp.role_id, v_emp.department_id, v_emp.emp_code, v_emp.badge_id,
        v_target_status, v_emp.hire_date,
        v_emp.account_number, v_emp.ifsc_code, v_emp.account_name, v_emp.pan_number,
        v_caller::text,
        CASE WHEN v_req_type = 'EMPLOYEE_DEACTIVATION' THEN 'DEACTIVATION_APPROVED' ELSE 'STATUS_CHANGE_APPROVED' END
    );

    INSERT INTO public.security_audit_logs (actor_id, target_id, action, old_payload, new_payload)
    VALUES (
        v_caller,
        v_target_user.id,
        CASE WHEN v_req_type = 'EMPLOYEE_DEACTIVATION' THEN 'EMPLOYEE_DEACTIVATION_APPROVED' ELSE 'EMPLOYEE_STATUS_CHANGE_APPROVED' END,
        jsonb_build_object(
            'employee_id',  v_emp_id,
            'status',       v_emp.status,
            'task_id',      p_task_id,
            'requested_by', v_task.created_by
        ),
        jsonb_build_object(
            'status',               v_target_status,
            'reportees_reassigned', v_reassigned
        )
    );

    RETURN jsonb_build_object(
        'ok',                   true,
        'from_status',          v_emp.status,
        'target_status',        v_target_status,
        'reportees_reassigned', v_reassigned
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.approve_employee_status_change(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_employee_status_change(uuid) TO authenticated;

-- Backward-compatible delegate so older Capacitor APKs calling approve_employee_deactivation keep working
CREATE OR REPLACE FUNCTION public.approve_employee_deactivation(p_task_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    RETURN public.approve_employee_status_change(p_task_id);
END;
$function$;

-- Update reject_employee_request to also support EMPLOYEE_STATUS_CHANGE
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

    IF COALESCE(v_payload->>'type', '') NOT IN ('BANK_UPDATE', 'EMPLOYEE_DEACTIVATION', 'EMPLOYEE_STATUS_CHANGE') THEN
        RAISE EXCEPTION 'Task is not an employee approval request.';
    END IF;

    -- Self-review guard for non-master admins (matches approve RPCs and UI)
    IF NOT v_is_master
       AND (
           v_task.created_by IS NOT DISTINCT FROM v_caller
           OR COALESCE(v_payload->>'requestedBy', '') = v_caller::text
       ) THEN
        RAISE EXCEPTION 'You cannot review your own employee request.';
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
        jsonb_build_object(
            'task_id',      p_task_id,
            'type',         v_payload->>'type',
            'employee_id',  v_payload->>'employeeId',
            'requested_by', v_task.created_by
        ),
        jsonb_build_object('stage_id', 'DEPRIORITIZED')
    );

    RETURN jsonb_build_object('ok', true);
END;
$function$;


-- =========================================================================
-- SECTION 6: Update Attendance, Leave, Hierarchy & Task-Junction Functions
--            to Read Capability Flags From employee_status_definitions
-- =========================================================================

-- 6a. check_task_junction (uses can_be_task_assignee)
CREATE OR REPLACE FUNCTION public.check_task_junction(p_task_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles up
    JOIN public.employees e ON e.id = up.employee_id
    JOIN public.employee_status_definitions esd ON esd.code = e.status
    WHERE up.id = auth.uid()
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
$function$;

-- 6b. fn_get_fallback_master_admin_employee (uses can_be_manager)
CREATE OR REPLACE FUNCTION public.fn_get_fallback_master_admin_employee(p_exclude_user_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT up.employee_id
  FROM public.user_profiles up
  JOIN public.employees e ON e.id = up.employee_id
  JOIN public.employee_status_definitions esd ON esd.code = e.status
  WHERE up.role_id = 'master_admin'
    AND up.is_active = true
    AND up.employee_id IS NOT NULL
    AND esd.can_be_manager = true
    AND (p_exclude_user_id IS NULL OR up.id <> p_exclude_user_id)
  ORDER BY up.created_at ASC NULLS LAST, up.id ASC
  LIMIT 1;
$function$;

-- 6c. fn_find_first_editor_in_hierarchy (uses can_be_manager)
CREATE OR REPLACE FUNCTION public.fn_find_first_editor_in_hierarchy(p_start_employee_id uuid, p_maker_user_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(checker_employee_id uuid, checker_user_id uuid, is_orphan_manager boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_found_emp_id      uuid;
  v_found_user_id     uuid;
  v_fallback_emp_id   uuid;
  v_fallback_user_id  uuid;
  v_maker_is_master   boolean := false;
BEGIN
  WITH RECURSIVE upward AS (
    SELECT
      e.manager_id AS emp_id,
      1 AS depth,
      ARRAY[p_start_employee_id, e.manager_id] AS visited_ids
    FROM public.employees e
    WHERE e.id = p_start_employee_id
      AND e.manager_id IS NOT NULL

    UNION ALL

    SELECT
      e.manager_id AS emp_id,
      u.depth + 1 AS depth,
      u.visited_ids || e.manager_id
    FROM upward u
    JOIN public.employees e ON e.id = u.emp_id
    WHERE u.depth < 10
      AND e.manager_id IS NOT NULL
      AND NOT (e.manager_id = ANY(u.visited_ids))
  )
  SELECT
    u.emp_id,
    up.id
  INTO v_found_emp_id, v_found_user_id
  FROM upward u
  JOIN public.employees e ON e.id = u.emp_id
  JOIN public.employee_status_definitions esd ON esd.code = e.status AND esd.can_be_manager = true
  JOIN public.user_profiles up ON up.employee_id = e.id AND up.is_active = true
  WHERE (p_maker_user_id IS NULL OR up.id <> p_maker_user_id)
    AND (
      up.role_id IN ('master_admin', 'master_editor')
      OR EXISTS (
        SELECT 1
        FROM public.vertical_access va
        WHERE va.user_id = up.id
          AND UPPER(va.vertical_id) = 'EMPLOYEES'
          AND va.access_level IN ('editor', 'admin')
      )
    )
  ORDER BY u.depth ASC, up.created_at ASC NULLS LAST
  LIMIT 1;

  IF v_found_emp_id IS NOT NULL THEN
    RETURN QUERY SELECT v_found_emp_id, v_found_user_id, false;
    RETURN;
  END IF;

  IF p_maker_user_id IS NOT NULL THEN
    SELECT (role_id = 'master_admin') INTO v_maker_is_master
    FROM public.user_profiles
    WHERE id = p_maker_user_id;
  END IF;

  v_fallback_emp_id := public.fn_get_fallback_master_admin_employee(p_maker_user_id);

  IF v_fallback_emp_id IS NULL THEN
    v_fallback_emp_id := public.fn_get_fallback_master_admin_employee(NULL);
  END IF;

  IF v_fallback_emp_id IS NOT NULL THEN
    SELECT up.id INTO v_fallback_user_id
    FROM public.user_profiles up
    WHERE up.employee_id = v_fallback_emp_id
      AND up.is_active = true
    ORDER BY up.created_at ASC NULLS LAST
    LIMIT 1;
  END IF;

  RETURN QUERY SELECT v_fallback_emp_id, v_fallback_user_id, (NOT COALESCE(v_maker_is_master, false));
END;
$function$;

-- 6d. rpc_employee_checkin (guards tracks_attendance = true)
CREATE OR REPLACE FUNCTION public.rpc_employee_checkin(p_shift_type text, p_hub_id uuid, p_device_id text, p_geolocation jsonb)
 RETURNS daily_attendances
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_user_id           uuid := auth.uid();
  v_employee_id       uuid;
  v_is_active         boolean;
  v_emp_status        text;
  v_tracks_attendance boolean;
  v_shift_date        date;
  v_ist_now           timestamp;
  v_current_time      timestamp with time zone := now();
  v_existing_rec      public.daily_attendances;
  v_session_entry     jsonb;
  v_result            public.daily_attendances;
  v_updated_sessions  jsonb := '[]'::jsonb;
  v_hub_lat           float8;
  v_hub_lng           float8;
  v_emp_lat           float8;
  v_emp_lng           float8;
  v_dist_m            float8;
BEGIN
  SELECT employee_id, is_active INTO v_employee_id, v_is_active
  FROM public.user_profiles
  WHERE id = v_user_id;

  IF v_employee_id IS NULL THEN
    RAISE EXCEPTION 'No employee linked to this user account.';
  END IF;

  IF NOT v_is_active THEN
    RAISE EXCEPTION 'Account deactivated. Contact your administrator.';
  END IF;

  SELECT e.status, COALESCE(esd.tracks_attendance, false)
  INTO v_emp_status, v_tracks_attendance
  FROM public.employees e
  LEFT JOIN public.employee_status_definitions esd ON esd.code = e.status
  WHERE e.id = v_employee_id;

  IF NOT COALESCE(v_tracks_attendance, false) THEN
    RAISE EXCEPTION 'Attendance check-in is paused while your employee status is "%".', COALESCE(v_emp_status, 'Inactive');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.daily_attendances da,
         jsonb_array_elements(da.session_logs_data) AS s
    WHERE da.employee_id = v_employee_id
      AND da.shift_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 3
      AND (s->>'logout_time') IS NULL
      AND (s->>'auto_closed') IS DISTINCT FROM 'true'
  ) THEN
    RAISE EXCEPTION 'You already have an active shift. Please check out of your previous shift before starting a new one.';
  END IF;

  v_ist_now    := v_current_time AT TIME ZONE 'Asia/Kolkata';
  v_shift_date := v_ist_now::date;

  IF p_shift_type = 'night' AND extract(hour FROM v_ist_now) < 5 THEN
    v_shift_date := v_shift_date - 1;
  END IF;

  SELECT * INTO v_existing_rec
  FROM public.daily_attendances
  WHERE employee_id = v_employee_id AND shift_date = v_shift_date;

  IF FOUND THEN
    v_updated_sessions := v_existing_rec.session_logs_data;
  END IF;

  SELECT lat, lng INTO v_hub_lat, v_hub_lng
  FROM public.hubs
  WHERE id = p_hub_id;

  v_emp_lat := (p_geolocation->>'lat')::float8;
  v_emp_lng := (p_geolocation->>'lng')::float8;
  v_dist_m  := public.fn_haversine_m(v_emp_lat, v_emp_lng, v_hub_lat, v_hub_lng);

  v_session_entry := jsonb_build_object(
    'hub_id',              p_hub_id,
    'login_time',          v_current_time,
    'logout_time',         NULL,
    'device_id',           p_device_id,
    'login_geolocation',   p_geolocation,
    'logout_geolocation',  NULL,
    'distance_from_hub_m', CASE WHEN v_dist_m IS NOT NULL THEN round(v_dist_m)::integer ELSE NULL END
  );

  v_updated_sessions := v_updated_sessions || jsonb_build_array(v_session_entry);

  INSERT INTO public.daily_attendances (
    employee_id, shift_date, attendance_status, shift_type,
    first_login_time, login_geolocation, session_logs_data,
    marked_by, approved_by, marked_source
  )
  VALUES (
    v_employee_id, v_shift_date, 'present', p_shift_type::public.shift_type_enum,
    v_current_time, p_geolocation, v_updated_sessions,
    v_user_id, NULL, 'self_checkin'
  )
  ON CONFLICT (employee_id, shift_date) DO UPDATE SET
    attendance_status = 'present',
    shift_type        = EXCLUDED.shift_type,
    first_login_time  = COALESCE(daily_attendances.first_login_time, v_current_time),
    login_geolocation = COALESCE(daily_attendances.login_geolocation, p_geolocation),
    session_logs_data = EXCLUDED.session_logs_data,
    marked_by         = v_user_id,
    approved_by       = NULL,
    marked_source     = 'self_checkin',
    updated_at        = v_current_time,
    logout_time       = NULL
  RETURNING * INTO v_result;

  RETURN v_result;
END;
$function$;

-- 6e. rpc_get_unmarked_previous_shift_day (uses tracks_attendance)
CREATE OR REPLACE FUNCTION public.rpc_get_unmarked_previous_shift_day()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_caller               uuid := auth.uid();
  v_employee_id          uuid;
  v_is_active            boolean;
  v_role_id              text;
  v_emp                  public.employees%ROWTYPE;
  v_ist_now              timestamp;
  v_logical_today        date;
  v_target_date          date;
  v_join_date            date;
  v_has_attendance       boolean;
  v_already_escalated    boolean;
  v_prev_was_weekoff     boolean;
BEGIN
  IF v_caller IS NULL THEN
    RETURN jsonb_build_object('is_unmarked', false);
  END IF;

  SELECT employee_id, is_active, role_id
  INTO v_employee_id, v_is_active, v_role_id
  FROM public.user_profiles
  WHERE id = v_caller;

  IF v_employee_id IS NULL OR NOT COALESCE(v_is_active, false) OR v_role_id = 'master_admin' THEN
    RETURN jsonb_build_object('is_unmarked', false);
  END IF;

  SELECT e.* INTO v_emp
  FROM public.employees e
  JOIN public.employee_status_definitions esd ON esd.code = e.status
  WHERE e.id = v_employee_id
    AND esd.tracks_attendance = true;

  IF NOT FOUND OR COALESCE(v_emp.attendance_exempt, false) THEN
    RETURN jsonb_build_object('is_unmarked', false);
  END IF;

  v_ist_now := now() AT TIME ZONE 'Asia/Kolkata';
  v_logical_today := CASE
    WHEN extract(hour FROM v_ist_now) < 5 THEN v_ist_now::date - 1
    ELSE v_ist_now::date
  END;
  v_target_date := v_logical_today - 1;

  v_join_date := COALESCE(v_emp.hire_date, v_emp.doj);

  IF v_join_date IS NOT NULL AND v_join_date > v_target_date THEN
    RETURN jsonb_build_object(
      'target_date', v_target_date,
      'is_unmarked', false,
      'already_escalated', false,
      'previous_day_was_weekoff', false
    );
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.daily_attendances
    WHERE employee_id = v_employee_id
      AND shift_date = v_target_date
  ) INTO v_has_attendance;

  SELECT EXISTS (
    SELECT 1
    FROM public.tasks
    WHERE (metadata->>'type') IN ('CONSECUTIVE_WEEKOFF_ESCALATION', 'UNMARKED_ATTENDANCE')
      AND (metadata->>'employee_id') = v_employee_id::text
      AND (metadata->>'shift_date') = v_target_date::text
  ) INTO v_already_escalated;

  SELECT EXISTS (
    SELECT 1
    FROM public.daily_attendances
    WHERE employee_id = v_employee_id
      AND shift_date = (v_target_date - 1)
      AND attendance_status = 'week-off'
  ) INTO v_prev_was_weekoff;

  RETURN jsonb_build_object(
    'target_date',              v_target_date,
    'is_unmarked',              (NOT v_has_attendance AND NOT v_already_escalated),
    'already_escalated',        v_already_escalated,
    'previous_day_was_weekoff', v_prev_was_weekoff
  );
END;
$function$;

-- 6f. rpc_claim_yesterday_weekoff (uses tracks_attendance for subject, can_be_manager for manager)
CREATE OR REPLACE FUNCTION public.rpc_claim_yesterday_weekoff(p_target_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  WHERE (metadata->>'type') IN ('CONSECUTIVE_WEEKOFF_ESCALATION', 'UNMARKED_ATTENDANCE')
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
$function$;

-- 6g. rpc_generate_unmarked_attendance_tasks (uses tracks_attendance for subject, can_be_manager for manager)
CREATE OR REPLACE FUNCTION public.rpc_generate_unmarked_attendance_tasks(
  p_target_date date DEFAULT NULL::date,
  p_hub_ids uuid[] DEFAULT NULL::uuid[],
  p_dry_run boolean DEFAULT false,
  p_max_tasks_per_run integer DEFAULT 50,
  p_max_open_per_employee integer DEFAULT 3
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      WHERE (t.metadata->>'type') IN ('UNMARKED_ATTENDANCE', 'CONSECUTIVE_WEEKOFF_ESCALATION')
        AND (t.metadata->>'employee_id') = e.id::text
        AND (t.metadata->>'shift_date') = v_target_date::text
    )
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
        WHERE (t.metadata->>'type') IN ('UNMARKED_ATTENDANCE', 'CONSECUTIVE_WEEKOFF_ESCALATION')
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
$function$;

-- 6h. rpc_reject_attendance_task (uses can_be_manager for re-assigning back to maker)
CREATE OR REPLACE FUNCTION public.rpc_reject_attendance_task(p_task_id uuid, p_review_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  IF COALESCE(v_task_type, '') NOT IN ('CONSECUTIVE_WEEKOFF_ESCALATION', 'UNMARKED_ATTENDANCE') THEN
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
    UPDATE public.attendance_edit_requests
    SET
      request_status = 'rejected',
      reviewed_by    = v_caller,
      review_note    = v_clean_note,
      updated_at     = now()
    WHERE id = v_edit_request_id AND request_status = 'pending';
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
$function$;

-- 6i. run_monthly_leave_accrual (uses accrues_leave)
CREATE OR REPLACE FUNCTION public.run_monthly_leave_accrual(p_admin_employee_id uuid, p_target_date date DEFAULT CURRENT_DATE)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    INSERT INTO public.employee_leave_ledgers (
        employee_id,
        transaction_type,
        amount,
        description,
        created_by,
        effective_date,
        leave_type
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

-- 6j. check_employee_inactivity (uses tracks_attendance)
CREATE OR REPLACE FUNCTION public.check_employee_inactivity()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    emp RECORD;
    v_manager_auth_id uuid;
    v_master_admin_auth_id uuid;
    v_parent_task_id uuid;
BEGIN
    SELECT id INTO v_master_admin_auth_id
    FROM public.user_profiles
    WHERE role_id = 'master_admin'
    LIMIT 1;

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
          AND (
              (u.last_sign_in_at IS NOT NULL AND u.last_sign_in_at < NOW() - INTERVAL '3 days')
              OR
              (u.last_sign_in_at IS NULL AND u.created_at < NOW() - INTERVAL '3 days')
          )
    LOOP
        v_manager_auth_id := NULL;
        IF emp.manager_id IS NOT NULL THEN
            SELECT id INTO v_manager_auth_id
            FROM public.user_profiles
            WHERE employee_id = emp.manager_id
            LIMIT 1;
        END IF;

        IF v_manager_auth_id IS NULL THEN
            v_manager_auth_id := v_master_admin_auth_id;
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.tasks
            WHERE vertical_id = 'escalation_tasks'
              AND text = 'Employee Inactivity Alert: ' || emp.full_name
              AND created_at > NOW() - INTERVAL '3 days'
        ) THEN
            CONTINUE;
        END IF;

        v_parent_task_id := NULL;
        SELECT id INTO v_parent_task_id
        FROM public.tasks
        WHERE vertical_id = 'escalation_tasks'
          AND text = 'Employee Inactivity Alert: ' || emp.full_name
          AND stage_id != 'COMPLETED'
          AND parent_task_id IS NULL
        ORDER BY created_at DESC
        LIMIT 1;

        INSERT INTO public.tasks (
            text, vertical_id, stage_id, priority, description, assigned_to, hub_id, parent_task_id, created_by
        ) VALUES (
            'Employee Inactivity Alert: ' || emp.full_name,
            'escalation_tasks', 'BACKLOG', 'High',
            'Employee has not logged in for over 3 days.' ||
            CASE
                WHEN emp.last_sign_in_at IS NOT NULL THEN ' Last login was: ' || TO_CHAR(emp.last_sign_in_at, 'YYYY-MM-DD HH24:MI:SS')
                ELSE ' Employee has never logged in since account creation.'
            END,
            v_manager_auth_id, emp.hub_id, v_parent_task_id, v_manager_auth_id
        );
    END LOOP;
END;
$function$;


-- =========================================================================
-- SECTION 7: Evolution Ledger Log & PostgREST Schema Reload (Mandatory)
-- =========================================================================
INSERT INTO public.database_evolution_log (migration_name, summary, affected_tables)
VALUES (
    '20261201120000_extensible_employee_states',
    'Extensible employee status registry (employee_status_definitions) seeded with Active, On Hold, Inactive; any-to-any Maker-Checker status change RPCs (create_employee_status_change_request, approve_employee_status_change); destination-state absolute sync + auto-deprioritization of open attendance closure tasks; capability-flag queries across all attendance/leave/hierarchy RPCs.',
    ARRAY['employee_status_definitions', 'employees', 'user_profiles', 'vertical_access', 'feature_access', 'tasks', 'attendance_edit_requests', 'employee_history', 'security_audit_logs']
)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
