-- =========================================================================
-- Migration: 20261205121000_billing_meter_readings_foundation.sql
-- Feature:   Sub-Runbook 1A — BILLING Vertical Unlock (Meter Readings Only)
--            + Permanent Meter Readings Schema + Media-Only Private Bucket
--
-- Scope Guardrail:
--   - Unlocks BILLING vertical for Meter Readings (canAccessMeterReadings).
--   - Zoho Draft Invoicing remains locked & plugged out (0 Zoho API calls).
--   - Table data stays live in Postgres permanently (never archived out).
--   - Only binary images in links[] are eligible for future cold offload.
--   - All 5 tables include spare extra_data JSONB NOT NULL DEFAULT '{}'::jsonb.
--
-- Skill Compliance:
--   - database-table-naming-convention (billing_*)
--   - database-migration-policy (§2 Idempotent, §3 Timestamped, §5 NOTIFY pgrst)
--   - rbac-security-system (§3 Hardened SECURITY DEFINER + search_path lock)
-- =========================================================================

-- 1. Ensure BILLING vertical exists and is unlocked in public.verticals
INSERT INTO public.verticals (id, label, "order", locked)
VALUES ('BILLING', 'Billing', 3, false)
ON CONFLICT (id) DO UPDATE
SET label = EXCLUDED.label,
    locked = false;

-- 2. Hardened RBAC helper for Billing / Meter Readings
--    Requires active user_profiles, explicit BILLING vertical_access, and
--    intersects with optional canAccessMeterReadings feature_access override.
CREATE OR REPLACE FUNCTION public.get_billing_meter_permission_level()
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

  -- Intersect with optional feature_access override for canAccessMeterReadings
  SELECT LOWER(TRIM(fa.access_level))
  INTO v_feature_lvl
  FROM public.feature_access fa
  WHERE fa.user_id = v_uid
    AND UPPER(TRIM(fa.vertical_id)) = 'BILLING'
    AND fa.feature_id = 'canAccessMeterReadings'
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

REVOKE ALL ON FUNCTION public.get_billing_meter_permission_level() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_billing_meter_permission_level() TO authenticated;

-- 3. Table 1: billing_tentative_partners
--    Admin-maintained partner list ready to link to future PARTNERS vertical.
CREATE TABLE IF NOT EXISTS public.billing_tentative_partners (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  partner_code text NOT NULL UNIQUE,
  partner_name text NOT NULL,
  whatsapp_tag text NOT NULL
    CHECK (whatsapp_tag ~ '^#[A-Za-z0-9]+$'),
  mapped_partner_id uuid,
  extra_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_billing_tentative_partners_active
  ON public.billing_tentative_partners (is_active, partner_name);

ALTER TABLE public.billing_tentative_partners ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Permit SELECT on billing_tentative_partners" ON public.billing_tentative_partners;
CREATE POLICY "Permit SELECT on billing_tentative_partners"
  ON public.billing_tentative_partners
  FOR SELECT
  USING (public.get_billing_meter_permission_level() IN ('viewer', 'contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit INSERT on billing_tentative_partners" ON public.billing_tentative_partners;
CREATE POLICY "Permit INSERT on billing_tentative_partners"
  ON public.billing_tentative_partners
  FOR INSERT
  WITH CHECK (public.get_billing_meter_permission_level() = 'admin');

DROP POLICY IF EXISTS "Permit UPDATE on billing_tentative_partners" ON public.billing_tentative_partners;
CREATE POLICY "Permit UPDATE on billing_tentative_partners"
  ON public.billing_tentative_partners
  FOR UPDATE
  USING (public.get_billing_meter_permission_level() = 'admin')
  WITH CHECK (public.get_billing_meter_permission_level() = 'admin');

DROP POLICY IF EXISTS "Permit DELETE on billing_tentative_partners" ON public.billing_tentative_partners;
CREATE POLICY "Permit DELETE on billing_tentative_partners"
  ON public.billing_tentative_partners
  FOR DELETE
  USING (public.get_billing_meter_permission_level() = 'admin');

-- 4. Table 2: billing_hub_meters
--    Physical meter asset registry supporting 20-30+ meters/hub, relocation,
--    and irreversible spoilt_retired terminal state.
CREATE TABLE IF NOT EXISTS public.billing_hub_meters (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  hub_id uuid REFERENCES public.hubs(id) ON DELETE RESTRICT,
  meter_code text NOT NULL,
  serial_number text,
  meter_label text NOT NULL,
  meter_group text,
  default_tentative_partner_id uuid REFERENCES public.billing_tentative_partners(id) ON DELETE SET NULL,
  unit text NOT NULL DEFAULT 'kWh',
  multiplier numeric(10, 4) NOT NULL DEFAULT 1
    CHECK (multiplier > 0),
  display_order integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'spare', 'spoilt_retired')),
  retired_at timestamp with time zone,
  retired_reason text,
  extra_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT chk_billing_hub_meters_active_requires_hub
    CHECK (status <> 'active' OR hub_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_hub_meters_active_code
  ON public.billing_hub_meters (hub_id, meter_code)
  WHERE status = 'active' AND hub_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_hub_meters_serial
  ON public.billing_hub_meters (serial_number)
  WHERE serial_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_billing_hub_meters_hub_status
  ON public.billing_hub_meters (hub_id, status, display_order);

-- Enforce one-way terminal state: spoilt_retired meters cannot be reactivated or relocated
CREATE OR REPLACE FUNCTION public.prevent_spoilt_meter_reactivation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF OLD.status = 'spoilt_retired' THEN
    IF NEW.status <> 'spoilt_retired' THEN
      RAISE EXCEPTION 'A spoilt_retired meter cannot be reactivated or moved back to spare/active.';
    END IF;
    IF NEW.hub_id IS DISTINCT FROM OLD.hub_id THEN
      RAISE EXCEPTION 'A spoilt_retired meter cannot be relocated to another hub.';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_spoilt_meter_reactivation ON public.billing_hub_meters;
CREATE TRIGGER trg_prevent_spoilt_meter_reactivation
  BEFORE UPDATE ON public.billing_hub_meters
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_spoilt_meter_reactivation();

ALTER TABLE public.billing_hub_meters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Permit SELECT on billing_hub_meters" ON public.billing_hub_meters;
CREATE POLICY "Permit SELECT on billing_hub_meters"
  ON public.billing_hub_meters
  FOR SELECT
  USING (public.get_billing_meter_permission_level() IN ('viewer', 'contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit INSERT on billing_hub_meters" ON public.billing_hub_meters;
CREATE POLICY "Permit INSERT on billing_hub_meters"
  ON public.billing_hub_meters
  FOR INSERT
  WITH CHECK (public.get_billing_meter_permission_level() IN ('editor', 'admin'));

DROP POLICY IF EXISTS "Permit UPDATE on billing_hub_meters" ON public.billing_hub_meters;
CREATE POLICY "Permit UPDATE on billing_hub_meters"
  ON public.billing_hub_meters
  FOR UPDATE
  USING (public.get_billing_meter_permission_level() IN ('editor', 'admin'))
  WITH CHECK (public.get_billing_meter_permission_level() IN ('editor', 'admin'));

DROP POLICY IF EXISTS "Permit DELETE on billing_hub_meters" ON public.billing_hub_meters;
CREATE POLICY "Permit DELETE on billing_hub_meters"
  ON public.billing_hub_meters
  FOR DELETE
  USING (public.get_billing_meter_permission_level() = 'admin');

-- 5. Table 3: billing_meter_assignment_history
--    Immutable audit log of meter relocations between Hubs or Partners.
CREATE TABLE IF NOT EXISTS public.billing_meter_assignment_history (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  meter_id uuid NOT NULL REFERENCES public.billing_hub_meters(id) ON DELETE RESTRICT,
  from_hub_id uuid REFERENCES public.hubs(id) ON DELETE RESTRICT,
  to_hub_id uuid REFERENCES public.hubs(id) ON DELETE RESTRICT,
  from_tentative_partner_id uuid REFERENCES public.billing_tentative_partners(id) ON DELETE SET NULL,
  to_tentative_partner_id uuid REFERENCES public.billing_tentative_partners(id) ON DELETE SET NULL,
  handoff_reading numeric(14, 3),
  reason text,
  extra_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  moved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  moved_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_billing_meter_assignment_history_meter
  ON public.billing_meter_assignment_history (meter_id, moved_at DESC);

ALTER TABLE public.billing_meter_assignment_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Permit SELECT on billing_meter_assignment_history" ON public.billing_meter_assignment_history;
CREATE POLICY "Permit SELECT on billing_meter_assignment_history"
  ON public.billing_meter_assignment_history
  FOR SELECT
  USING (public.get_billing_meter_permission_level() IN ('viewer', 'contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit INSERT on billing_meter_assignment_history" ON public.billing_meter_assignment_history;
CREATE POLICY "Permit INSERT on billing_meter_assignment_history"
  ON public.billing_meter_assignment_history
  FOR INSERT
  WITH CHECK (public.get_billing_meter_permission_level() IN ('editor', 'admin'));

-- 6. Table 4: billing_meter_readings
--    Permanent Postgres ledger of all captured meter readings.
CREATE TABLE IF NOT EXISTS public.billing_meter_readings (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  hub_id uuid NOT NULL REFERENCES public.hubs(id) ON DELETE RESTRICT,
  meter_id uuid REFERENCES public.billing_hub_meters(id) ON DELETE RESTRICT,
  tentative_partner_id uuid REFERENCES public.billing_tentative_partners(id) ON DELETE RESTRICT,
  reading_date date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::date),
  entry_type text NOT NULL DEFAULT 'standard'
    CHECK (entry_type IN ('standard', 'baseline', 'admin_backfill', 'unable_to_read', 'unlisted_meter_flag')),
  submitted_reading numeric(14, 3),
  previous_reading numeric(14, 3),
  units_consumed numeric(14, 3),
  is_meter_reset boolean NOT NULL DEFAULT false,
  anomaly_flags jsonb NOT NULL DEFAULT '[]'::jsonb,
  links jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text,
  extra_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending_approval'
    CHECK (status IN ('pending_approval', 'approved', 'rejected', 'revision_requested', 'superseded')),
  superseded_by uuid REFERENCES public.billing_meter_readings(id) ON DELETE SET NULL,
  client_submission_id uuid UNIQUE,
  submitted_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  submitted_at timestamp with time zone NOT NULL DEFAULT now(),
  shared_to_whatsapp_at timestamp with time zone,
  whatsapp_caption_snapshot text,
  -- Maker-Checker columns (activated in Sub-Runbook 1D)
  approved_reading numeric(14, 3),
  approved_tentative_partner_id uuid REFERENCES public.billing_tentative_partners(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at timestamp with time zone,
  correction_reason text,
  rejection_reason text,
  -- Phase 3 reserved Google Sheets sync columns (nullable, unused in Phase 1)
  sheet_sync_status text,
  sheet_spreadsheet_id text,
  sheet_tab_name text,
  sheet_row_number integer,
  sheet_synced_at timestamp with time zone,
  sheet_sync_error text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT chk_billing_readings_meter_required
    CHECK (entry_type = 'unlisted_meter_flag' OR meter_id IS NOT NULL),
  CONSTRAINT chk_billing_readings_partner_required
    CHECK (entry_type = 'unlisted_meter_flag' OR tentative_partner_id IS NOT NULL),
  CONSTRAINT chk_billing_readings_value_required
    CHECK (entry_type IN ('unable_to_read', 'unlisted_meter_flag') OR submitted_reading IS NOT NULL),
  CONSTRAINT chk_billing_readings_photo_required
    CHECK (
      entry_type IN ('baseline', 'admin_backfill')
      OR (jsonb_typeof(links) = 'array' AND jsonb_array_length(links) >= 1)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_meter_readings_approved_meter_date
  ON public.billing_meter_readings (meter_id, reading_date)
  WHERE status = 'approved' AND meter_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_billing_meter_readings_hub_date
  ON public.billing_meter_readings (hub_id, reading_date DESC);

CREATE INDEX IF NOT EXISTS idx_billing_meter_readings_meter_date
  ON public.billing_meter_readings (meter_id, reading_date DESC);

CREATE INDEX IF NOT EXISTS idx_billing_meter_readings_status
  ON public.billing_meter_readings (status, submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_billing_meter_readings_partner
  ON public.billing_meter_readings (tentative_partner_id, reading_date DESC);

ALTER TABLE public.billing_meter_readings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Permit SELECT on billing_meter_readings" ON public.billing_meter_readings;
CREATE POLICY "Permit SELECT on billing_meter_readings"
  ON public.billing_meter_readings
  FOR SELECT
  USING (public.get_billing_meter_permission_level() IN ('viewer', 'contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit INSERT on billing_meter_readings" ON public.billing_meter_readings;
CREATE POLICY "Permit INSERT on billing_meter_readings"
  ON public.billing_meter_readings
  FOR INSERT
  WITH CHECK (public.get_billing_meter_permission_level() IN ('contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit UPDATE on billing_meter_readings" ON public.billing_meter_readings;
CREATE POLICY "Permit UPDATE on billing_meter_readings"
  ON public.billing_meter_readings
  FOR UPDATE
  USING (public.get_billing_meter_permission_level() IN ('editor', 'admin'))
  WITH CHECK (public.get_billing_meter_permission_level() IN ('editor', 'admin'));

DROP POLICY IF EXISTS "Permit DELETE on billing_meter_readings" ON public.billing_meter_readings;
CREATE POLICY "Permit DELETE on billing_meter_readings"
  ON public.billing_meter_readings
  FOR DELETE
  USING (public.get_billing_meter_permission_level() = 'admin');

-- 7. Table 5: billing_meter_reading_events
--    Immutable append-only audit trail for every reading transition.
CREATE TABLE IF NOT EXISTS public.billing_meter_reading_events (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  reading_id uuid NOT NULL REFERENCES public.billing_meter_readings(id) ON DELETE CASCADE,
  action text NOT NULL,
  from_status text,
  to_status text,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reason text,
  extra_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_billing_meter_reading_events_reading
  ON public.billing_meter_reading_events (reading_id, created_at DESC);

ALTER TABLE public.billing_meter_reading_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Permit SELECT on billing_meter_reading_events" ON public.billing_meter_reading_events;
CREATE POLICY "Permit SELECT on billing_meter_reading_events"
  ON public.billing_meter_reading_events
  FOR SELECT
  USING (public.get_billing_meter_permission_level() IN ('viewer', 'contributor', 'editor', 'admin'));

DROP POLICY IF EXISTS "Permit INSERT on billing_meter_reading_events" ON public.billing_meter_reading_events;
CREATE POLICY "Permit INSERT on billing_meter_reading_events"
  ON public.billing_meter_reading_events
  FOR INSERT
  WITH CHECK (public.get_billing_meter_permission_level() IN ('contributor', 'editor', 'admin'));

-- 8. Private Storage Bucket: billing-meter-photos (Media-Only Hot -> Cold Ready)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'billing-meter-photos',
  'billing-meter-photos',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

DROP POLICY IF EXISTS "Billing meter photos SELECT" ON storage.objects;
CREATE POLICY "Billing meter photos SELECT"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'billing-meter-photos'
    AND public.get_billing_meter_permission_level() IN ('viewer', 'contributor', 'editor', 'admin')
  );

DROP POLICY IF EXISTS "Billing meter photos INSERT" ON storage.objects;
CREATE POLICY "Billing meter photos INSERT"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'billing-meter-photos'
    AND public.get_billing_meter_permission_level() IN ('contributor', 'editor', 'admin')
  );

DROP POLICY IF EXISTS "Billing meter photos DELETE" ON storage.objects;
CREATE POLICY "Billing meter photos DELETE"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'billing-meter-photos'
    AND public.get_billing_meter_permission_level() = 'admin'
  );

-- 9. Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON public.billing_tentative_partners TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.billing_hub_meters TO authenticated, service_role;
GRANT SELECT, INSERT ON public.billing_meter_assignment_history TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.billing_meter_readings TO authenticated, service_role;
GRANT SELECT, INSERT ON public.billing_meter_reading_events TO authenticated, service_role;

-- 10. Evolution Log & Mandatory PostgREST Schema Reload Kick
INSERT INTO public.database_evolution_log (migration_name, summary, affected_tables)
VALUES (
  '20261205121000_billing_meter_readings_foundation',
  'Sub-Runbook 1A: Unlocked BILLING for Meter Readings (Zoho remains locked), created 5 permanent billing_meter_* tables (all with extra_data JSONB), hardened RLS via get_billing_meter_permission_level(), spoilt_retired terminal trigger, and private billing-meter-photos bucket.',
  ARRAY[
    'verticals',
    'billing_tentative_partners',
    'billing_hub_meters',
    'billing_meter_assignment_history',
    'billing_meter_readings',
    'billing_meter_reading_events'
  ]
)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
