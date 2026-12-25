-- =========================================================================
-- SINGLE-RPC USER PROFILE BOOTSTRAP & REPORTING TREE INDEX
-- Migration: 20261225184500_rpc_get_user_bootstrap.sql
--
-- Collapses the 6-7 sequential/parallel PostgREST queries inside
-- profileService.fetchUserProfile() (including a full `employees` table scan
-- on every boot and foreground resume) into a single STABLE read-only RPC.
--
-- Security / RBAC Parity:
--   - Always scoped to auth.uid() unless caller is master_admin (impersonation).
--   - Read-only (STABLE): missing-profile signup recovery and email-based
--     employee_id self-healing remain handled safely in profileService.js.
--   - Adds partial index on employees(manager_id) so recursive CTE tree walks
--     avoid sequential scans.
-- =========================================================================

-- ─── 1. INDEX FOR REPORTING HIERARCHY RECURSIVE CTE ─────────────────────────
CREATE INDEX IF NOT EXISTS idx_employees_manager_id
  ON public.employees (manager_id)
  WHERE manager_id IS NOT NULL;


-- ─── 2. SINGLE-ROUND-TRIP USER BOOTSTRAP RPC ────────────────────────────────
CREATE OR REPLACE FUNCTION public.rpc_get_user_bootstrap(
  p_target_user_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_target_id UUID;
  v_profile RECORD;
  v_vertical_access JSONB := '[]'::jsonb;
  v_feature_access JSONB := '[]'::jsonb;
  v_role_permissions JSONB := '{}'::jsonb;
  v_employee JSONB := NULL;
  v_reportee_emp_ids UUID[] := ARRAY[]::UUID[];
  v_reportee_user_ids UUID[] := ARRAY[]::UUID[];
BEGIN
  IF v_caller_id IS NULL THEN
    RETURN NULL;
  END IF;

  v_target_id := COALESCE(p_target_user_id, v_caller_id);

  -- Only master_admin may inspect another user's bootstrap payload (impersonation)
  IF v_target_id <> v_caller_id AND NOT public.is_master_admin() THEN
    RAISE EXCEPTION 'Forbidden: insufficient permissions to bootstrap another user profile'
      USING ERRCODE = '42501';
  END IF;

  SELECT id, name, email, role_id, is_active, employee_id
  INTO v_profile
  FROM public.user_profiles
  WHERE id = v_target_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'vertical_id', va.vertical_id,
        'access_level', va.access_level
      )
    ),
    '[]'::jsonb
  )
  INTO v_vertical_access
  FROM public.vertical_access va
  WHERE va.user_id = v_target_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'vertical_id', fa.vertical_id,
        'feature_id', fa.feature_id,
        'access_level', fa.access_level
      )
    ),
    '[]'::jsonb
  )
  INTO v_feature_access
  FROM public.feature_access fa
  WHERE fa.user_id = v_target_id;

  SELECT COALESCE(rp.permissions, '{}'::jsonb)
  INTO v_role_permissions
  FROM public.role_permissions rp
  WHERE rp.role_id = v_profile.role_id;

  IF v_profile.employee_id IS NOT NULL THEN
    SELECT jsonb_build_object(
      'id', e.id,
      'role_id', e.role_id,
      'manager_id', e.manager_id,
      'account_number', e.account_number,
      'ifsc_code', e.ifsc_code,
      'account_name', e.account_name,
      'pan_number', e.pan_number,
      'employee_roles', CASE
        WHEN er.id IS NOT NULL THEN jsonb_build_object(
          'role_code', er.role_code,
          'seniority_level', er.seniority_level
        )
        ELSE NULL
      END
    )
    INTO v_employee
    FROM public.employees e
    LEFT JOIN public.employee_roles er ON er.id = e.role_id
    WHERE e.id = v_profile.employee_id;

    IF v_employee IS NOT NULL THEN
      -- Recursive CTE with cycle protection replaces full-table `employees` download
      WITH RECURSIVE tree AS (
        SELECT e.id, ARRAY[e.id] AS path
        FROM public.employees e
        WHERE e.id = v_profile.employee_id
        UNION ALL
        SELECT child.id, t.path || child.id
        FROM public.employees child
        INNER JOIN tree t ON child.manager_id = t.id
        WHERE NOT (child.id = ANY(t.path))
      )
      SELECT COALESCE(array_agg(DISTINCT id), ARRAY[]::UUID[])
      INTO v_reportee_emp_ids
      FROM tree;

      IF array_length(v_reportee_emp_ids, 1) = 1 THEN
        -- Fast path for non-managers (self only)
        v_reportee_user_ids := ARRAY[v_profile.id];
      ELSIF array_length(v_reportee_emp_ids, 1) > 1 THEN
        SELECT COALESCE(array_agg(DISTINCT up.id), ARRAY[]::UUID[])
        INTO v_reportee_user_ids
        FROM public.user_profiles up
        WHERE up.employee_id = ANY(v_reportee_emp_ids);
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'profile', jsonb_build_object(
      'id', v_profile.id,
      'name', v_profile.name,
      'email', v_profile.email,
      'role_id', v_profile.role_id,
      'is_active', v_profile.is_active,
      'employee_id', v_profile.employee_id
    ),
    'vertical_access', v_vertical_access,
    'feature_access', v_feature_access,
    'role_permissions', COALESCE(v_role_permissions, '{}'::jsonb),
    'employee', v_employee,
    'reportee_employee_ids', to_jsonb(v_reportee_emp_ids),
    'reportee_user_ids', to_jsonb(v_reportee_user_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_get_user_bootstrap(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_get_user_bootstrap(UUID) TO authenticated;


-- ─── 3. POSTGREST SCHEMA RELOAD (MANDATORY) ─────────────────────────────────
NOTIFY pgrst, 'reload schema';
