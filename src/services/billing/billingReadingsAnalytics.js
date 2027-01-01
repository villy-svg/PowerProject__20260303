import { getMappedMachines, getParentMeterId, isSubMeter } from './billingMeterService';
import { round3 } from './billingUtils';
import {
  formatBillingMonthLabel,
  compareReadingsChronological,
  assignReadingBillingMonths,
} from './billingCycleUtils';

export { getParentMeterId, isSubMeter };

// Returns true when an admin has toggled a partner off from total unit rollups (default: included).
export const isPartnerExcludedFromUnitTotals = (partner) =>
  Boolean(partner?.extra_data?.exclude_from_unit_totals);

export const READING_STATUS_BADGE = {
  approved: { label: 'Approved', cls: 'badge-success' },
  pending_approval: { label: 'Pending', cls: 'badge-warning' },
  revision_requested: { label: 'Revision', cls: 'badge-warning' },
  rejected: { label: 'Rejected', cls: 'badge-danger' },
  superseded: { label: 'Superseded', cls: '' },
};

// Shared formatter for meter reading values & unit deltas across Billing views
export const formatMeterNumber = (val) => {
  if (val === null || val === undefined || val === '') return '—';
  const num = Number(val);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString('en-IN', { maximumFractionDigits: 3 });
};

export const formatReadingTimestamp = (iso) => {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const DELTA_ANOMALY_FLAGS = new Set(['lower_than_previous', 'zero_consumption', 'meter_reset']);

// Flags a checker already accepted for a reading (accepted_anomaly_flags) are never re-raised.
export const computeDeltaFlags = (
  existingFlags = [],
  effectiveVal,
  prevVal,
  isMeterReset = false,
  acceptedFlags = []
) => {
  const accepted = new Set(Array.isArray(acceptedFlags) ? acceptedFlags : []);
  const preserved = (Array.isArray(existingFlags) ? existingFlags : []).filter(
    (f) => !DELTA_ANOMALY_FLAGS.has(f) && !accepted.has(f)
  );
  if (isMeterReset) {
    return accepted.has('meter_reset') ? preserved : [...preserved, 'meter_reset'];
  }
  if (prevVal === null || prevVal === undefined) return preserved;
  if (effectiveVal < prevVal) {
    return accepted.has('lower_than_previous') ? preserved : [...preserved, 'lower_than_previous'];
  }
  if (effectiveVal === prevVal) {
    return accepted.has('zero_consumption') ? preserved : [...preserved, 'zero_consumption'];
  }
  return preserved;
};

export const getEffectiveReadingValue = (row) => {
  if (!row) return null;
  if (row.approved_reading !== null && row.approved_reading !== undefined) {
    return Number(row.approved_reading);
  }
  if (row.submitted_reading !== null && row.submitted_reading !== undefined) {
    return Number(row.submitted_reading);
  }
  return null;
};

export const getEffectivePartner = (row) =>
  row?.approved_partner || row?.tentative_partner || null;

// Checks whether a reading/meter belongs to a partner toggled off from total unit rollups
const isReadingExcludedFromUnitTotals = (row, meter = null) => {
  const partner = getEffectivePartner(row) || meter?.default_partner || row?.meter?.default_partner || null;
  return isPartnerExcludedFromUnitTotals(partner);
};

const INACTIVE_ANOMALY_STATUSES = new Set(['rejected', 'superseded']);

// Navigator views exclude rejected & superseded readings (preserved in MeterHistoryModal).
export const isLiveNavigatorReading = (row) =>
  Boolean(row) && !INACTIVE_ANOMALY_STATUSES.has(row.status);

// Rejected and superseded readings retain anomaly_flags for audit history,
// but do not count as active anomalies in KPIs, queues, or row badges.
export const hasAnomalies = (row) =>
  isLiveNavigatorReading(row) &&
  Array.isArray(row.anomaly_flags) &&
  row.anomaly_flags.length > 0;

export const isEditedByChecker = (row) => {
  if (!row || row.status !== 'approved') return false;
  // Align 3-decimal comparison with hasCheckerModification in billingMeterApprovalService
  const approvedRounded = round3(row.approved_reading);
  const submittedRounded = round3(row.submitted_reading);
  const readingEdited =
    approvedRounded !== null &&
    submittedRounded !== null &&
    approvedRounded !== submittedRounded;
  const partnerEdited =
    Boolean(row.approved_tentative_partner_id) &&
    row.approved_tentative_partner_id !== row.tentative_partner_id;
  return readingEdited || partnerEdited;
};

/**
 * Collapses live readings into 1 meter-wise summary row per meter (unlisted readings
 * with null meter_id stay individual rows). Sums approved `units_consumed` (reset- &
 * multiplier-safe, equalling `latest - opening` on continuous chains) and attaches
 * `periodOpeningReading`, `periodApprovedUnits`, `periodReadingCount`, and an
 * actionable representative reading when a pending/anomalous entry exists.
 */
export const summarizeReadingsByMeter = (readings = []) => {
  const byKey = new Map();
  readings.filter(isLiveNavigatorReading).forEach((r) => {
    const key = r.meter_id || `unlisted:${r.id}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(r);
  });

  const summaries = [];
  byKey.forEach((rows) => {
    const sorted = [...rows].sort(compareReadingsChronological);
    const earliest = sorted[0];
    const latest = sorted[sorted.length - 1];

    // If the meter had a pending or anomalous reading earlier in the period while latest is
    // already approved/clean, surface the latest actionable row so reviewers never miss it.
    let representative = latest;
    if (latest.status !== 'pending_approval' && !hasAnomalies(latest)) {
      for (let i = sorted.length - 2; i >= 0; i -= 1) {
        if (sorted[i].status === 'pending_approval' || hasAnomalies(sorted[i])) {
          representative = sorted[i];
          break;
        }
      }
    }

    let approvedSum = 0;
    let hasApproved = false;
    let periodHasPending = false;
    let periodHasAnomaly = false;
    sorted.forEach((r) => {
      if (r.status === 'pending_approval') periodHasPending = true;
      if (hasAnomalies(r)) periodHasAnomaly = true;
      if (r.status === 'approved' && r.units_consumed !== null && r.units_consumed !== undefined) {
        hasApproved = true;
        approvedSum += Number(r.units_consumed) || 0;
      }
    });

    const periodOpeningReading =
      earliest.previous_reading !== null && earliest.previous_reading !== undefined
        ? earliest.previous_reading
        : sorted.length > 1
          ? getEffectiveReadingValue(earliest)
          : null;

    // Preserve representative reading fields untouched so review/approval RPCs never receive mutated values;
    // attach period-level display values under explicit `period*` metadata fields.
    summaries.push({
      ...representative,
      actionableReading: representative,
      latestReading: latest,
      periodOpeningReading,
      periodLatestReading: getEffectiveReadingValue(latest),
      periodLatestDate: latest.reading_date || representative.reading_date,
      periodApprovedUnits: hasApproved ? round3(approvedSum) : null,
      periodReadingCount: sorted.length,
      periodHasPending,
      periodHasAnomaly,
    });
  });

  return summaries.sort(
    (a, b) =>
      String(b.periodLatestDate || b.reading_date || '').localeCompare(
        String(a.periodLatestDate || a.reading_date || '')
      ) ||
      String(a.meter?.meter_code || '').localeCompare(String(b.meter?.meter_code || ''))
  );
};

/**
 * Computes top-layer KPI metrics for the All-Hubs Navigator.
 */
export const computeNavigatorMetrics = ({ activeMeters = [], readings = [] } = {}) => {
  const liveReadings = readings.filter(isLiveNavigatorReading);
  const capturedMeterIds = new Set();
  let pendingCount = 0;
  let anomalyCount = 0;
  let totalApprovedUnits = 0;

  liveReadings.forEach((r) => {
    if (r.meter_id) {
      capturedMeterIds.add(r.meter_id);
    }
    if (r.status === 'pending_approval') pendingCount += 1;
    if (hasAnomalies(r)) anomalyCount += 1;
    // Exclude sub-meters (never double-count master + sub-meter) and partners toggled off from unit totals.
    if (
      r.status === 'approved' &&
      r.units_consumed !== null &&
      r.units_consumed !== undefined &&
      !isSubMeter(r.meter) &&
      !isReadingExcludedFromUnitTotals(r)
    ) {
      totalApprovedUnits += Number(r.units_consumed) || 0;
    }
  });

  const activeMeterIds = new Set(activeMeters.map((m) => m.id));
  const capturedActiveCount = Array.from(capturedMeterIds).filter((id) => activeMeterIds.has(id)).length;
  const missingMeters = activeMeters.filter((m) => !capturedMeterIds.has(m.id));
  const totalActiveMeters = activeMeters.length;
  const coveragePct = totalActiveMeters > 0
    ? Math.round((capturedActiveCount / totalActiveMeters) * 100)
    : 0;

  return {
    totalActiveMeters,
    capturedCount: capturedActiveCount,
    coveragePct,
    missingMeters,
    pendingCount,
    anomalyCount,
    totalApprovedUnits: round3(totalApprovedUnits),
  };
};

/**
 * Lens 1: Groups active meters and their meter-wise period summary by Hub.
 * Excludes rejected & superseded readings so a rejected duplicate never shadows
 * a valid capture, shows opening -> latest across the period, and flags unclosed
 * mid-month meters once period close is reached.
 */
export const groupMetersByHub = ({
  activeMeters = [],
  readings = [],
  periodToDate = null,
  todayDate = null,
} = {}) => {
  const summaryByMeter = new Map();
  summarizeReadingsByMeter(readings).forEach((summary) => {
    if (summary.meter_id) summaryByMeter.set(summary.meter_id, summary);
  });

  const periodCloseReached =
    Boolean(periodToDate) && Boolean(todayDate) && String(todayDate) >= String(periodToDate);

  const hubMap = new Map();
  activeMeters.forEach((meter) => {
    const hubId = meter.hub_id || 'unassigned';
    if (!hubMap.has(hubId)) {
      hubMap.set(hubId, {
        hubId,
        hubName: meter.hub?.name || 'Unassigned Hub',
        hubCode: meter.hub?.hub_code || '',
        totalMeters: 0,
        capturedCount: 0,
        pendingCount: 0,
        anomalyCount: 0,
        approvedUnits: 0,
        meters: [],
      });
    }
    const group = hubMap.get(hubId);
    const summary = summaryByMeter.get(meter.id) || null;
    const periodApprovedUnits = summary ? summary.periodApprovedUnits : null;
    const latestDate = summary?.periodLatestDate || summary?.reading_date;
    const isUnclosedMidMonth = Boolean(
      periodCloseReached &&
        summary &&
        latestDate &&
        String(latestDate) < String(periodToDate)
    );

    group.totalMeters += 1;
    if (summary) group.capturedCount += 1;
    if (summary?.periodHasPending || summary?.status === 'pending_approval') group.pendingCount += 1;
    if (summary?.periodHasAnomaly || (summary && hasAnomalies(summary)) || isUnclosedMidMonth) {
      group.anomalyCount += 1;
    }
    if (
      periodApprovedUnits !== null &&
      !isSubMeter(meter) &&
      !isReadingExcludedFromUnitTotals(summary, meter)
    ) {
      group.approvedUnits += periodApprovedUnits;
    }
    group.meters.push({
      meter,
      latestReading: summary,
      periodApprovedUnits,
      periodOpeningReading: summary?.periodOpeningReading ?? null,
      isUnclosedMidMonth,
      periodToDate: isUnclosedMidMonth ? periodToDate : null,
    });
  });

  return Array.from(hubMap.values())
    .map((g) => ({
      ...g,
      approvedUnits: round3(g.approvedUnits),
      missingCount: g.totalMeters - g.capturedCount,
    }))
    .sort((a, b) => a.hubName.localeCompare(b.hubName));
};

/**
 * Lens 2: Groups live readings & default-assigned meters across all hubs by Tentative Partner.
 * Collapses readings to 1 meter-wise row per meter (full mid-month & rejected history lives in MeterHistoryModal).
 */
export const groupReadingsByPartner = ({ activeMeters = [], readings = [], partners = [] } = {}) => {
  const partnerMap = new Map();

  const ensurePartner = (partnerObj) => {
    const id = partnerObj?.id || '__unassigned__';
    if (!partnerMap.has(id)) {
      partnerMap.set(id, {
        partnerId: id,
        partnerName: partnerObj?.partner_name || 'Unassigned Partner',
        partnerCode: partnerObj?.partner_code || '',
        partnerType: partnerObj?.partner_type || '',
        whatsappTag: partnerObj?.whatsapp_tag || '',
        excludeFromUnitTotals: isPartnerExcludedFromUnitTotals(partnerObj),
        hubIds: new Set(),
        meterIds: new Set(),
        capturedMeterIds: new Set(),
        approvedUnits: 0,
        pendingCount: 0,
        anomalyCount: 0,
        rawReadings: [],
      });
    }
    return partnerMap.get(id);
  };

  partners
    .filter((p) => p.is_active)
    .forEach((p) => ensurePartner(p));

  activeMeters.forEach((m) => {
    if (!m.default_partner) return;
    const entry = ensurePartner(m.default_partner);
    entry.meterIds.add(m.id);
    if (m.hub_id) entry.hubIds.add(m.hub_id);
  });

  readings
    .filter(isLiveNavigatorReading)
    .forEach((r) => {
      const partner = getEffectivePartner(r);
      const entry = ensurePartner(partner);
      if (r.hub_id) entry.hubIds.add(r.hub_id);
      if (r.meter_id) {
        entry.meterIds.add(r.meter_id);
        entry.capturedMeterIds.add(r.meter_id);
      }
      if (r.status === 'pending_approval') entry.pendingCount += 1;
      if (hasAnomalies(r)) entry.anomalyCount += 1;
      if (r.status === 'approved' && r.units_consumed != null && !isSubMeter(r.meter)) {
        entry.approvedUnits += Number(r.units_consumed) || 0;
      }
      entry.rawReadings.push(r);
    });

  return Array.from(partnerMap.values())
    .filter((p) => p.meterIds.size > 0 || p.rawReadings.length > 0)
    .map((p) => ({
      partnerId: p.partnerId,
      partnerName: p.partnerName,
      partnerCode: p.partnerCode,
      partnerType: p.partnerType,
      whatsappTag: p.whatsappTag,
      excludeFromUnitTotals: p.excludeFromUnitTotals,
      hubCount: p.hubIds.size,
      meterCount: p.meterIds.size,
      capturedCount: p.capturedMeterIds.size,
      missingCount: Math.max(0, p.meterIds.size - p.capturedMeterIds.size),
      approvedUnits: round3(p.approvedUnits),
      pendingCount: p.pendingCount,
      anomalyCount: p.anomalyCount,
      readings: summarizeReadingsByMeter(p.rawReadings),
    }))
    .sort((a, b) => b.approvedUnits - a.approvedUnits || a.partnerName.localeCompare(b.partnerName));
};

/**
 * Group By Month: Buckets live readings by logical billing month (using the 1st-to-3rd
 * grace anchor in `first_to_first` mode) and collapses each month to 1 row per meter.
 */
export const groupReadingsByMonth = ({ readings = [], cycleMode = 'first_to_first' } = {}) => {
  const liveReadings = readings.filter(isLiveNavigatorReading);
  const monthByKey = assignReadingBillingMonths(liveReadings, cycleMode);
  const monthMap = new Map();

  liveReadings.forEach((r) => {
    const monthKey = monthByKey.get(r.id ?? r) || 'unknown';
    if (!monthMap.has(monthKey)) {
      monthMap.set(monthKey, {
        monthKey,
        monthLabel: formatBillingMonthLabel(monthKey),
        meterIds: new Set(),
        hubIds: new Set(),
        approvedUnits: 0,
        pendingCount: 0,
        anomalyCount: 0,
        rawReadings: [],
      });
    }
    const entry = monthMap.get(monthKey);
    if (r.meter_id) entry.meterIds.add(r.meter_id);
    if (r.hub_id) entry.hubIds.add(r.hub_id);
    if (r.status === 'pending_approval') entry.pendingCount += 1;
    if (hasAnomalies(r)) entry.anomalyCount += 1;
    if (
      r.status === 'approved' &&
      r.units_consumed != null &&
      !isSubMeter(r.meter) &&
      !isReadingExcludedFromUnitTotals(r)
    ) {
      entry.approvedUnits += Number(r.units_consumed) || 0;
    }
    entry.rawReadings.push(r);
  });

  return Array.from(monthMap.values())
    .map((m) => ({
      monthKey: m.monthKey,
      monthLabel: m.monthLabel,
      meterCount: m.meterIds.size,
      hubCount: m.hubIds.size,
      approvedUnits: round3(m.approvedUnits),
      pendingCount: m.pendingCount,
      anomalyCount: m.anomalyCount,
      readings: summarizeReadingsByMeter(m.rawReadings),
    }))
    .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
};

const escapeCsvCell = (val) => {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

/**
 * Generates an Excel/Google Sheets ready CSV string for the filtered readings ledger.
 */
export const buildReadingsCsv = (rows = []) => {
  const headers = [
    'Reading Date',
    'Hub Code',
    'Hub Name',
    'Meter Code',
    'Meter Label',
    'Partner',
    'Previous Reading',
    'Submitted Reading',
    'Approved Reading',
    'Units Consumed',
    'Unit',
    'Status',
    'Anomalies',
    'WhatsApp Shared',
    'Correction Reason',
    'Mapped Machines',
  ];

  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => {
      const partner = getEffectivePartner(r);
      const cells = [
        r.reading_date || '',
        r.hub?.hub_code || '',
        r.hub?.name || '',
        r.meter?.meter_code || '',
        r.meter?.meter_label || '',
        partner?.partner_name || '',
        r.previous_reading ?? '',
        r.submitted_reading ?? '',
        r.approved_reading ?? '',
        r.units_consumed ?? '',
        r.meter?.unit || 'kWh',
        r.status || '',
        Array.isArray(r.anomaly_flags) ? r.anomaly_flags.join(' | ') : '',
        r.shared_to_whatsapp_at ? 'Yes' : 'No',
        r.correction_reason || '',
        getMappedMachines(r.meter).join(' | '),
      ];
      return cells.map(escapeCsvCell).join(',');
    }),
  ];

  return lines.join('\n');
};
