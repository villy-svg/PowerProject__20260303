-- =========================================================================
-- Migration: 20261202190500_billing_zoho_rls_hardening.sql
-- Purpose:
--   Harden RLS policies on public.billing_zoho_catalog_cache and
--   public.billing_zoho_draft_invoices so they:
--     1. Require an active user_profiles row (is_active = true).
--     2. Require an explicit BILLING vertical_access grant (eliminating the
--        implicit 'viewer' fallback in legacy get_user_permission_level()).
--     3. Enforce the feature_access intersection for canAccessZohoInvoicing
--        (min(BILLING vertical_access, canAccessZohoInvoicing feature_access)),
--        blocking users with an explicit 'none' feature override and requiring
--        Contributor+ for INSERT/UPDATE and Admin for DELETE.
--
-- Skill compliance:
--   database-migration-policy §2 (Idempotent), §3 (Timestamped), §5 (NOTIFY pgrst)
--   rbac-security-system §3 (SECURITY DEFINER + search_path lock)
-- =========================================================================

-- 1. Hardened RBAC helper for Billing / Zoho Draft Invoicing
CREATE OR REPLACE FUNCTION public.get_billing_zoho_permission_level()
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

  -- Intersect with optional feature_access override for canAccessZohoInvoicing
  SELECT LOWER(TRIM(fa.access_level))
  INTO v_feature_lvl
  FROM public.feature_access fa
  WHERE fa.user_id = v_uid
    AND UPPER(TRIM(fa.vertical_id)) = 'BILLING'
    AND fa.feature_id = 'canAccessZohoInvoicing'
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

REVOKE ALL ON FUNCTION public.get_billing_zoho_permission_level() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_billing_zoho_permission_level() TO authenticated;

-- 2. Replace RLS policies on public.billing_zoho_catalog_cache
DROP POLICY IF EXISTS "Permit SELECT on billing_zoho_catalog_cache" ON public.billing_zoho_catalog_cache;
CREATE POLICY "Permit SELECT on billing_zoho_catalog_cache"
  ON public.billing_zoho_catalog_cache
  FOR SELECT
  USING (public.get_billing_zoho_permission_level() IN ('viewer', 'contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit INSERT on billing_zoho_catalog_cache" ON public.billing_zoho_catalog_cache;
CREATE POLICY "Permit INSERT on billing_zoho_catalog_cache"
  ON public.billing_zoho_catalog_cache
  FOR INSERT
  WITH CHECK (public.get_billing_zoho_permission_level() IN ('contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit UPDATE on billing_zoho_catalog_cache" ON public.billing_zoho_catalog_cache;
CREATE POLICY "Permit UPDATE on billing_zoho_catalog_cache"
  ON public.billing_zoho_catalog_cache
  FOR UPDATE
  USING (public.get_billing_zoho_permission_level() IN ('contributor', 'editor', 'admin'))
  WITH CHECK (public.get_billing_zoho_permission_level() IN ('contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit DELETE on billing_zoho_catalog_cache" ON public.billing_zoho_catalog_cache;
CREATE POLICY "Permit DELETE on billing_zoho_catalog_cache"
  ON public.billing_zoho_catalog_cache
  FOR DELETE
  USING (public.get_billing_zoho_permission_level() = 'admin');

-- 3. Replace RLS policies on public.billing_zoho_draft_invoices
DROP POLICY IF EXISTS "Permit SELECT on billing_zoho_draft_invoices" ON public.billing_zoho_draft_invoices;
CREATE POLICY "Permit SELECT on billing_zoho_draft_invoices"
  ON public.billing_zoho_draft_invoices
  FOR SELECT
  USING (public.get_billing_zoho_permission_level() IN ('viewer', 'contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit INSERT on billing_zoho_draft_invoices" ON public.billing_zoho_draft_invoices;
CREATE POLICY "Permit INSERT on billing_zoho_draft_invoices"
  ON public.billing_zoho_draft_invoices
  FOR INSERT
  WITH CHECK (public.get_billing_zoho_permission_level() IN ('contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit UPDATE on billing_zoho_draft_invoices" ON public.billing_zoho_draft_invoices;
CREATE POLICY "Permit UPDATE on billing_zoho_draft_invoices"
  ON public.billing_zoho_draft_invoices
  FOR UPDATE
  USING (public.get_billing_zoho_permission_level() IN ('editor', 'admin'))
  WITH CHECK (public.get_billing_zoho_permission_level() IN ('editor', 'admin'));

DROP POLICY IF EXISTS "Permit DELETE on billing_zoho_draft_invoices" ON public.billing_zoho_draft_invoices;
CREATE POLICY "Permit DELETE on billing_zoho_draft_invoices"
  ON public.billing_zoho_draft_invoices
  FOR DELETE
  USING (public.get_billing_zoho_permission_level() = 'admin');

-- 4. Evolution Log & PostgREST Schema Reload
INSERT INTO public.database_evolution_log (migration_name, summary, affected_tables)
VALUES (
  '20261202190500_billing_zoho_rls_hardening',
  'Hardened RLS on billing_zoho_catalog_cache and billing_zoho_draft_invoices via get_billing_zoho_permission_level(): requires is_active=true, explicit BILLING vertical_access, and canAccessZohoInvoicing feature_access intersection.',
  ARRAY['billing_zoho_catalog_cache', 'billing_zoho_draft_invoices']
)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
