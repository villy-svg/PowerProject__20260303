-- =========================================================================
-- Migration: 20261223180000_billing_meter_approval_rpcs.sql
-- Feature:   Sub-Runbook 1D — Meter Reading Maker-Checker Approval & Controls
--
-- Summary:
--   - Adds 3 hardened SECURITY DEFINER RPCs for atomic Maker-Checker review:
--       1. public.review_billing_meter_reading(...)
--            Handles approved, revision_requested, and rejected transitions
--            with FOR UPDATE locking, RBAC check, Maker-Checker self-approval
--            guard, duplicate approved-date check, out-of-order chain delta
--            refresh, and immutable billing_meter_reading_events logging.
--       2. public.reopen_billing_meter_reading(...)
--            Master Admin only; re-opens an approved reading back to
--            pending_approval with mandatory reason and refreshes the next
--            approved reading's delta pointer.
--       3. public.admin_submit_billing_meter_reading(...)
--            Master Admin only; direct repair/baseline entry (optional photo,
--            mandatory reason, optional direct approve) with audit logging.
--
-- Skill Compliance:
--   - database-migration-policy (§2 Idempotent, §3 Timestamped, §5 NOTIFY pgrst)
--   - rbac-security-system (§3 Hardened SECURITY DEFINER + search_path lock)
-- =========================================================================

-- 1. Atomic Maker-Checker Review RPC (Approve / Request Revision / Reject)
CREATE OR REPLACE FUNCTION public.review_billing_meter_reading(
  p_reading_id uuid,
  p_decision text,
  p_approved_reading numeric DEFAULT NULL,
  p_approved_tentative_partner_id uuid DEFAULT NULL,
  p_reason text DEFAULT NULL,
  p_is_meter_reset boolean DEFAULT NULL,
  p_allow_self_override boolean DEFAULT false
)
RETURNS public.billing_meter_readings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid               uuid := auth.uid();
  v_perm              text;
  v_is_master_admin   boolean := false;
  v_row               public.billing_meter_readings%ROWTYPE;
  v_updated           public.billing_meter_readings%ROWTYPE;
  v_decision          text := LOWER(TRIM(COALESCE(p_decision, '')));
  v_reason            text := NULLIF(TRIM(COALESCE(p_reason, '')), '');
  v_final_reading     numeric(14, 3);
  v_final_partner_id  uuid;
  v_was_edited        boolean := false;
  v_self_override     boolean := false;
  v_multiplier        numeric(10, 4) := 1;
  v_prev_reading      numeric(14, 3);
  v_effective_reset   boolean := false;
  v_units             numeric(14, 3);
  v_dup_id            uuid;
  v_next_row          public.billing_meter_readings%ROWTYPE;
  v_next_effective    numeric(14, 3);
  v_next_units        numeric(14, 3);
  v_preserved_flags   jsonb;
  v_new_flags         jsonb;
  v_actor_name        text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  v_perm := public.get_billing_meter_permission_level();
  IF v_perm NOT IN ('editor', 'admin') THEN
    RAISE EXCEPTION 'Forbidden: Editor or Admin access on Billing -> Meter Readings is required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT (LOWER(TRIM(COALESCE(role_id, ''))) = 'master_admin' AND COALESCE(is_active, false))
  INTO v_is_master_admin
  FROM public.user_profiles
  WHERE id = v_uid;

  IF v_decision NOT IN ('approved', 'revision_requested', 'rejected') THEN
    RAISE EXCEPTION 'Invalid review decision: %. Must be approved, revision_requested, or rejected.', p_decision
      USING ERRCODE = '22023';
  END IF;

  -- Lock target reading row to prevent concurrent double-approval race conditions
  SELECT *
  INTO v_row
  FROM public.billing_meter_readings
  WHERE id = p_reading_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meter reading not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_row.status <> 'pending_approval' THEN
    SELECT COALESCE(up.name, up.email, 'another reviewer')
    INTO v_actor_name
    FROM public.user_profiles up
    WHERE up.id = v_row.approved_by;

    RAISE EXCEPTION 'ALREADY_PROCESSED: This reading is already % (by %).',
      v_row.status, COALESCE(v_actor_name, 'another reviewer')
      USING ERRCODE = 'P0001';
  END IF;

  -- Branch A: Request Revision or Reject
  IF v_decision IN ('revision_requested', 'rejected') THEN
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'A reason is required when marking a reading as %.', v_decision
        USING ERRCODE = '22023';
    END IF;

    UPDATE public.billing_meter_readings
    SET status = v_decision,
        rejection_reason = v_reason,
        approved_by = v_uid,
        approved_at = now(),
        updated_at = now()
    WHERE id = v_row.id
    RETURNING * INTO v_updated;

    INSERT INTO public.billing_meter_reading_events (
      reading_id, action, from_status, to_status, actor_id, reason, extra_data
    ) VALUES (
      v_row.id,
      v_decision,
      v_row.status,
      v_decision,
      v_uid,
      v_reason,
      jsonb_build_object(
        'submitted_reading', v_row.submitted_reading,
        'entry_type', v_row.entry_type
      )
    );

    RETURN v_updated;
  END IF;

  -- Branch B: Approve (with optional inline correction)
  IF v_row.submitted_by = v_uid THEN
    IF v_is_master_admin AND COALESCE(p_allow_self_override, false) THEN
      v_self_override := true;
    ELSE
      RAISE EXCEPTION 'MAKER_CHECKER_BLOCKED: You cannot approve your own meter reading submission.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_row.meter_id IS NULL THEN
    RAISE EXCEPTION 'Cannot approve an unlisted meter flag without a linked meter. Add the meter in Meter Setup first or reject/request revision.'
      USING ERRCODE = '22023';
  END IF;

  v_final_reading := COALESCE(p_approved_reading, v_row.submitted_reading);
  IF v_final_reading IS NULL THEN
    RAISE EXCEPTION 'An approved reading value is required before approving this entry.'
      USING ERRCODE = '22023';
  END IF;

  IF v_final_reading < 0 THEN
    RAISE EXCEPTION 'Approved reading cannot be negative.' USING ERRCODE = '22023';
  END IF;

  v_final_partner_id := COALESCE(p_approved_tentative_partner_id, v_row.tentative_partner_id);
  v_was_edited :=
    (v_row.submitted_reading IS DISTINCT FROM v_final_reading)
    OR (v_row.tentative_partner_id IS DISTINCT FROM v_final_partner_id);

  IF v_was_edited AND v_reason IS NULL THEN
    RAISE EXCEPTION 'Correction reason is required when modifying the submitted reading or partner.'
      USING ERRCODE = '22023';
  END IF;

  -- Guard 1 approved reading per (meter_id, reading_date) with a friendly message
  SELECT id
  INTO v_dup_id
  FROM public.billing_meter_readings
  WHERE meter_id = v_row.meter_id
    AND reading_date = v_row.reading_date
    AND status = 'approved'
    AND id <> v_row.id
  LIMIT 1;

  IF v_dup_id IS NOT NULL THEN
    RAISE EXCEPTION 'DUPLICATE_APPROVED_DATE: An approved reading already exists for this meter on %. Reject this duplicate or ask Master Admin to re-open the existing approved entry.',
      v_row.reading_date
      USING ERRCODE = '23505';
  END IF;

  SELECT COALESCE(multiplier, 1)
  INTO v_multiplier
  FROM public.billing_hub_meters
  WHERE id = v_row.meter_id;

  v_multiplier := COALESCE(v_multiplier, 1);
  v_effective_reset := COALESCE(p_is_meter_reset, v_row.is_meter_reset, false);

  -- Latest prior approved reading strictly before reading_date
  SELECT COALESCE(approved_reading, submitted_reading)
  INTO v_prev_reading
  FROM public.billing_meter_readings
  WHERE meter_id = v_row.meter_id
    AND status = 'approved'
    AND reading_date < v_row.reading_date
    AND id <> v_row.id
  ORDER BY reading_date DESC, submitted_at DESC
  LIMIT 1;

  IF v_effective_reset OR v_prev_reading IS NULL THEN
    v_units := NULL;
  ELSE
    v_units := ROUND((v_final_reading - v_prev_reading) * v_multiplier, 3);
  END IF;

  -- Recompute delta anomaly flags while preserving non-delta flags
  SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
  INTO v_preserved_flags
  FROM jsonb_array_elements(COALESCE(v_row.anomaly_flags, '[]'::jsonb)) AS elem
  WHERE elem #>> '{}' NOT IN ('lower_than_previous', 'zero_consumption');

  v_new_flags := v_preserved_flags;
  IF v_prev_reading IS NOT NULL THEN
    IF v_final_reading < v_prev_reading AND NOT v_effective_reset THEN
      v_new_flags := v_new_flags || jsonb_build_array('lower_than_previous');
    ELSIF v_final_reading = v_prev_reading THEN
      v_new_flags := v_new_flags || jsonb_build_array('zero_consumption');
    END IF;
  END IF;

  UPDATE public.billing_meter_readings
  SET status = 'approved',
      approved_reading = v_final_reading,
      approved_tentative_partner_id = v_final_partner_id,
      approved_by = v_uid,
      approved_at = now(),
      previous_reading = v_prev_reading,
      units_consumed = v_units,
      is_meter_reset = v_effective_reset,
      anomaly_flags = v_new_flags,
      correction_reason = CASE WHEN v_was_edited THEN v_reason ELSE NULL END,
      rejection_reason = NULL,
      updated_at = now()
  WHERE id = v_row.id
  RETURNING * INTO v_updated;

  -- Out-of-order safety: refresh immediately following approved reading's delta pointer
  SELECT *
  INTO v_next_row
  FROM public.billing_meter_readings
  WHERE meter_id = v_row.meter_id
    AND status = 'approved'
    AND reading_date > v_row.reading_date
    AND id <> v_row.id
  ORDER BY reading_date ASC, submitted_at ASC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    v_next_effective := COALESCE(v_next_row.approved_reading, v_next_row.submitted_reading);
    IF v_next_row.is_meter_reset OR v_next_effective IS NULL THEN
      v_next_units := NULL;
    ELSE
      v_next_units := ROUND((v_next_effective - v_final_reading) * v_multiplier, 3);
    END IF;

    UPDATE public.billing_meter_readings
    SET previous_reading = v_final_reading,
        units_consumed = v_next_units,
        updated_at = now()
    WHERE id = v_next_row.id;
  END IF;

  INSERT INTO public.billing_meter_reading_events (
    reading_id, action, from_status, to_status, actor_id, reason, extra_data
  ) VALUES (
    v_row.id,
    CASE WHEN v_was_edited THEN 'approved_with_correction' ELSE 'approved' END,
    v_row.status,
    'approved',
    v_uid,
    v_reason,
    jsonb_build_object(
      'submitted_reading', v_row.submitted_reading,
      'approved_reading', v_final_reading,
      'submitted_partner_id', v_row.tentative_partner_id,
      'approved_partner_id', v_final_partner_id,
      'previous_reading', v_prev_reading,
      'units_consumed', v_units,
      'is_meter_reset', v_effective_reset,
      'self_approval_override', v_self_override
    )
  );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.review_billing_meter_reading(uuid, text, numeric, uuid, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_billing_meter_reading(uuid, text, numeric, uuid, text, boolean, boolean) TO authenticated;

-- 2. Master Admin Re-open Approved Reading RPC
CREATE OR REPLACE FUNCTION public.reopen_billing_meter_reading(
  p_reading_id uuid,
  p_reason text
)
RETURNS public.billing_meter_readings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid               uuid := auth.uid();
  v_is_master_admin   boolean := false;
  v_reason            text := NULLIF(TRIM(COALESCE(p_reason, '')), '');
  v_row               public.billing_meter_readings%ROWTYPE;
  v_updated           public.billing_meter_readings%ROWTYPE;
  v_next_row          public.billing_meter_readings%ROWTYPE;
  v_prior_reading     numeric(14, 3);
  v_multiplier        numeric(10, 4) := 1;
  v_next_effective    numeric(14, 3);
  v_next_units        numeric(14, 3);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT (LOWER(TRIM(COALESCE(role_id, ''))) = 'master_admin' AND COALESCE(is_active, false))
  INTO v_is_master_admin
  FROM public.user_profiles
  WHERE id = v_uid;

  IF NOT COALESCE(v_is_master_admin, false) THEN
    RAISE EXCEPTION 'Forbidden: Only Master Admin can re-open an approved meter reading.'
      USING ERRCODE = '42501';
  END IF;

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'A reason is required to re-open an approved meter reading.'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_row
  FROM public.billing_meter_readings
  WHERE id = p_reading_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meter reading not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_row.status <> 'approved' THEN
    RAISE EXCEPTION 'Only approved readings can be re-opened (current status: %).', v_row.status
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.billing_meter_readings
  SET status = 'pending_approval',
      approved_reading = NULL,
      approved_tentative_partner_id = NULL,
      approved_by = NULL,
      approved_at = NULL,
      correction_reason = NULL,
      updated_at = now()
  WHERE id = v_row.id
  RETURNING * INTO v_updated;

  -- Refresh immediately following approved reading's previous_reading pointer
  IF v_row.meter_id IS NOT NULL THEN
    SELECT COALESCE(multiplier, 1)
    INTO v_multiplier
    FROM public.billing_hub_meters
    WHERE id = v_row.meter_id;

    SELECT *
    INTO v_next_row
    FROM public.billing_meter_readings
    WHERE meter_id = v_row.meter_id
      AND status = 'approved'
      AND reading_date > v_row.reading_date
      AND id <> v_row.id
    ORDER BY reading_date ASC, submitted_at ASC
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      SELECT COALESCE(approved_reading, submitted_reading)
      INTO v_prior_reading
      FROM public.billing_meter_readings
      WHERE meter_id = v_row.meter_id
        AND status = 'approved'
        AND reading_date < v_next_row.reading_date
        AND id <> v_row.id
      ORDER BY reading_date DESC, submitted_at DESC
      LIMIT 1;

      v_next_effective := COALESCE(v_next_row.approved_reading, v_next_row.submitted_reading);
      IF v_next_row.is_meter_reset OR v_prior_reading IS NULL OR v_next_effective IS NULL THEN
        v_next_units := NULL;
      ELSE
        v_next_units := ROUND((v_next_effective - v_prior_reading) * COALESCE(v_multiplier, 1), 3);
      END IF;

      UPDATE public.billing_meter_readings
      SET previous_reading = v_prior_reading,
          units_consumed = v_next_units,
          updated_at = now()
      WHERE id = v_next_row.id;
    END IF;
  END IF;

  INSERT INTO public.billing_meter_reading_events (
    reading_id, action, from_status, to_status, actor_id, reason, extra_data
  ) VALUES (
    v_row.id,
    'reopened',
    'approved',
    'pending_approval',
    v_uid,
    v_reason,
    jsonb_build_object(
      'prior_approved_reading', v_row.approved_reading,
      'prior_approved_partner_id', v_row.approved_tentative_partner_id
    )
  );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.reopen_billing_meter_reading(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reopen_billing_meter_reading(uuid, text) TO authenticated;

-- 3. Master Admin Direct Repair / Backfill Submission RPC
CREATE OR REPLACE FUNCTION public.admin_submit_billing_meter_reading(
  p_meter_id uuid,
  p_tentative_partner_id uuid,
  p_reading_date date,
  p_reading_value numeric,
  p_reason text,
  p_entry_type text DEFAULT 'admin_backfill',
  p_direct_approve boolean DEFAULT true,
  p_is_meter_reset boolean DEFAULT false
)
RETURNS public.billing_meter_readings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid               uuid := auth.uid();
  v_is_master_admin   boolean := false;
  v_reason            text := NULLIF(TRIM(COALESCE(p_reason, '')), '');
  v_entry_type        text := LOWER(TRIM(COALESCE(p_entry_type, 'admin_backfill')));
  v_meter             public.billing_hub_meters%ROWTYPE;
  v_prev_reading      numeric(14, 3);
  v_units             numeric(14, 3);
  v_inserted          public.billing_meter_readings%ROWTYPE;
  v_next_row          public.billing_meter_readings%ROWTYPE;
  v_next_effective    numeric(14, 3);
  v_next_units        numeric(14, 3);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT (LOWER(TRIM(COALESCE(role_id, ''))) = 'master_admin' AND COALESCE(is_active, false))
  INTO v_is_master_admin
  FROM public.user_profiles
  WHERE id = v_uid;

  IF NOT COALESCE(v_is_master_admin, false) THEN
    RAISE EXCEPTION 'Forbidden: Only Master Admin can submit manual backfill/baseline entries.'
      USING ERRCODE = '42501';
  END IF;

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'An admin reason is required for manual repair or baseline entries.'
      USING ERRCODE = '22023';
  END IF;

  IF v_entry_type NOT IN ('admin_backfill', 'baseline') THEN
    RAISE EXCEPTION 'entry_type must be admin_backfill or baseline.' USING ERRCODE = '22023';
  END IF;

  IF p_reading_value IS NULL OR p_reading_value < 0 THEN
    RAISE EXCEPTION 'A non-negative reading value is required.' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_meter
  FROM public.billing_hub_meters
  WHERE id = p_meter_id;

  IF NOT FOUND OR v_meter.hub_id IS NULL THEN
    RAISE EXCEPTION 'Meter not found or not assigned to a hub.' USING ERRCODE = 'P0002';
  END IF;

  SELECT COALESCE(approved_reading, submitted_reading)
  INTO v_prev_reading
  FROM public.billing_meter_readings
  WHERE meter_id = p_meter_id
    AND status = 'approved'
    AND reading_date < p_reading_date
  ORDER BY reading_date DESC, submitted_at DESC
  LIMIT 1;

  IF COALESCE(p_is_meter_reset, false) OR v_prev_reading IS NULL THEN
    v_units := NULL;
  ELSE
    v_units := ROUND((p_reading_value - v_prev_reading) * COALESCE(v_meter.multiplier, 1), 3);
  END IF;

  INSERT INTO public.billing_meter_readings (
    hub_id,
    meter_id,
    tentative_partner_id,
    reading_date,
    entry_type,
    submitted_reading,
    previous_reading,
    units_consumed,
    is_meter_reset,
    notes,
    status,
    submitted_by,
    approved_reading,
    approved_tentative_partner_id,
    approved_by,
    approved_at
  ) VALUES (
    v_meter.hub_id,
    p_meter_id,
    COALESCE(p_tentative_partner_id, v_meter.default_tentative_partner_id),
    p_reading_date,
    v_entry_type,
    p_reading_value,
    v_prev_reading,
    v_units,
    COALESCE(p_is_meter_reset, false),
    v_reason,
    CASE WHEN COALESCE(p_direct_approve, true) THEN 'approved' ELSE 'pending_approval' END,
    v_uid,
    CASE WHEN COALESCE(p_direct_approve, true) THEN p_reading_value ELSE NULL END,
    CASE WHEN COALESCE(p_direct_approve, true) THEN COALESCE(p_tentative_partner_id, v_meter.default_tentative_partner_id) ELSE NULL END,
    CASE WHEN COALESCE(p_direct_approve, true) THEN v_uid ELSE NULL END,
    CASE WHEN COALESCE(p_direct_approve, true) THEN now() ELSE NULL END
  )
  RETURNING * INTO v_inserted;

  IF COALESCE(p_direct_approve, true) THEN
    SELECT *
    INTO v_next_row
    FROM public.billing_meter_readings
    WHERE meter_id = p_meter_id
      AND status = 'approved'
      AND reading_date > p_reading_date
      AND id <> v_inserted.id
    ORDER BY reading_date ASC, submitted_at ASC
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      v_next_effective := COALESCE(v_next_row.approved_reading, v_next_row.submitted_reading);
      IF v_next_row.is_meter_reset OR v_next_effective IS NULL THEN
        v_next_units := NULL;
      ELSE
        v_next_units := ROUND((v_next_effective - p_reading_value) * COALESCE(v_meter.multiplier, 1), 3);
      END IF;

      UPDATE public.billing_meter_readings
      SET previous_reading = p_reading_value,
          units_consumed = v_next_units,
          updated_at = now()
      WHERE id = v_next_row.id;
    END IF;
  END IF;

  INSERT INTO public.billing_meter_reading_events (
    reading_id, action, from_status, to_status, actor_id, reason, extra_data
  ) VALUES (
    v_inserted.id,
    'master_admin_manual_entry',
    NULL,
    v_inserted.status,
    v_uid,
    v_reason,
    jsonb_build_object(
      'entry_type', v_entry_type,
      'direct_approve', COALESCE(p_direct_approve, true),
      'reading_value', p_reading_value
    )
  );

  RETURN v_inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_submit_billing_meter_reading(uuid, uuid, date, numeric, text, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_submit_billing_meter_reading(uuid, uuid, date, numeric, text, text, boolean, boolean) TO authenticated;

-- 4. Evolution Log & Mandatory PostgREST Schema Reload Kick
INSERT INTO public.database_evolution_log (migration_name, summary, affected_tables)
VALUES (
  '20261223180000_billing_meter_approval_rpcs',
  'Sub-Runbook 1D: Added hardened SECURITY DEFINER Maker-Checker RPCs (review_billing_meter_reading, reopen_billing_meter_reading, admin_submit_billing_meter_reading) with FOR UPDATE concurrency locking, no-self-approval guard, out-of-order delta refresh, and audit trail logging.',
  ARRAY['billing_meter_readings', 'billing_meter_reading_events']
)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
