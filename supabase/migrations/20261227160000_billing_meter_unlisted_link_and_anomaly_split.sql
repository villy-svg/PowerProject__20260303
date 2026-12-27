-- =========================================================================
-- Migration: 20261227160000_billing_meter_unlisted_link_and_anomaly_split.sql
-- Feature:   Structural Anomaly Split + Inline Unlisted-Meter Linking
--
-- Summary:
--   1. public.accept_billing_meter_anomalies(...):
--        Structurally separates reviewable data anomalies from blocking
--        exceptions ('unlisted_meter_flag', 'unable_to_read'). Blocking
--        exceptions can no longer be dismissed via "Accept anomaly" and
--        are preserved in anomaly_flags until structurally resolved.
--   2. public.review_billing_meter_reading(..., p_meter_id uuid DEFAULT NULL):
--        Adds a backward-compatible optional 8th parameter p_meter_id so
--        Checkers (Editor / Admin / Master Admin) can link an unlinked
--        unlisted_meter_flag submission to an active meter in the same hub
--        and approve it atomically in one transaction. Clears resolved
--        blocking flags from both anomaly_flags and accepted_anomaly_flags.
--
-- Skill Compliance:
--   - database-migration-policy (§2 Idempotent, §3 Timestamped, §5 NOTIFY pgrst)
--   - rbac-security-system (§3 Hardened SECURITY DEFINER + search_path lock)
-- =========================================================================

-- 1. Restrict accept_billing_meter_anomalies to data anomalies only
CREATE OR REPLACE FUNCTION public.accept_billing_meter_anomalies(
  p_reading_id uuid,
  p_reason text,
  p_allow_self_override boolean DEFAULT false
)
RETURNS public.billing_meter_readings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid                uuid := auth.uid();
  v_perm               text;
  v_is_master_admin    boolean := false;
  v_reason             text := NULLIF(TRIM(COALESCE(p_reason, '')), '');
  v_row                public.billing_meter_readings%ROWTYPE;
  v_updated            public.billing_meter_readings%ROWTYPE;
  v_self_override      boolean := false;
  v_accepted_now       jsonb;
  v_blocking_remaining jsonb;
  v_merged             jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  v_perm := public.get_billing_meter_permission_level();
  IF v_perm NOT IN ('editor', 'admin') THEN
    RAISE EXCEPTION 'Forbidden: Editor or Admin access on Billing -> Meter Readings is required.'
      USING ERRCODE = '42501';
  END IF;

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'A reason is required to accept an anomaly.' USING ERRCODE = '22023';
  END IF;

  SELECT (LOWER(TRIM(COALESCE(role_id, ''))) = 'master_admin' AND COALESCE(is_active, false))
  INTO v_is_master_admin
  FROM public.user_profiles
  WHERE id = v_uid;

  SELECT *
  INTO v_row
  FROM public.billing_meter_readings
  WHERE id = p_reading_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meter reading not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_row.status NOT IN ('pending_approval', 'approved') THEN
    RAISE EXCEPTION 'Anomalies can only be accepted on pending or approved readings (current status: %).', v_row.status
      USING ERRCODE = 'P0001';
  END IF;

  -- Split active flags: only data anomalies are acceptable; structural blockers stay active
  SELECT
    COALESCE(
      jsonb_agg(elem) FILTER (WHERE elem #>> '{}' NOT IN ('unlisted_meter_flag', 'unable_to_read')),
      '[]'::jsonb
    ),
    COALESCE(
      jsonb_agg(elem) FILTER (WHERE elem #>> '{}' IN ('unlisted_meter_flag', 'unable_to_read')),
      '[]'::jsonb
    )
  INTO v_accepted_now, v_blocking_remaining
  FROM jsonb_array_elements(COALESCE(v_row.anomaly_flags, '[]'::jsonb)) AS elem;

  IF jsonb_array_length(v_accepted_now) = 0 THEN
    IF jsonb_array_length(v_blocking_remaining) > 0 THEN
      RAISE EXCEPTION 'BLOCKING_EXCEPTION_NOT_ACCEPTABLE: Blocking exceptions (unlisted meter / unable to read) cannot be accepted as anomalies. Link an active hub meter, enter a verified reading, or reject/request revision.'
        USING ERRCODE = '22023';
    END IF;
    RAISE EXCEPTION 'NO_ACTIVE_ANOMALIES: This reading has no active anomalies to accept.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Maker-Checker: you cannot accept anomalies on your own submission
  -- (audited Master Admin override only)
  IF v_row.submitted_by = v_uid THEN
    IF COALESCE(v_is_master_admin, false) AND COALESCE(p_allow_self_override, false) THEN
      v_self_override := true;
    ELSE
      RAISE EXCEPTION 'MAKER_CHECKER_BLOCKED: You cannot accept anomalies on your own meter reading submission.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT COALESCE(jsonb_agg(DISTINCT elem), '[]'::jsonb)
  INTO v_merged
  FROM jsonb_array_elements(COALESCE(v_row.accepted_anomaly_flags, '[]'::jsonb) || v_accepted_now) AS elem;

  UPDATE public.billing_meter_readings
  SET accepted_anomaly_flags = v_merged,
      anomaly_flags = v_blocking_remaining,
      anomalies_accepted_by = v_uid,
      anomalies_accepted_at = now(),
      anomalies_accept_reason = v_reason,
      updated_at = now()
  WHERE id = v_row.id
  RETURNING * INTO v_updated;

  INSERT INTO public.billing_meter_reading_events (
    reading_id, action, from_status, to_status, actor_id, reason, extra_data
  ) VALUES (
    v_row.id,
    'anomalies_accepted',
    v_row.status,
    v_row.status,
    v_uid,
    v_reason,
    jsonb_build_object(
      'accepted_flags', v_accepted_now,
      'self_approval_override', v_self_override
    )
  );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_billing_meter_anomalies(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_billing_meter_anomalies(uuid, text, boolean) TO authenticated;

-- 2. Replace 7-param review_billing_meter_reading with backward-compatible 8-param version
--    (PostgREST named-parameter calls omitting p_meter_id resolve cleanly via DEFAULT NULL)
DROP FUNCTION IF EXISTS public.review_billing_meter_reading(uuid, text, numeric, uuid, text, boolean, boolean);

CREATE OR REPLACE FUNCTION public.review_billing_meter_reading(
  p_reading_id uuid,
  p_decision text,
  p_approved_reading numeric DEFAULT NULL,
  p_approved_tentative_partner_id uuid DEFAULT NULL,
  p_reason text DEFAULT NULL,
  p_is_meter_reset boolean DEFAULT NULL,
  p_allow_self_override boolean DEFAULT false,
  p_meter_id uuid DEFAULT NULL
)
RETURNS public.billing_meter_readings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid                    uuid := auth.uid();
  v_perm                   text;
  v_is_master_admin        boolean := false;
  v_row                    public.billing_meter_readings%ROWTYPE;
  v_updated                public.billing_meter_readings%ROWTYPE;
  v_meter_rec              public.billing_hub_meters%ROWTYPE;
  v_decision               text := LOWER(TRIM(COALESCE(p_decision, '')));
  v_reason                 text := NULLIF(TRIM(COALESCE(p_reason, '')), '');
  v_target_meter_id        uuid;
  v_linked_meter           boolean := false;
  v_final_reading          numeric(14, 3);
  v_final_partner_id       uuid;
  v_was_edited             boolean := false;
  v_self_override          boolean := false;
  v_multiplier             numeric(10, 4) := 1;
  v_prev_reading           numeric(14, 3);
  v_effective_reset        boolean := false;
  v_units                  numeric(14, 3);
  v_dup_id                 uuid;
  v_next_row               public.billing_meter_readings%ROWTYPE;
  v_next_effective         numeric(14, 3);
  v_next_units             numeric(14, 3);
  v_preserved_flags        jsonb;
  v_cleaned_accepted_flags jsonb;
  v_new_flags              jsonb;
  v_actor_name             text;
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

  -- Branch B: Approve (with optional inline meter linking & correction)
  IF v_row.submitted_by = v_uid THEN
    IF COALESCE(v_is_master_admin, false) AND COALESCE(p_allow_self_override, false) THEN
      v_self_override := true;
    ELSE
      RAISE EXCEPTION 'MAKER_CHECKER_BLOCKED: You cannot approve your own meter reading submission.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_row.meter_id IS NULL THEN
    IF p_meter_id IS NULL THEN
      RAISE EXCEPTION 'Cannot approve an unlisted meter flag without a linked meter. Link an active meter from this hub first or reject/request revision.'
        USING ERRCODE = '22023';
    END IF;

    SELECT *
    INTO v_meter_rec
    FROM public.billing_hub_meters
    WHERE id = p_meter_id
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Selected meter was not found.' USING ERRCODE = 'P0002';
    END IF;

    IF v_meter_rec.status <> 'active' THEN
      RAISE EXCEPTION 'Only an active meter can be linked to a reading (meter status: %).', v_meter_rec.status
        USING ERRCODE = '22023';
    END IF;

    IF v_meter_rec.hub_id IS DISTINCT FROM v_row.hub_id THEN
      RAISE EXCEPTION 'Selected meter belongs to a different hub.'
        USING ERRCODE = '22023';
    END IF;

    v_target_meter_id := v_meter_rec.id;
    v_linked_meter := true;
  ELSE
    IF p_meter_id IS NOT NULL AND p_meter_id IS DISTINCT FROM v_row.meter_id THEN
      RAISE EXCEPTION 'Cannot reassign meter on an already-linked reading.'
        USING ERRCODE = '22023';
    END IF;

    v_target_meter_id := v_row.meter_id;
    SELECT *
    INTO v_meter_rec
    FROM public.billing_hub_meters
    WHERE id = v_target_meter_id;
  END IF;

  v_final_reading := COALESCE(p_approved_reading, v_row.submitted_reading);
  IF v_final_reading IS NULL THEN
    RAISE EXCEPTION 'An approved reading value is required before approving this entry.'
      USING ERRCODE = '22023';
  END IF;

  IF v_final_reading < 0 THEN
    RAISE EXCEPTION 'Approved reading cannot be negative.' USING ERRCODE = '22023';
  END IF;

  v_final_partner_id := COALESCE(
    p_approved_tentative_partner_id,
    v_row.tentative_partner_id,
    v_meter_rec.default_tentative_partner_id
  );

  IF v_linked_meter AND v_final_partner_id IS NULL THEN
    RAISE EXCEPTION 'A tentative partner is required before approving this linked reading.'
      USING ERRCODE = '22023';
  END IF;

  v_was_edited :=
    (v_row.submitted_reading IS DISTINCT FROM v_final_reading)
    OR (v_row.tentative_partner_id IS NOT NULL AND v_row.tentative_partner_id IS DISTINCT FROM v_final_partner_id);

  IF v_was_edited AND v_reason IS NULL THEN
    RAISE EXCEPTION 'Correction reason is required when modifying the submitted reading or partner.'
      USING ERRCODE = '22023';
  END IF;

  -- Guard 1 approved reading per (meter_id, reading_date) with a friendly message
  SELECT id
  INTO v_dup_id
  FROM public.billing_meter_readings
  WHERE meter_id = v_target_meter_id
    AND reading_date = v_row.reading_date
    AND status = 'approved'
    AND id <> v_row.id
  LIMIT 1;

  IF v_dup_id IS NOT NULL THEN
    RAISE EXCEPTION 'DUPLICATE_APPROVED_DATE: An approved reading already exists for this meter on %. Reject this duplicate or ask Master Admin to re-open the existing approved entry.',
      v_row.reading_date
      USING ERRCODE = '23505';
  END IF;

  v_multiplier := COALESCE(v_meter_rec.multiplier, 1);
  v_effective_reset := COALESCE(p_is_meter_reset, v_row.is_meter_reset, false);

  -- Latest prior approved reading strictly before reading_date
  SELECT COALESCE(approved_reading, submitted_reading)
  INTO v_prev_reading
  FROM public.billing_meter_readings
  WHERE meter_id = v_target_meter_id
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

  -- Recompute delta anomaly flags while preserving non-delta data flags and clearing resolved blockers
  SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
  INTO v_preserved_flags
  FROM jsonb_array_elements(COALESCE(v_row.anomaly_flags, '[]'::jsonb)) AS elem
  WHERE elem #>> '{}' NOT IN (
    'lower_than_previous',
    'zero_consumption',
    'unlisted_meter_flag',
    'unable_to_read'
  );

  -- Clean any legacy accepted blocking flags once structurally resolved on approval
  SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
  INTO v_cleaned_accepted_flags
  FROM jsonb_array_elements(COALESCE(v_row.accepted_anomaly_flags, '[]'::jsonb)) AS elem
  WHERE elem #>> '{}' NOT IN ('unlisted_meter_flag', 'unable_to_read');

  v_new_flags := v_preserved_flags;
  IF v_prev_reading IS NOT NULL THEN
    IF v_final_reading < v_prev_reading AND NOT v_effective_reset THEN
      v_new_flags := v_new_flags || jsonb_build_array('lower_than_previous');
    ELSIF v_final_reading = v_prev_reading THEN
      v_new_flags := v_new_flags || jsonb_build_array('zero_consumption');
    END IF;
  END IF;

  -- Never re-raise data anomaly flags a reviewer already accepted for this reading
  IF jsonb_array_length(v_cleaned_accepted_flags) > 0 THEN
    SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
    INTO v_new_flags
    FROM jsonb_array_elements(v_new_flags) AS elem
    WHERE NOT (v_cleaned_accepted_flags @> jsonb_build_array(elem));
  END IF;

  UPDATE public.billing_meter_readings
  SET meter_id = v_target_meter_id,
      tentative_partner_id = COALESCE(v_row.tentative_partner_id, v_final_partner_id),
      entry_type = CASE
        WHEN v_linked_meter AND v_row.submitted_reading IS NOT NULL THEN 'standard'
        ELSE v_row.entry_type
      END,
      status = 'approved',
      approved_reading = v_final_reading,
      approved_tentative_partner_id = v_final_partner_id,
      approved_by = v_uid,
      approved_at = now(),
      previous_reading = v_prev_reading,
      units_consumed = v_units,
      is_meter_reset = v_effective_reset,
      anomaly_flags = v_new_flags,
      accepted_anomaly_flags = v_cleaned_accepted_flags,
      anomalies_accepted_by = CASE
        WHEN jsonb_array_length(v_cleaned_accepted_flags) = 0 THEN NULL
        ELSE v_row.anomalies_accepted_by
      END,
      anomalies_accepted_at = CASE
        WHEN jsonb_array_length(v_cleaned_accepted_flags) = 0 THEN NULL
        ELSE v_row.anomalies_accepted_at
      END,
      anomalies_accept_reason = CASE
        WHEN jsonb_array_length(v_cleaned_accepted_flags) = 0 THEN NULL
        ELSE v_row.anomalies_accept_reason
      END,
      correction_reason = CASE WHEN v_was_edited THEN v_reason ELSE NULL END,
      rejection_reason = NULL,
      updated_at = now()
  WHERE id = v_row.id
  RETURNING * INTO v_updated;

  -- Out-of-order safety: refresh immediately following approved reading's delta pointer
  SELECT *
  INTO v_next_row
  FROM public.billing_meter_readings
  WHERE meter_id = v_target_meter_id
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
      'self_approval_override', v_self_override,
      'linked_meter_id', CASE WHEN v_linked_meter THEN v_target_meter_id ELSE NULL END,
      'unlisted_meter_number', v_row.extra_data->>'unlisted_meter_number'
    )
  );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.review_billing_meter_reading(uuid, text, numeric, uuid, text, boolean, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_billing_meter_reading(uuid, text, numeric, uuid, text, boolean, boolean, uuid) TO authenticated;

-- 3. Evolution Log & Mandatory PostgREST Schema Reload Kick
INSERT INTO public.database_evolution_log (migration_name, summary, affected_tables)
VALUES (
  '20261227160000_billing_meter_unlisted_link_and_anomaly_split',
  'Structurally separated blocking exceptions (unlisted_meter_flag, unable_to_read) from acceptable data anomalies in accept_billing_meter_anomalies, and added backward-compatible p_meter_id linking to review_billing_meter_reading for atomic unlisted-meter linking and approval.',
  ARRAY['billing_meter_readings', 'billing_meter_reading_events']
)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
