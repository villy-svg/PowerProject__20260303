-- =========================================================================
-- Billing — Split Meter Readings & Meter Setup RBAC at Postgres RLS Level
-- =========================================================================
-- Summary:
--   - Introduces public.get_billing_feature_permission_level(p_feature_id text)
--     to compute LEAST(BILLING vertical_access, optional feature_access).
--   - Keeps public.get_billing_meter_permission_level() delegating to
--     'canAccessMeterReadings' for 100% backward compatibility.
--   - Adds public.get_billing_meter_setup_permission_level() delegating to
--     'canAccessMeterSetup'.
--   - Splits RLS policies on billing_hub_meters, billing_meter_assignment_history,
--     and billing_tentative_partners so Meter Readings and Meter Setup can be
--     permissioned independently without breaking cross-board read dependencies.
--
-- Skill Compliance:
--   - database-migration-policy (§2 Idempotent, §3 Timestamped, §5 NOTIFY pgrst)
--   - rbac-security-system (§3 Hardened SECURITY DEFINER + search_path lock)
-- =========================================================================

-- 1. Generalized Billing feature-level RBAC helper
CREATE OR REPLACE FUNCTION public.get_billing_feature_permission_level(p_feature_id text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid           uuid := auth.uid();
  v_role_id       text;
  v_is_active     boolean;
  v_vertical_lvl  text;
  v_feature_lvl   text;
  v_v_rank        integer;
  v_f_rank        integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN 'none';
  END IF;

  SELECT LOWER(TRIM(COALESCE(role_id, ''))), COALESCE(is_active, false)
  INTO v_role_id, v_is_active
  FROM public.user_profiles
  WHERE id = v_uid;

  IF NOT FOUND OR NOT v_is_active THEN
    RETURN 'none';
  END IF;

  -- Active master roles map directly to their global tier
  IF v_role_id = 'master_admin' THEN RETURN 'admin';
  ELSIF v_role_id = 'master_editor' THEN RETURN 'editor';
  ELSIF v_role_id = 'master_contributor' THEN RETURN 'contributor';
  ELSIF v_role_id = 'master_viewer' THEN RETURN 'viewer';
  END IF;

  -- Require explicit BILLING vertical_access row (no implicit 'viewer' fallback)
  SELECT LOWER(TRIM(va.access_level))
  INTO v_vertical_lvl
  FROM public.vertical_access va
  WHERE va.user_id = v_uid
    AND UPPER(TRIM(va.vertical_id)) = 'BILLING'
  LIMIT 1;

  IF v_vertical_lvl IS NULL OR v_vertical_lvl = 'none' THEN
    RETURN 'none';
  END IF;

  -- Intersect with optional feature_access override for p_feature_id
  SELECT LOWER(TRIM(fa.access_level))
  INTO v_feature_lvl
  FROM public.feature_access fa
  WHERE fa.user_id = v_uid
    AND UPPER(TRIM(fa.vertical_id)) = 'BILLING'
    AND fa.feature_id = p_feature_id
  LIMIT 1;

  v_feature_lvl := COALESCE(v_feature_lvl, v_vertical_lvl);

  v_v_rank := CASE v_vertical_lvl
    WHEN 'admin' THEN 4
    WHEN 'editor' THEN 3
    WHEN 'contributor' THEN 2
    WHEN 'viewer' THEN 1
    ELSE 0
  END;

  v_f_rank := CASE v_feature_lvl
    WHEN 'admin' THEN 4
    WHEN 'editor' THEN 3
    WHEN 'contributor' THEN 2
    WHEN 'viewer' THEN 1
    ELSE 0
  END;

  RETURN CASE LEAST(v_v_rank, v_f_rank)
    WHEN 4 THEN 'admin'
    WHEN 3 THEN 'editor'
    WHEN 2 THEN 'contributor'
    WHEN 1 THEN 'viewer'
    ELSE 'none'
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.get_billing_feature_permission_level(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_billing_feature_permission_level(text) TO authenticated;

-- 2. Meter Readings helper (backward-compatible wrapper)
CREATE OR REPLACE FUNCTION public.get_billing_meter_permission_level()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT public.get_billing_feature_permission_level('canAccessMeterReadings');
$$;

REVOKE ALL ON FUNCTION public.get_billing_meter_permission_level() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_billing_meter_permission_level() TO authenticated;

-- 3. Meter Setup helper
CREATE OR REPLACE FUNCTION public.get_billing_meter_setup_permission_level()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT public.get_billing_feature_permission_level('canAccessMeterSetup');
$$;

REVOKE ALL ON FUNCTION public.get_billing_meter_setup_permission_level() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_billing_meter_setup_permission_level() TO authenticated;

-- 4. Update RLS on billing_hub_meters
--    - SELECT: permitted for either Meter Readings (viewer+) or Meter Setup (viewer+)
--    - INSERT: permitted for Meter Setup (contributor+)
--    - UPDATE: permitted for Meter Setup (editor+)
--    - DELETE: permitted for Meter Setup (admin)
DROP POLICY IF EXISTS "Permit SELECT on billing_hub_meters" ON public.billing_hub_meters;
CREATE POLICY "Permit SELECT on billing_hub_meters"
  ON public.billing_hub_meters
  FOR SELECT
  USING (
    public.get_billing_meter_permission_level() IN ('viewer', 'contributor', 'editor', 'admin')
    OR public.get_billing_meter_setup_permission_level() IN ('viewer', 'contributor', 'editor', 'admin')
  );

DROP POLICY IF EXISTS "Permit INSERT on billing_hub_meters" ON public.billing_hub_meters;
CREATE POLICY "Permit INSERT on billing_hub_meters"
  ON public.billing_hub_meters
  FOR INSERT
  WITH CHECK (
    public.get_billing_meter_setup_permission_level() IN ('contributor', 'editor', 'admin')
  );

DROP POLICY IF EXISTS "Permit UPDATE on billing_hub_meters" ON public.billing_hub_meters;
CREATE POLICY "Permit UPDATE on billing_hub_meters"
  ON public.billing_hub_meters
  FOR UPDATE
  USING (
    public.get_billing_meter_setup_permission_level() IN ('editor', 'admin')
  )
  WITH CHECK (
    public.get_billing_meter_setup_permission_level() IN ('editor', 'admin')
  );

DROP POLICY IF EXISTS "Permit DELETE on billing_hub_meters" ON public.billing_hub_meters;
CREATE POLICY "Permit DELETE on billing_hub_meters"
  ON public.billing_hub_meters
  FOR DELETE
  USING (
    public.get_billing_meter_setup_permission_level() = 'admin'
  );

-- 5. Update RLS on billing_meter_assignment_history
--    - SELECT: permitted for either Meter Readings (viewer+) or Meter Setup (viewer+)
--    - INSERT: permitted for Meter Setup (editor+)
DROP POLICY IF EXISTS "Permit SELECT on billing_meter_assignment_history" ON public.billing_meter_assignment_history;
CREATE POLICY "Permit SELECT on billing_meter_assignment_history"
  ON public.billing_meter_assignment_history
  FOR SELECT
  USING (
    public.get_billing_meter_permission_level() IN ('viewer', 'contributor', 'editor', 'admin')
    OR public.get_billing_meter_setup_permission_level() IN ('viewer', 'contributor', 'editor', 'admin')
  );

DROP POLICY IF EXISTS "Permit INSERT on billing_meter_assignment_history" ON public.billing_meter_assignment_history;
CREATE POLICY "Permit INSERT on billing_meter_assignment_history"
  ON public.billing_meter_assignment_history
  FOR INSERT
  WITH CHECK (
    public.get_billing_meter_setup_permission_level() IN ('editor', 'admin')
  );

-- 6. Update RLS on billing_tentative_partners
--    - SELECT: permitted for either Meter Readings (viewer+) or Meter Setup (viewer+)
--    - INSERT / UPDATE / DELETE: permitted for Meter Readings (admin) or Meter Setup (admin)
DROP POLICY IF EXISTS "Permit SELECT on billing_tentative_partners" ON public.billing_tentative_partners;
CREATE POLICY "Permit SELECT on billing_tentative_partners"
  ON public.billing_tentative_partners
  FOR SELECT
  USING (
    public.get_billing_meter_permission_level() IN ('viewer', 'contributor', 'editor', 'admin')
    OR public.get_billing_meter_setup_permission_level() IN ('viewer', 'contributor', 'editor', 'admin')
  );

DROP POLICY IF EXISTS "Permit INSERT on billing_tentative_partners" ON public.billing_tentative_partners;
CREATE POLICY "Permit INSERT on billing_tentative_partners"
  ON public.billing_tentative_partners
  FOR INSERT
  WITH CHECK (
    public.get_billing_meter_permission_level() = 'admin'
    OR public.get_billing_meter_setup_permission_level() = 'admin'
  );

DROP POLICY IF EXISTS "Permit UPDATE on billing_tentative_partners" ON public.billing_tentative_partners;
CREATE POLICY "Permit UPDATE on billing_tentative_partners"
  ON public.billing_tentative_partners
  FOR UPDATE
  USING (
    public.get_billing_meter_permission_level() = 'admin'
    OR public.get_billing_meter_setup_permission_level() = 'admin'
  )
  WITH CHECK (
    public.get_billing_meter_permission_level() = 'admin'
    OR public.get_billing_meter_setup_permission_level() = 'admin'
  );

DROP POLICY IF EXISTS "Permit DELETE on billing_tentative_partners" ON public.billing_tentative_partners;
CREATE POLICY "Permit DELETE on billing_tentative_partners"
  ON public.billing_tentative_partners
  FOR DELETE
  USING (
    public.get_billing_meter_permission_level() = 'admin'
    OR public.get_billing_meter_setup_permission_level() = 'admin'
  );

-- 7. Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
