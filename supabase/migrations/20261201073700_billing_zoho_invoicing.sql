-- =========================================================================
-- Migration: 20261201073700_billing_zoho_invoicing.sql
-- Feature:   Dedicated BILLING Vertical + Zoho Books Draft Invoicing
-- Priority:  Minimum Zoho API calls via Supabase-backed catalog cache
--            and local draft invoice audit log.
-- =========================================================================

-- 1. Register dedicated BILLING vertical (idempotent)
INSERT INTO public.verticals (id, label, "order", locked)
VALUES ('BILLING', 'Billing', 3, false)
ON CONFLICT (id) DO UPDATE
SET label = EXCLUDED.label,
    locked = false;

-- 2. Shared Zoho Books Catalog Cache (customers, items, taxes)
--    Populated only on explicit manual sync so browsing/searching uses 0 Zoho API calls.
CREATE TABLE IF NOT EXISTS public.billing_zoho_catalog_cache (
  catalog_type text NOT NULL PRIMARY KEY
    CHECK (catalog_type IN ('customers', 'items', 'taxes')),
  payload jsonb NOT NULL DEFAULT '[]'::jsonb,
  record_count integer NOT NULL DEFAULT 0,
  synced_at timestamp with time zone NOT NULL DEFAULT now(),
  synced_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE public.billing_zoho_catalog_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Permit SELECT on billing_zoho_catalog_cache" ON public.billing_zoho_catalog_cache;
CREATE POLICY "Permit SELECT on billing_zoho_catalog_cache"
  ON public.billing_zoho_catalog_cache
  FOR SELECT
  USING (public.get_user_permission_level('BILLING') IN ('viewer', 'contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit INSERT on billing_zoho_catalog_cache" ON public.billing_zoho_catalog_cache;
CREATE POLICY "Permit INSERT on billing_zoho_catalog_cache"
  ON public.billing_zoho_catalog_cache
  FOR INSERT
  WITH CHECK (public.get_user_permission_level('BILLING') IN ('contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit UPDATE on billing_zoho_catalog_cache" ON public.billing_zoho_catalog_cache;
CREATE POLICY "Permit UPDATE on billing_zoho_catalog_cache"
  ON public.billing_zoho_catalog_cache
  FOR UPDATE
  USING (public.get_user_permission_level('BILLING') IN ('contributor', 'editor', 'admin'))
  WITH CHECK (public.get_user_permission_level('BILLING') IN ('contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit DELETE on billing_zoho_catalog_cache" ON public.billing_zoho_catalog_cache;
CREATE POLICY "Permit DELETE on billing_zoho_catalog_cache"
  ON public.billing_zoho_catalog_cache
  FOR DELETE
  USING (public.get_user_permission_level('BILLING') = 'admin');

-- 3. Local Draft Invoice Audit Log
--    Tracks drafts created from PowerProject (0 Zoho API calls to view history).
CREATE TABLE IF NOT EXISTS public.billing_zoho_draft_invoices (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  idempotency_key text UNIQUE,
  zoho_invoice_id text NOT NULL UNIQUE,
  zoho_invoice_number text NOT NULL,
  zoho_customer_id text NOT NULL,
  customer_name text NOT NULL,
  invoice_date date NOT NULL,
  due_date date,
  reference_number text,
  sub_total numeric(14, 2) NOT NULL DEFAULT 0,
  tax_total numeric(14, 2) NOT NULL DEFAULT 0,
  total_amount numeric(14, 2) NOT NULL DEFAULT 0,
  currency_code text NOT NULL DEFAULT 'INR',
  status text NOT NULL DEFAULT 'draft',
  notes text,
  terms text,
  line_items_summary jsonb NOT NULL DEFAULT '[]'::jsonb,
  zoho_invoice_url text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_billing_zoho_draft_invoices_created_at
  ON public.billing_zoho_draft_invoices (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_billing_zoho_draft_invoices_customer_id
  ON public.billing_zoho_draft_invoices (zoho_customer_id);

ALTER TABLE public.billing_zoho_draft_invoices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Permit SELECT on billing_zoho_draft_invoices" ON public.billing_zoho_draft_invoices;
CREATE POLICY "Permit SELECT on billing_zoho_draft_invoices"
  ON public.billing_zoho_draft_invoices
  FOR SELECT
  USING (public.get_user_permission_level('BILLING') IN ('viewer', 'contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit INSERT on billing_zoho_draft_invoices" ON public.billing_zoho_draft_invoices;
CREATE POLICY "Permit INSERT on billing_zoho_draft_invoices"
  ON public.billing_zoho_draft_invoices
  FOR INSERT
  WITH CHECK (public.get_user_permission_level('BILLING') IN ('contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit UPDATE on billing_zoho_draft_invoices" ON public.billing_zoho_draft_invoices;
CREATE POLICY "Permit UPDATE on billing_zoho_draft_invoices"
  ON public.billing_zoho_draft_invoices
  FOR UPDATE
  USING (public.get_user_permission_level('BILLING') IN ('editor', 'admin'))
  WITH CHECK (public.get_user_permission_level('BILLING') IN ('editor', 'admin'));

DROP POLICY IF EXISTS "Permit DELETE on billing_zoho_draft_invoices" ON public.billing_zoho_draft_invoices;
CREATE POLICY "Permit DELETE on billing_zoho_draft_invoices"
  ON public.billing_zoho_draft_invoices
  FOR DELETE
  USING (public.get_user_permission_level('BILLING') = 'admin');

-- 4. Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON public.billing_zoho_catalog_cache TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.billing_zoho_draft_invoices TO authenticated, service_role;

-- 5. Mandatory PostgREST Schema Reload Kick
NOTIFY pgrst, 'reload schema';
