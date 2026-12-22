-- =============================================================================
-- Migration: 20261215100000_protect_master_admin_and_is_active.sql
-- Purpose:   Defense-in-depth database guards preventing random, self-inflicted,
--            or last-Master-Admin deactivation/demotion across all write paths.
--
-- Root Cause Addressed:
--   1. check_role_update_authorization() previously allowed any user to set
--      their own role_id = 'vertical_viewer' even when OLD.role_id was already
--      set (e.g. 'master_admin'). Combined with a client-side .upsert() bug in
--      profileService.js, a transient stale-JWT read could silently demote and
--      deactivate a Master Admin with zero audit log entry.
--   2. user_profiles.is_active had no BEFORE UPDATE trigger guard against
--      direct client-side self-updates.
--   3. deactivate_user(), sync_user_permissions(), and employee status/delete
--      cascades had no self-deactivation or last-active-Master-Admin floor.
--
-- Changes:
--   1. Add internal helper assert_other_active_master_admin_exists() using
--      FOR UPDATE locking to serialize concurrent Master Admin changes.
--   2. Harden check_role_update_authorization() (trg_protect_role_id):
--      • Enforce last-active-Master-Admin invariant on UPDATE.
--      • Block self-deactivation & self-demotion from master_admin.
--      • Protect is_active column from unauthorized direct updates.
--      • Restrict self-onboarding role exception strictly to OLD.role_id IS NULL.
--   3. Add trg_protect_last_master_admin_delete (BEFORE DELETE on user_profiles)
--      so purge_user() / direct deletes cannot remove the last active Master Admin.
--   4. Add explicit early active-caller, self-action, & last-Master-Admin guards
--      to deactivate_user() and sync_user_permissions().
-- =============================================================================

-- =============================================================================
-- SECTION 0: Shared row-locked helper for the last-Master-Admin invariant
-- =============================================================================
CREATE OR REPLACE FUNCTION public.assert_other_active_master_admin_exists(
    p_exclude_id    uuid,
    p_error_message text DEFAULT 'Protected: Cannot deactivate or demote the last active Master Admin account.'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_remaining_masters integer;
BEGIN
    -- Lock active master_admin rows to prevent concurrent mutual-deactivation races
    PERFORM 1
    FROM    public.user_profiles
    WHERE   role_id   = 'master_admin'
      AND   is_active = true
    ORDER BY id
    FOR UPDATE;

    SELECT COUNT(*) INTO v_remaining_masters
    FROM   public.user_profiles
    WHERE  role_id   = 'master_admin'
      AND  is_active = true
      AND  id       <> p_exclude_id;

    IF v_remaining_masters = 0 THEN
        RAISE EXCEPTION '%', p_error_message;
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.assert_other_active_master_admin_exists(uuid, text) FROM PUBLIC;


-- =============================================================================
-- SECTION 1: Harden check_role_update_authorization() (BEFORE UPDATE trigger)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.check_role_update_authorization()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_caller                uuid := auth.uid();
    v_caller_active_master  boolean := false;
    v_is_employee_lifecycle boolean := (
        COALESCE(current_setting('app.employee_deactivation', true), 'off') = 'on'
        OR COALESCE(current_setting('app.employee_status_change', true), 'off') = 'on'
    );
BEGIN
    IF v_caller IS NOT NULL THEN
        SELECT EXISTS (
            SELECT 1 FROM public.user_profiles
            WHERE  id = v_caller
              AND  role_id = 'master_admin'
              AND  COALESCE(is_active, false) = true
        ) INTO v_caller_active_master;
    END IF;

    -- 1. Universal Hard Floor: NEVER leave the system with 0 active master_admins.
    --    Covers direct updates, RPCs, and handle_employee_sync cascades.
    IF OLD.role_id = 'master_admin'
       AND COALESCE(OLD.is_active, false) = true
       AND (
           NEW.role_id IS DISTINCT FROM 'master_admin'
           OR COALESCE(NEW.is_active, false) = false
       ) THEN
        PERFORM public.assert_other_active_master_admin_exists(
            OLD.id,
            'Protected: Cannot deactivate or demote the last active Master Admin account.'
        );
    END IF;

    -- 2. Self-Lockout Guard (authenticated app callers):
    --    A user cannot deactivate themselves, and a Master Admin cannot demote themselves.
    IF v_caller IS NOT NULL AND v_caller = OLD.id THEN
        IF COALESCE(OLD.is_active, false) = true AND COALESCE(NEW.is_active, false) = false THEN
            RAISE EXCEPTION 'Protected: You cannot deactivate your own account.';
        END IF;

        IF OLD.role_id = 'master_admin' AND NEW.role_id IS DISTINCT FROM 'master_admin' THEN
            RAISE EXCEPTION 'Protected: Master Admins cannot demote their own account.';
        END IF;
    END IF;

    -- 3. Protect is_active mutations:
    --    Only active Master Admins, trusted employee lifecycle RPCs, or service-role
    --    (v_caller IS NULL) may flip is_active.
    IF OLD.is_active IS DISTINCT FROM NEW.is_active THEN
        IF v_caller IS NOT NULL
           AND NOT v_caller_active_master
           AND NOT v_is_employee_lifecycle THEN
            RAISE EXCEPTION 'Unauthorized: Changing account active status is restricted to Master Admins.';
        END IF;
    END IF;

    -- 4. Protect role_id mutations:
    IF OLD.role_id IS DISTINCT FROM NEW.role_id THEN
        -- 4a. Active Master Admins can change other users' roles (self-demotion & last-master already blocked above)
        IF v_caller_active_master THEN
            RETURN NEW;
        END IF;

        -- 4b. Self-onboarding exception ONLY when OLD.role_id IS NULL (never demote an existing role)
        IF v_caller = NEW.id AND OLD.role_id IS NULL AND NEW.role_id = 'vertical_viewer' THEN
            RETURN NEW;
        END IF;

        -- 4c. Approved employee deactivation (set ONLY inside employee lifecycle RPCs)
        IF COALESCE(current_setting('app.employee_deactivation', true), 'off') = 'on'
           AND NEW.role_id = 'vertical_viewer'
           AND NEW.is_active = false THEN
            RETURN NEW;
        END IF;

        RAISE EXCEPTION 'Unauthorized: Level elevation to "%" is restricted to Master Admins.', NEW.role_id;
    END IF;

    RETURN NEW;
END;
$$;


-- =============================================================================
-- SECTION 2: Protect last active Master Admin from DELETE (e.g. purge_user)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.protect_last_master_admin_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
    IF auth.uid() IS NOT NULL AND auth.uid() = OLD.id THEN
        RAISE EXCEPTION 'Protected: You cannot delete your own account.';
    END IF;

    IF OLD.role_id = 'master_admin' AND COALESCE(OLD.is_active, false) = true THEN
        PERFORM public.assert_other_active_master_admin_exists(
            OLD.id,
            'Protected: Cannot delete the last active Master Admin account.'
        );
    END IF;

    RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_last_master_admin_delete ON public.user_profiles;
CREATE TRIGGER trg_protect_last_master_admin_delete
    BEFORE DELETE ON public.user_profiles
    FOR EACH ROW EXECUTE FUNCTION public.protect_last_master_admin_delete();


-- =============================================================================
-- SECTION 3: Harden deactivate_user() RPC with early self & last-master guards
-- =============================================================================
CREATE OR REPLACE FUNCTION public.deactivate_user(
    p_target_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_caller_active_master boolean := false;
    v_old_profile          jsonb;
    v_target_role          text;
    v_target_active        boolean;
BEGIN
    -- STEP 1: Active Master Admin authorization guard
    SELECT EXISTS (
        SELECT 1 FROM public.user_profiles
        WHERE  id = auth.uid()
          AND  role_id = 'master_admin'
          AND  COALESCE(is_active, false) = true
    ) INTO v_caller_active_master;

    IF NOT v_caller_active_master THEN
        RAISE EXCEPTION 'Unauthorized: Only active Master Admins can deactivate users.';
    END IF;

    -- STEP 1b: Self-deactivation guard
    IF p_target_id = auth.uid() THEN
        RAISE EXCEPTION 'Protected: You cannot deactivate your own account.';
    END IF;

    -- STEP 2: Snapshot old state & check last-Master-Admin guard before wiping access
    SELECT to_jsonb(p), p.role_id, COALESCE(p.is_active, false)
    INTO   v_old_profile, v_target_role, v_target_active
    FROM   public.user_profiles p
    WHERE  id = p_target_id;

    IF v_old_profile IS NULL THEN
        RAISE EXCEPTION 'Target user profile not found.';
    END IF;

    IF v_target_role = 'master_admin' AND v_target_active THEN
        PERFORM public.assert_other_active_master_admin_exists(
            p_target_id,
            'Protected: Cannot deactivate the last active Master Admin account.'
        );
    END IF;

    -- STEP 3: Wipe all granular access grants
    DELETE FROM public.vertical_access WHERE user_id = p_target_id;
    DELETE FROM public.feature_access  WHERE user_id = p_target_id;

    -- STEP 4: Demote and deactivate the profile
    UPDATE public.user_profiles
    SET    is_active   = false,
           role_id     = 'vertical_viewer',
           updated_at  = now()
    WHERE  id = p_target_id;

    -- STEP 5: Audit log
    INSERT INTO public.security_audit_logs
           (actor_id,    target_id,    action,             old_payload,    new_payload)
    VALUES (auth.uid(),  p_target_id,  'USER_DEACTIVATED',  v_old_profile,
            jsonb_build_object('is_active', false, 'role_id', 'vertical_viewer'));
END;
$$;


-- =============================================================================
-- SECTION 4: Harden sync_user_permissions() RPC with early self & last-master guards
-- =============================================================================
CREATE OR REPLACE FUNCTION public.sync_user_permissions(
    p_target_id  uuid,
    p_role_id    text,
    p_v_access   jsonb,
    p_f_access   jsonb,
    p_is_active  boolean DEFAULT true
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_caller_active_master boolean := false;
    v_effective_is_active  boolean := COALESCE(p_is_active, true);
    v_old_profile          jsonb;
    v_old_v_access         jsonb;
    v_old_f_access         jsonb;
    v_target_role          text;
    v_target_active        boolean;
    item                   jsonb;
BEGIN
    -- STEP 0: Active Master Admin authorization guard
    SELECT EXISTS (
        SELECT 1 FROM public.user_profiles
        WHERE  id = auth.uid()
          AND  role_id = 'master_admin'
          AND  COALESCE(is_active, false) = true
    ) INTO v_caller_active_master;

    IF NOT v_caller_active_master THEN
        RAISE EXCEPTION 'Unauthorized: Only active Master Admins can sync permissions.';
    END IF;

    -- STEP 0b: Self-lockout guard
    IF p_target_id = auth.uid() THEN
        IF NOT v_effective_is_active THEN
            RAISE EXCEPTION 'Protected: You cannot deactivate your own account.';
        END IF;
        IF p_role_id IS DISTINCT FROM 'master_admin' THEN
            RAISE EXCEPTION 'Protected: Master Admins cannot demote their own account.';
        END IF;
    END IF;

    -- STEP 1: Capture old state for auditing & verify last-Master-Admin floor
    SELECT to_jsonb(p), p.role_id, COALESCE(p.is_active, false)
    INTO   v_old_profile, v_target_role, v_target_active
    FROM   public.user_profiles p
    WHERE  id = p_target_id;

    IF v_old_profile IS NULL THEN
        RAISE EXCEPTION 'Target user profile not found.';
    END IF;

    IF v_target_role = 'master_admin'
       AND v_target_active
       AND (p_role_id IS DISTINCT FROM 'master_admin' OR NOT v_effective_is_active) THEN
        PERFORM public.assert_other_active_master_admin_exists(
            p_target_id,
            'Protected: Cannot deactivate or demote the last active Master Admin account.'
        );
    END IF;

    SELECT jsonb_agg(to_jsonb(v)) INTO v_old_v_access FROM public.vertical_access v WHERE user_id = p_target_id;
    SELECT jsonb_agg(to_jsonb(f)) INTO v_old_f_access FROM public.feature_access  f WHERE user_id = p_target_id;

    -- STEP 2: Wipe existing granular access grants
    DELETE FROM public.vertical_access WHERE user_id = p_target_id;
    DELETE FROM public.feature_access  WHERE user_id = p_target_id;

    -- STEP 3: Update the profile row — role AND is_active flag atomically
    UPDATE public.user_profiles
    SET    role_id    = p_role_id,
           is_active  = v_effective_is_active,
           updated_at = now()
    WHERE  id = p_target_id;

    -- STEP 4 & 5: Insert new access grants — only if user is being kept active.
    IF v_effective_is_active THEN
        FOR item IN SELECT * FROM jsonb_array_elements(p_v_access)
        LOOP
            IF item->>'access_level' != 'none' THEN
                INSERT INTO public.vertical_access (user_id, vertical_id, access_level)
                VALUES (p_target_id, item->>'vertical_id', item->>'access_level');
            END IF;
        END LOOP;

        FOR item IN SELECT * FROM jsonb_array_elements(p_f_access)
        LOOP
            IF item->>'access_level' IS NOT NULL THEN
                INSERT INTO public.feature_access (user_id, vertical_id, feature_id, access_level)
                VALUES (
                    p_target_id,
                    item->>'vertical_id',
                    item->>'feature_id',
                    item->>'access_level'
                );
            END IF;
        END LOOP;
    END IF;

    -- STEP 6: Audit log
    INSERT INTO public.security_audit_logs
           (actor_id,   target_id,   action,      old_payload,  new_payload)
    VALUES (auth.uid(), p_target_id, 'PERM_SYNC',
            jsonb_build_object('profile', v_old_profile, 'v_access', v_old_v_access, 'f_access', v_old_f_access),
            jsonb_build_object('role_id', p_role_id, 'is_active', v_effective_is_active, 'v_access', p_v_access, 'f_access', p_f_access));
END;
$$;


-- =============================================================================
-- SECTION 5: Evolution Ledger & Schema Reload
-- =============================================================================
INSERT INTO public.database_evolution_log (migration_name, summary, affected_tables)
VALUES (
    '20261215100000_protect_master_admin_and_is_active',
    'Defense-in-depth Master Admin & is_active protection: (1) row-locked helper assert_other_active_master_admin_exists() prevents concurrent mutual-deactivation races; (2) check_role_update_authorization() guards is_active, restricts self-onboarding role_id exception to OLD.role_id IS NULL, blocks self-deactivation/self-demotion, and enforces the last-active-Master-Admin floor across all UPDATE paths including employee status cascades; (3) trg_protect_last_master_admin_delete blocks deleting self or the last active Master Admin; (4) deactivate_user() and sync_user_permissions() enforce explicit early active-caller, self-lockout, and last-Master-Admin guards.',
    ARRAY['user_profiles', 'vertical_access', 'feature_access', 'security_audit_logs']
)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
