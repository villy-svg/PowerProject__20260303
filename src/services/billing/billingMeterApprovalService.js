// @prod-critical
import { supabase } from '../core/supabaseClient';
import { isOfflineBypassEnv } from '../core/offlineSnapshotService';
import { round3 } from './billingUtils';
import {
  getOfflineMetersRaw,
  getOfflineReadingsRaw,
  setOfflineReadingsRaw,
  appendOfflineEvent,
  hydrateOfflineReading,
} from './billingOfflineStore';

// Normalizes PostgREST/RPC errors with parsed machine-readable code
const throwRpcError = (error) => {
  const parsed = parseApprovalRpcError(error);
  const err = new Error(parsed.message);
  err.code = parsed.code;
  throw err;
};

export const ANOMALY_FLAG_LABELS = {
  lower_than_previous: 'Lower than previous',
  zero_consumption: 'Zero consumption',
  high_spike: 'High spike (>2x avg)',
  meter_reset: 'Meter reset / replaced',
  backdated_entry: 'Backdated (>7d)',
  unable_to_read: 'Unable to read',
  unlisted_meter_flag: 'Unlisted meter',
};

// Structural workflow blockers cannot be dismissed via "Accept anomaly" — they require linking a meter,
// entering a verified reading, or rejecting/requesting revision.
export const BLOCKING_EXCEPTION_FLAGS = new Set(['unlisted_meter_flag', 'unable_to_read']);

export const isBlockingExceptionFlag = (flag) => BLOCKING_EXCEPTION_FLAGS.has(flag);

export const splitAnomalyFlags = (flags = []) => {
  const dataAnomalies = [];
  const blockingExceptions = [];
  if (!Array.isArray(flags)) return { dataAnomalies, blockingExceptions };
  flags.forEach((flag) => {
    if (BLOCKING_EXCEPTION_FLAGS.has(flag)) blockingExceptions.push(flag);
    else if (flag) dataAnomalies.push(flag);
  });
  return { dataAnomalies, blockingExceptions };
};

export const findHubMeterByNumber = (meters = [], rawNumber = '') => {
  const needle = String(rawNumber || '').trim().toLowerCase();
  if (!needle || !Array.isArray(meters)) return null;
  return (
    meters.find((m) => {
      if (!m || (m.status && m.status !== 'active')) return false;
      const code = String(m.meter_code || '').trim().toLowerCase();
      const serial = String(m.serial_number || '').trim().toLowerCase();
      return (code && code === needle) || (serial && serial === needle);
    }) || null
  );
};

export const isSelfSubmission = (reading, userId) =>
  Boolean(reading?.submitted_by && userId && String(reading.submitted_by) === String(userId));

export const hasCheckerModification = (reading, { approvedReading, approvedPartnerId } = {}) => {
  if (!reading) return false;
  const submittedNum =
    reading.submitted_reading === null || reading.submitted_reading === undefined
      ? null
      : Number(reading.submitted_reading);
  const nextNum =
    approvedReading === '' || approvedReading === null || approvedReading === undefined
      ? null
      : Number(approvedReading);

  const readingChanged =
    submittedNum !== null && nextNum !== null
      ? Number.isFinite(nextNum) && round3(nextNum) !== round3(submittedNum)
      : submittedNum !== nextNum;

  const submittedPartner = reading.tentative_partner_id || null;
  const nextPartner = approvedPartnerId || null;
  const partnerChanged = Boolean(submittedPartner && nextPartner && nextPartner !== submittedPartner);

  return readingChanged || partnerChanged;
};

export const computePreviewUnits = ({
  approvedReading,
  previousReading,
  multiplier = 1,
  isMeterReset = false,
} = {}) => {
  if (isMeterReset) return null;
  if (
    approvedReading === '' ||
    approvedReading === null ||
    approvedReading === undefined ||
    previousReading === null ||
    previousReading === undefined
  ) {
    return null;
  }
  const cur = Number(approvedReading);
  const prev = Number(previousReading);
  const mult = Number(multiplier || 1);
  if (!Number.isFinite(cur) || !Number.isFinite(prev) || !Number.isFinite(mult) || mult <= 0) {
    return null;
  }
  return round3((cur - prev) * mult);
};

export const parseApprovalRpcError = (err) => {
  const raw = String(err?.message || err || 'Unable to process review action');
  if (raw.includes('MAKER_CHECKER_BLOCKED')) {
    return {
      code: 'MAKER_CHECKER_BLOCKED',
      message: 'Maker-Checker rule: You cannot approve or accept anomalies on your own meter reading submission.',
    };
  }
  if (raw.includes('BLOCKING_EXCEPTION_NOT_ACCEPTABLE')) {
    return {
      code: 'BLOCKING_EXCEPTION_NOT_ACCEPTABLE',
      message:
        'Blocking exceptions (unlisted meter or unable to read) cannot be accepted as anomalies. Link an active meter, enter a verified reading, or reject/request revision.',
    };
  }
  if (raw.includes('NO_ACTIVE_ANOMALIES')) {
    return {
      code: 'NO_ACTIVE_ANOMALIES',
      message: 'This reading has no active anomalies to accept.',
    };
  }
  if (raw.includes('ALREADY_PROCESSED')) {
    return {
      code: 'ALREADY_PROCESSED',
      message: raw.replace(/^.*ALREADY_PROCESSED:\s*/i, '').trim() || 'This reading has already been processed.',
    };
  }
  if (raw.includes('DUPLICATE_APPROVED_DATE') || raw.includes('uq_billing_meter_readings_approved_meter_date')) {
    return {
      code: 'DUPLICATE_APPROVED_DATE',
      message:
        raw.replace(/^.*DUPLICATE_APPROVED_DATE:\s*/i, '').trim() ||
        'An approved reading already exists for this meter and date.',
    };
  }
  if (raw.toLowerCase().includes('forbidden') || err?.code === '42501') {
    return {
      code: 'FORBIDDEN',
      message: raw,
    };
  }
  return { code: 'ERROR', message: raw };
};

const offlineReviewReading = ({
  readingId,
  decision,
  approvedReading = null,
  approvedPartnerId = null,
  reason = '',
  isMeterReset = null,
  allowSelfOverride = false,
  meterId = null,
  actorUser = null,
}) => {
  const rows = getOfflineReadingsRaw();
  const idx = rows.findIndex((r) => r.id === readingId);
  if (idx === -1) throw new Error('Meter reading not found.');

  const row = rows[idx];
  if (row.status !== 'pending_approval') {
    throw new Error(`ALREADY_PROCESSED: This reading is already ${row.status}.`);
  }

  const trimmedReason = String(reason || '').trim();
  const actorId = actorUser?.id || 'offline-checker';
  const isMasterAdmin = actorUser?.roleId === 'master_admin';
  const nowIso = new Date().toISOString();

  if (decision === 'revision_requested' || decision === 'rejected') {
    if (!trimmedReason) {
      throw new Error(`A reason is required when marking a reading as ${decision}.`);
    }
    const updated = {
      ...row,
      status: decision,
      rejection_reason: trimmedReason,
      approved_by: actorId,
      approved_at: nowIso,
      updated_at: nowIso,
    };
    const nextRows = [...rows];
    nextRows[idx] = updated;
    setOfflineReadingsRaw(nextRows);

    appendOfflineEvent({
      reading_id: row.id,
      action: decision,
      from_status: 'pending_approval',
      to_status: decision,
      actor_id: actorId,
      reason: trimmedReason,
      extra_data: {},
      created_at: nowIso,
    });
    return hydrateOfflineReading(updated);
  }

  if (decision !== 'approved') {
    throw new Error(`Invalid review decision: ${decision}`);
  }

  if (isSelfSubmission(row, actorId) && !(isMasterAdmin && allowSelfOverride)) {
    throw new Error('MAKER_CHECKER_BLOCKED: You cannot approve your own meter reading submission.');
  }

  const allOfflineMeters = getOfflineMetersRaw();
  let targetMeterId = row.meter_id || null;
  let linkedMeter = false;
  let meter = null;

  if (!row.meter_id) {
    if (!meterId) {
      throw new Error('Cannot approve an unlisted meter flag without a linked meter.');
    }
    meter = allOfflineMeters.find((m) => m.id === meterId) || null;
    if (!meter) throw new Error('Selected meter was not found.');
    if (meter.status && meter.status !== 'active') {
      throw new Error(`Only an active meter can be linked to a reading (meter status: ${meter.status}).`);
    }
    if (meter.hub_id !== row.hub_id) {
      throw new Error('Selected meter belongs to a different hub.');
    }
    targetMeterId = meter.id;
    linkedMeter = true;
  } else {
    if (meterId && meterId !== row.meter_id) {
      throw new Error('Cannot reassign meter on an already-linked reading.');
    }
    meter = allOfflineMeters.find((m) => m.id === row.meter_id) || null;
  }

  const finalReading =
    approvedReading !== null && approvedReading !== undefined && approvedReading !== ''
      ? Number(approvedReading)
      : row.submitted_reading;

  if (finalReading === null || finalReading === undefined || !Number.isFinite(finalReading)) {
    throw new Error('An approved reading value is required before approving this entry.');
  }
  if (finalReading < 0) {
    throw new Error('Approved reading cannot be negative.');
  }

  const finalPartnerId =
    approvedPartnerId || row.tentative_partner_id || meter?.default_tentative_partner_id || null;
  if (linkedMeter && !finalPartnerId) {
    throw new Error('A tentative partner is required before approving this linked reading.');
  }
  const wasEdited = hasCheckerModification(row, {
    approvedReading: finalReading,
    approvedPartnerId: finalPartnerId,
  });

  if (wasEdited && !trimmedReason) {
    throw new Error('Correction reason is required when modifying the submitted reading or partner.');
  }

  const dup = rows.find(
    (r) =>
      r.id !== row.id &&
      r.meter_id === targetMeterId &&
      r.reading_date === row.reading_date &&
      r.status === 'approved'
  );
  if (dup) {
    throw new Error(
      `DUPLICATE_APPROVED_DATE: An approved reading already exists for this meter on ${row.reading_date}.`
    );
  }

  const multiplier = Number(meter?.multiplier || 1);
  const effectiveReset = isMeterReset === null || isMeterReset === undefined ? Boolean(row.is_meter_reset) : Boolean(isMeterReset);

  const priorApproved = rows
    .filter(
      (r) =>
        r.id !== row.id &&
        r.meter_id === targetMeterId &&
        r.status === 'approved' &&
        String(r.reading_date) < String(row.reading_date)
    )
    .sort((a, b) => String(b.reading_date).localeCompare(String(a.reading_date)))[0];

  const prevVal = priorApproved
    ? Number(priorApproved.approved_reading ?? priorApproved.submitted_reading)
    : null;
  const units = computePreviewUnits({
    approvedReading: finalReading,
    previousReading: prevVal,
    multiplier,
    isMeterReset: effectiveReset,
  });

  const cleanedAcceptedFlags = splitAnomalyFlags(row.accepted_anomaly_flags).dataAnomalies;
  const preservedDataFlags = splitAnomalyFlags(row.anomaly_flags).dataAnomalies.filter(
    (f) => f !== 'lower_than_previous' && f !== 'zero_consumption' && f !== 'meter_reset'
  );
  const nextFlags = [...preservedDataFlags];
  if (effectiveReset) {
    if (!cleanedAcceptedFlags.includes('meter_reset')) {
      nextFlags.push('meter_reset');
    }
  } else if (prevVal !== null) {
    if (finalReading < prevVal && !cleanedAcceptedFlags.includes('lower_than_previous')) {
      nextFlags.push('lower_than_previous');
    } else if (finalReading === prevVal && !cleanedAcceptedFlags.includes('zero_consumption')) {
      nextFlags.push('zero_consumption');
    }
  }

  const updated = {
    ...row,
    meter_id: targetMeterId,
    tentative_partner_id: row.tentative_partner_id || finalPartnerId,
    entry_type:
      linkedMeter && row.submitted_reading !== null && row.submitted_reading !== undefined
        ? 'standard'
        : row.entry_type,
    status: 'approved',
    approved_reading: finalReading,
    approved_tentative_partner_id: finalPartnerId,
    approved_by: actorId,
    approved_at: nowIso,
    previous_reading: prevVal,
    units_consumed: units,
    is_meter_reset: effectiveReset,
    anomaly_flags: nextFlags,
    accepted_anomaly_flags: cleanedAcceptedFlags,
    correction_reason: wasEdited ? trimmedReason : null,
    rejection_reason: null,
    updated_at: nowIso,
  };

  const nextRows = [...rows];
  nextRows[idx] = updated;

  // Refresh immediately following approved reading for out-of-order safety
  const following = nextRows
    .filter(
      (r) =>
        r.id !== row.id &&
        r.meter_id === targetMeterId &&
        r.status === 'approved' &&
        String(r.reading_date) > String(row.reading_date)
    )
    .sort((a, b) => String(a.reading_date).localeCompare(String(b.reading_date)))[0];

  if (following) {
    const fIdx = nextRows.findIndex((r) => r.id === following.id);
    const fVal = Number(following.approved_reading ?? following.submitted_reading);
    nextRows[fIdx] = {
      ...following,
      previous_reading: finalReading,
      units_consumed: following.is_meter_reset
        ? null
        : computePreviewUnits({
            approvedReading: fVal,
            previousReading: finalReading,
            multiplier,
            isMeterReset: false,
          }),
      updated_at: nowIso,
    };
  }

  setOfflineReadingsRaw(nextRows);

  appendOfflineEvent({
    reading_id: row.id,
    action: wasEdited ? 'approved_with_correction' : 'approved',
    from_status: 'pending_approval',
    to_status: 'approved',
    actor_id: actorId,
    reason: trimmedReason || null,
    extra_data: {
      submitted_reading: row.submitted_reading,
      approved_reading: finalReading,
      self_approval_override: Boolean(isSelfSubmission(row, actorId) && allowSelfOverride),
      linked_meter_id: linkedMeter ? targetMeterId : null,
      unlisted_meter_number: row.extra_data?.unlisted_meter_number || null,
    },
    created_at: nowIso,
  });

  return hydrateOfflineReading(updated);
};

const offlineReopenReading = ({ readingId, reason = '', actorUser = null }) => {
  if (actorUser?.roleId !== 'master_admin') {
    throw new Error('Forbidden: Only Master Admin can re-open an approved meter reading.');
  }
  const trimmedReason = String(reason || '').trim();
  if (!trimmedReason) {
    throw new Error('A reason is required to re-open an approved meter reading.');
  }
  const rows = getOfflineReadingsRaw();
  const idx = rows.findIndex((r) => r.id === readingId);
  if (idx === -1) throw new Error('Meter reading not found.');
  const row = rows[idx];
  if (row.status !== 'approved') {
    throw new Error(`Only approved readings can be re-opened (current status: ${row.status}).`);
  }

  const nowIso = new Date().toISOString();
  const updated = {
    ...row,
    status: 'pending_approval',
    approved_reading: null,
    approved_tentative_partner_id: null,
    approved_by: null,
    approved_at: null,
    correction_reason: null,
    updated_at: nowIso,
  };

  const nextRows = [...rows];
  nextRows[idx] = updated;

  // Refresh immediately following approved reading's delta pointer (mirrors reopen_billing_meter_reading RPC)
  if (row.meter_id) {
    const meter = getOfflineMetersRaw().find((m) => m.id === row.meter_id);
    const multiplier = Number(meter?.multiplier || 1);

    const following = nextRows
      .filter(
        (r) =>
          r.id !== row.id &&
          r.meter_id === row.meter_id &&
          r.status === 'approved' &&
          String(r.reading_date) > String(row.reading_date)
      )
      .sort((a, b) => {
        const dCmp = String(a.reading_date).localeCompare(String(b.reading_date));
        return dCmp !== 0 ? dCmp : String(a.submitted_at || '').localeCompare(String(b.submitted_at || ''));
      })[0];

    if (following) {
      const priorApproved = nextRows
        .filter(
          (r) =>
            r.id !== row.id &&
            r.id !== following.id &&
            r.meter_id === row.meter_id &&
            r.status === 'approved' &&
            String(r.reading_date) < String(following.reading_date)
        )
        .sort((a, b) => {
          const dCmp = String(b.reading_date).localeCompare(String(a.reading_date));
          return dCmp !== 0 ? dCmp : String(b.submitted_at || '').localeCompare(String(a.submitted_at || ''));
        })[0];

      const priorReading = priorApproved
        ? Number(priorApproved.approved_reading ?? priorApproved.submitted_reading)
        : null;
      const followingVal = following.approved_reading ?? following.submitted_reading;
      const fIdx = nextRows.findIndex((r) => r.id === following.id);
      nextRows[fIdx] = {
        ...following,
        previous_reading: priorReading,
        units_consumed:
          following.is_meter_reset || priorReading === null || followingVal === null || followingVal === undefined
            ? null
            : computePreviewUnits({
                approvedReading: Number(followingVal),
                previousReading: priorReading,
                multiplier,
                isMeterReset: false,
              }),
        updated_at: nowIso,
      };
    }
  }

  setOfflineReadingsRaw(nextRows);

  appendOfflineEvent({
    reading_id: row.id,
    action: 'reopened',
    from_status: 'approved',
    to_status: 'pending_approval',
    actor_id: actorUser.id,
    reason: trimmedReason,
    extra_data: {
      prior_approved_reading: row.approved_reading,
      prior_approved_partner_id: row.approved_tentative_partner_id ?? null,
    },
    created_at: nowIso,
  });

  return hydrateOfflineReading(updated);
};

// Offline mirror of accept_billing_meter_anomalies: moves active flags into accepted_anomaly_flags
const offlineAcceptAnomalies = ({ readingId, reason = '', allowSelfOverride = false, actorUser = null }) => {
  const trimmedReason = String(reason || '').trim();
  if (!trimmedReason) throw new Error('A reason is required to accept an anomaly.');

  const rows = getOfflineReadingsRaw();
  const idx = rows.findIndex((r) => r.id === readingId);
  if (idx === -1) throw new Error('Meter reading not found.');
  const row = rows[idx];
  if (row.status !== 'pending_approval' && row.status !== 'approved') {
    throw new Error(
      `Anomalies can only be accepted on pending or approved readings (current status: ${row.status}).`
    );
  }
  const { dataAnomalies, blockingExceptions } = splitAnomalyFlags(row.anomaly_flags);
  if (dataAnomalies.length === 0) {
    if (blockingExceptions.length > 0) {
      throw new Error(
        'BLOCKING_EXCEPTION_NOT_ACCEPTABLE: Blocking exceptions (unlisted meter / unable to read) cannot be accepted as anomalies.'
      );
    }
    throw new Error('NO_ACTIVE_ANOMALIES: This reading has no active anomalies to accept.');
  }

  const actorId = actorUser?.id || 'offline-checker';
  const isMasterAdmin = actorUser?.roleId === 'master_admin';
  if (isSelfSubmission(row, actorId) && !(isMasterAdmin && allowSelfOverride)) {
    throw new Error(
      'MAKER_CHECKER_BLOCKED: You cannot accept anomalies on your own meter reading submission.'
    );
  }

  const now = new Date().toISOString();
  const updated = {
    ...row,
    accepted_anomaly_flags: Array.from(new Set([...(row.accepted_anomaly_flags || []), ...dataAnomalies])),
    anomaly_flags: blockingExceptions,
    anomalies_accepted_by: actorId,
    anomalies_accepted_at: now,
    anomalies_accept_reason: trimmedReason,
    updated_at: now,
  };
  const nextRows = [...rows];
  nextRows[idx] = updated;
  setOfflineReadingsRaw(nextRows);

  appendOfflineEvent({
    reading_id: row.id,
    action: 'anomalies_accepted',
    from_status: row.status,
    to_status: row.status,
    actor_id: actorId,
    reason: trimmedReason,
    extra_data: { accepted_flags: dataAnomalies },
  });

  return hydrateOfflineReading(updated);
};

export const billingMeterApprovalService = {
  async getLatestPriorApprovedReading(meterId, beforeDate) {
    if (!meterId || !beforeDate) return null;
    if (isOfflineBypassEnv()) {
      const prior = getOfflineReadingsRaw()
        .filter(
          (r) =>
            r.meter_id === meterId &&
            r.status === 'approved' &&
            String(r.reading_date) < String(beforeDate)
        )
        .sort((a, b) => String(b.reading_date).localeCompare(String(a.reading_date)))[0];
      return prior ? hydrateOfflineReading(prior) : null;
    }

    const { data, error } = await supabase
      .from('billing_meter_readings')
      .select('id, reading_date, submitted_reading, approved_reading, units_consumed, is_meter_reset')
      .eq('meter_id', meterId)
      .eq('status', 'approved')
      .lt('reading_date', beforeDate)
      .order('reading_date', { ascending: false })
      .order('submitted_at', { ascending: false })
      .limit(1);

    if (error || !data?.length) return null;
    return data[0];
  },

  async reviewReading({
    readingId,
    decision,
    approvedReading = null,
    approvedPartnerId = null,
    reason = '',
    isMeterReset = null,
    allowSelfOverride = false,
    meterId = null,
    actorUser = null,
  }) {
    if (!readingId) throw new Error('readingId is required');

    const rawApproved = typeof approvedReading === 'string' ? approvedReading.trim() : approvedReading;
    const hasApprovedReading =
      rawApproved !== '' && rawApproved !== null && rawApproved !== undefined;
    const numericReading = hasApprovedReading ? Number(rawApproved) : null;
    if (hasApprovedReading && !Number.isFinite(numericReading)) {
      throw new Error('Approved reading must be a valid number.');
    }

    if (isOfflineBypassEnv()) {
      return offlineReviewReading({
        readingId,
        decision,
        approvedReading: numericReading,
        approvedPartnerId,
        reason,
        isMeterReset,
        allowSelfOverride,
        meterId,
        actorUser,
      });
    }

    const { data, error } = await supabase.rpc('review_billing_meter_reading', {
      p_reading_id: readingId,
      p_decision: decision,
      p_approved_reading: numericReading,
      p_approved_tentative_partner_id: approvedPartnerId || null,
      p_reason: String(reason || '').trim() || null,
      p_is_meter_reset: isMeterReset === null || isMeterReset === undefined ? null : Boolean(isMeterReset),
      p_allow_self_override: Boolean(allowSelfOverride),
      p_meter_id: meterId || null,
    });

    if (error) throwRpcError(error);
    return data;
  },

  async reopenReading({ readingId, reason = '', actorUser = null }) {
    if (!readingId) throw new Error('readingId is required');
    if (isOfflineBypassEnv()) {
      return offlineReopenReading({ readingId, reason, actorUser });
    }

    const { data, error } = await supabase.rpc('reopen_billing_meter_reading', {
      p_reading_id: readingId,
      p_reason: String(reason || '').trim(),
    });

    if (error) throwRpcError(error);
    return data;
  },

  async acceptAnomalies({ readingId, reason = '', allowSelfOverride = false, actorUser = null }) {
    if (!readingId) throw new Error('readingId is required');
    if (isOfflineBypassEnv()) {
      return offlineAcceptAnomalies({ readingId, reason, allowSelfOverride, actorUser });
    }

    const { data, error } = await supabase.rpc('accept_billing_meter_anomalies', {
      p_reading_id: readingId,
      p_reason: String(reason || '').trim(),
      p_allow_self_override: Boolean(allowSelfOverride),
    });

    if (error) throwRpcError(error);
    return data;
  },
};