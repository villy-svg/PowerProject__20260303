-- =========================================================================
-- Migration: 20261206041000_billing_partners_relationship_type.sql
-- Feature:   Add partner_type (client / vendor / both) to
--            public.billing_tentative_partners so Accounts/Partners can
--            represent invoiced clients, vendors, or both.
--
-- Skill Compliance:
--   - database-migration-policy (§2 Idempotent, §3 Forward-Only Timestamped,
--     §5 Mandatory NOTIFY pgrst)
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

INSERT INTO public.database_evolution_log (migration_name, summary, affected_tables)
VALUES (
  '20261206041000_billing_partners_relationship_type',
  'Added partner_type (client | vendor | both) with CHECK constraint and composite index to public.billing_tentative_partners.',
  ARRAY['billing_tentative_partners']
)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
