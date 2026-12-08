-- =========================================================================
-- Migration: 20261206041000_billing_partners_relationship_type.sql
-- Feature:   1) Add partner_type (client / vendor / both) to
--               public.billing_tentative_partners so Accounts/Partners can
--               represent invoiced clients, vendors, or both.
--            2) Restrict baseline & admin_backfill meter reading entries
--               (photo-optional historical backfill) to effective Billing
--               Meter Readings Admins (Master Admin, or Admin on BOTH
--               BILLING vertical and canAccessMeterReadings feature).
--
-- Skill Compliance:
--   - database-migration-policy (§2 Idempotent, §3 Forward-Only Timestamped,
--     §5 Mandatory NOTIFY pgrst)
--   - rbac-security-system (§3 Hardened RLS via get_billing_meter_permission_level())
-- =========================================================================

ALTER TABLE public.billing_tentative_partners
  ADD COLUMN IF NOT EXISTS partner_type text NOT NULL DEFAULT 'client';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_billing_tentative_partners_type'
      AND conrelid = 'public.billing_tentative_partners'::regclass
  ) THEN
    ALTER TABLE public.billing_tentative_partners
      ADD CONSTRAINT chk_billing_tentative_partners_type
      CHECK (partner_type IN ('client', 'vendor', 'both'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_billing_tentative_partners_type_active
  ON public.billing_tentative_partners (partner_type, is_active, partner_name);

-- Restrict baseline & admin_backfill rows on billing_meter_readings to Admin only.
-- get_billing_meter_permission_level() returns 'admin' strictly for active
-- master_admin OR users with 'admin' on BOTH BILLING vertical and
-- canAccessMeterReadings feature (intersection via LEAST).
DROP POLICY IF EXISTS "Permit INSERT on billing_meter_readings" ON public.billing_meter_readings;
CREATE POLICY "Permit INSERT on billing_meter_readings"
  ON public.billing_meter_readings
  FOR INSERT
  WITH CHECK (
    CASE
      WHEN entry_type IN ('baseline', 'admin_backfill') THEN
        public.get_billing_meter_permission_level() = 'admin'
      ELSE
        public.get_billing_meter_permission_level() IN ('contributor', 'editor', 'admin')
    END
  );

DROP POLICY IF EXISTS "Permit UPDATE on billing_meter_readings" ON public.billing_meter_readings;
CREATE POLICY "Permit UPDATE on billing_meter_readings"
  ON public.billing_meter_readings
  FOR UPDATE
  USING (
    CASE
      WHEN entry_type IN ('baseline', 'admin_backfill') THEN
        public.get_billing_meter_permission_level() = 'admin'
      ELSE
        public.get_billing_meter_permission_level() IN ('editor', 'admin')
    END
  )
  WITH CHECK (
    CASE
      WHEN entry_type IN ('baseline', 'admin_backfill') THEN
        public.get_billing_meter_permission_level() = 'admin'
      ELSE
        public.get_billing_meter_permission_level() IN ('editor', 'admin')
    END
  );

INSERT INTO public.database_evolution_log (migration_name, summary, affected_tables)
VALUES (
  '20261206041000_billing_partners_relationship_type',
  'Added partner_type (client | vendor | both) to billing_tentative_partners and restricted billing_meter_readings baseline/admin_backfill INSERT & UPDATE RLS to effective Billing Meter Readings Admin (Master Admin or Admin on both BILLING vertical and canAccessMeterReadings feature).',
  ARRAY['billing_tentative_partners', 'billing_meter_readings']
)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
