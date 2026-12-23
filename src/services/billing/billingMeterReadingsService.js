import { supabase } from '../core/supabaseClient';
import { getMappedMachines } from './billingMeterService';
import { isOfflineBypassEnv } from '../core/offlineSnapshotService';
import {
  getOfflineMetersRaw,
  getOfflineReadingsRaw,
  setOfflineReadingsRaw,
  getOfflineEventsRaw,
  setOfflineEventsRaw,
  hydrateOfflineMeter,
  hydrateOfflineReading,
  makeOfflineId,
} from './billingOfflineStore';

export const BULK_READINGS_IMPORT_SAMPLE = [
  'meter_code,reading_date,reading_value,partner_code,notes',
  '24086908,2026-10-31,13400,INF,Oct closing reading',
  '24086908,2026-11-30,13825,INF,Nov closing reading',
  'MTR_ECT_02,2026-11-30,9420,,Backfill from Excel',
].join('\n');

const round3 = (val) => Math.round(val * 1000) / 1000;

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

const DELTA_ANOMALY_FLAGS = new Set(['lower_than_previous', 'zero_consumption']);

const computeDeltaFlags = (existingFlags = [], effectiveVal, prevVal, isMeterReset = false) => {
  const preserved = (Array.isArray(existingFlags) ? existingFlags : []).filter(
    (f) => !DELTA_ANOMALY_FLAGS.has(f)
  );
  if (prevVal === null || prevVal === undefined) return preserved;
  if (effectiveVal < prevVal && !isMeterReset) {
    return [...preserved, 'lower_than_previous'];
  }
  if (effectiveVal === prevVal) {
    return [...preserved, 'zero_consumption'];
  }
  return preserved;
};

const sameNullableNumber = (a, b) => {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (b === null || b === undefined) return false;
  return Number(a) === Number(b);
};

const sameStringArray = (a = [], b = []) =>
  Array.isArray(a) &&
  Array.isArray(b) &&
  a.length === b.length &&
  a.every((v, idx) => v === b[idx]);

const buildImportResult = ({ batchId, batchLabel, meterCount, rows }) => {
  const dates = rows.map((r) => r.reading_date).sort();
  return {
    batchId,
    batchLabel,
    insertedCount: rows.length,
    meterCount,
    minDate: dates[0] || null,
    maxDate: dates[dates.length - 1] || null,
    rows,
  };
};

/**
 * Normalizes YYYY-MM-DD, DD/MM/YYYY, or DD-MM-YYYY into strict YYYY-MM-DD.
 * Returns null if the string is not a valid calendar date.
 */
export const normalizeImportDate = (raw = '') => {
  const s = String(raw || '').trim();
  if (!s) return null;

  let y;
  let m;
  let d;
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  const dmyMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);

  if (isoMatch) {
    y = Number(isoMatch[1]);
    m = Number(isoMatch[2]);
    d = Number(isoMatch[3]);
  } else if (dmyMatch) {
    d = Number(dmyMatch[1]);
    m = Number(dmyMatch[2]);
    y = Number(dmyMatch[3]);
  } else {
    return null;
  }

  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return null;
  }

  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

const splitDelimitedLine = (line) => {
  if (line.includes('\t')) {
    return line.split('\t').map((c) => c.trim().replace(/^"|"$/g, ''));
  }
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
};

/**
 * Parses pasted TSV/CSV historical meter readings for one or multiple meters.
 * Columns: meter_code, reading_date, reading_value, partner_code (optional), notes (optional)
 */
export const parseBulkHistoricalReadingsText = (
  rawText = '',
  {
    meters = [],
    partners = [],
    existingApprovedKeys = new Set(),
    entryType = 'admin_backfill',
    status = 'approved',
  } = {}
) => {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { rows: [], validRows: [], errorCount: 0, uniqueMeterCount: 0 };
  }

  const meterBySerial = new Map();
  const meterByHubCode = new Map();
  const metersByBareCode = new Map();
  meters.forEach((m) => {
    const code = m.meter_code ? String(m.meter_code).trim().toUpperCase() : '';
    const serial = m.serial_number ? String(m.serial_number).trim().toUpperCase() : '';
    const hubCode = m.hub?.hub_code ? String(m.hub.hub_code).trim().toUpperCase() : '';
    if (serial) meterBySerial.set(serial, m);
    if (code) {
      if (!metersByBareCode.has(code)) metersByBareCode.set(code, []);
      metersByBareCode.get(code).push(m);
      if (hubCode) {
        meterByHubCode.set(`${hubCode}:${code}`, m);
        meterByHubCode.set(`${hubCode}/${code}`, m);
      }
    }
  });

  const partnerLookup = new Map();
  const partnerById = new Map();
  partners.forEach((p) => {
    if (!p?.id) return;
    partnerById.set(p.id, p);
    if (p.partner_code) partnerLookup.set(String(p.partner_code).trim().toUpperCase(), p);
    if (p.partner_name) partnerLookup.set(String(p.partner_name).trim().toUpperCase(), p);
  });

  const firstCells = splitDelimitedLine(lines[0]).map((c) => c.toLowerCase());
  const hasHeader =
    firstCells[0] === 'meter_code' ||
    firstCells[0] === 'meter' ||
    firstCells[1] === 'reading_date' ||
    firstCells[1] === 'date';
  const dataLines = hasHeader ? lines.slice(1) : lines;

  const seenKeys = new Set();
  const rows = dataLines.map((line, idx) => {
    const lineNumber = idx + (hasHeader ? 2 : 1);
    const [rawMeter = '', rawDate = '', rawValue = '', rawPartner = '', ...restNotes] =
      splitDelimitedLine(line);
    const notes = restNotes.join(', ').trim();

    const errors = [];
    const warnings = [];

    const meterKey = rawMeter.trim().toUpperCase();
    let meter = null;
    if (!meterKey) {
      errors.push('Meter code is required');
    } else if (meterByHubCode.has(meterKey)) {
      meter = meterByHubCode.get(meterKey);
    } else if (meterBySerial.has(meterKey)) {
      meter = meterBySerial.get(meterKey);
    } else {
      const bareMatches = metersByBareCode.get(meterKey) || [];
      if (bareMatches.length === 1) {
        meter = bareMatches[0];
      } else if (bareMatches.length > 1) {
        errors.push(`Ambiguous meter "${rawMeter}" across hubs — use HUB_CODE:METER_CODE or serial`);
      } else {
        errors.push(`Unknown meter "${rawMeter}"`);
      }
    }
    if (meter && !meter.hub_id) {
      errors.push('Meter is not assigned to a hub');
    }

    const readingDate = normalizeImportDate(rawDate);
    if (!rawDate.trim()) {
      errors.push('Date is required');
    } else if (!readingDate) {
      errors.push(`Invalid date "${rawDate}" (use YYYY-MM-DD or DD/MM/YYYY)`);
    }

    const cleanedValue = rawValue.replace(/,/g, '').trim();
    const readingValue = cleanedValue === '' ? NaN : Number(cleanedValue);
    if (!Number.isFinite(readingValue) || readingValue < 0) {
      errors.push(`Invalid reading "${rawValue}"`);
    }

    let partner = null;
    const partnerKey = rawPartner.trim().toUpperCase();
    if (partnerKey) {
      partner = partnerLookup.get(partnerKey) || null;
      if (!partner) errors.push(`Unknown partner "${rawPartner}"`);
    } else if (meter) {
      partner = meter.default_partner || partnerById.get(meter.default_tentative_partner_id) || null;
      if (!partner) errors.push('Partner required (no default partner on meter)');
    }

    if (meter && readingDate) {
      const compositeKey = `${meter.id}|${readingDate}`;
      if (seenKeys.has(compositeKey)) {
        errors.push('Duplicate meter + date in paste');
      } else {
        seenKeys.add(compositeKey);
      }
      if (status === 'approved' && existingApprovedKeys.has(compositeKey)) {
        errors.push('Approved reading already exists for this date');
      }
    }

    return {
      lineNumber,
      valid: errors.length === 0,
      errors,
      warnings,
      data: {
        meter,
        meter_id: meter?.id || null,
        hub_id: meter?.hub_id || null,
        meter_code: meter?.meter_code || rawMeter.trim().toUpperCase(),
        reading_date: readingDate || rawDate.trim(),
        reading_value: Number.isFinite(readingValue) ? round3(readingValue) : null,
        partner,
        tentative_partner_id: partner?.id || null,
        partner_name: partner?.partner_name || rawPartner.trim(),
        unit: meter?.unit || 'kWh',
        multiplier: Number(meter?.multiplier ?? 1) || 1,
        notes,
        preview_previous: null,
        preview_units: null,
      },
    };
  });

  // Preview chronological delta calculation per meter across valid rows
  const validRows = rows.filter((r) => r.valid);
  const byMeter = new Map();
  validRows.forEach((r) => {
    if (!byMeter.has(r.data.meter_id)) byMeter.set(r.data.meter_id, []);
    byMeter.get(r.data.meter_id).push(r);
  });

  byMeter.forEach((meterRows) => {
    const sorted = [...meterRows].sort((a, b) =>
      String(a.data.reading_date).localeCompare(String(b.data.reading_date))
    );
    let prev = null;
    sorted.forEach((row) => {
      if (entryType !== 'baseline' && prev !== null) {
        row.data.preview_previous = prev;
        const delta = round3((row.data.reading_value - prev) * row.data.multiplier);
        row.data.preview_units = delta;
        if (row.data.reading_value < prev) {
          row.warnings.push('Lower than previous reading');
        }
      }
      prev = row.data.reading_value;
    });
  });

  return {
    rows,
    validRows,
    errorCount: rows.length - validRows.length,
    uniqueMeterCount: byMeter.size,
  };
};

const summarizeImportBatches = (rows = []) => {
  const batchMap = new Map();
  rows.forEach((r) => {
    const batchId = r?.extra_data?.import_batch_id;
    if (!batchId) return;
    if (!batchMap.has(batchId)) {
      batchMap.set(batchId, {
        batchId,
        batchLabel: r.extra_data?.import_batch_label || 'Bulk historical import',
        importedAt: r.extra_data?.imported_at || r.created_at || r.submitted_at || null,
        rowCount: 0,
        meterIds: new Set(),
        minDate: r.reading_date || null,
        maxDate: r.reading_date || null,
      });
    }
    const entry = batchMap.get(batchId);
    entry.rowCount += 1;
    if (r.meter_id) entry.meterIds.add(r.meter_id);
    if (r.reading_date && (!entry.minDate || r.reading_date < entry.minDate)) {
      entry.minDate = r.reading_date;
    }
    if (r.reading_date && (!entry.maxDate || r.reading_date > entry.maxDate)) {
      entry.maxDate = r.reading_date;
    }
  });

  return Array.from(batchMap.values())
    .map((b) => ({
      batchId: b.batchId,
      batchLabel: b.batchLabel,
      importedAt: b.importedAt,
      rowCount: b.rowCount,
      meterCount: b.meterIds.size,
      minDate: b.minDate,
      maxDate: b.maxDate,
    }))
    .sort((a, b) => String(b.importedAt || '').localeCompare(String(a.importedAt || '')));
};

const IST_TIMEZONE = 'Asia/Kolkata';

export const READING_STATUS_BADGE = {
  approved: { label: 'Approved', cls: 'badge-success' },
  pending_approval: { label: 'Pending', cls: 'badge-warning' },
  revision_requested: { label: 'Revision', cls: 'badge-warning' },
  rejected: { label: 'Rejected', cls: 'badge-danger' },
  superseded: { label: 'Superseded', cls: '' },
};

/**
 * Returns the current YYYY-MM billing month in Asia/Kolkata IST (never UTC).
 */
export const getDefaultBillingMonthIST = (now = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value || String(now.getFullYear());
  const month = parts.find((p) => p.type === 'month')?.value || String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
};

export const BILLING_PERIOD_MODES = [
  { value: 'month', label: 'Single Month' },
  { value: 'last_3m', label: 'Last 3 Months' },
  { value: 'last_6m', label: 'Last 6 Months' },
  { value: 'all', label: 'All Time' },
];

const shiftMonthStr = (monthStr, deltaMonths) => {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthStr || '').trim());
  const baseYear = match ? Number(match[1]) : Number(getDefaultBillingMonthIST().slice(0, 4));
  const baseMonth = match ? Number(match[2]) : Number(getDefaultBillingMonthIST().slice(5, 7));
  const d = new Date(Date.UTC(baseYear, baseMonth - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

export const formatBillingMonthLabel = (monthStr = '') => {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthStr || '').trim());
  if (!match) return monthStr || 'Unknown';
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
};

/**
 * Maps a reading_date (YYYY-MM-DD) to its logical billing month (YYYY-MM).
 * In 1st-to-1st cycle mode, a reading taken on the 1st of a month closes the
 * previous month (e.g. 2026-12-01 -> 2026-11, 2027-01-01 -> 2026-12).
 */
export const getReadingBillingMonth = (readingDate = '', cycleMode = 'first_to_first') => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(readingDate || '').trim());
  if (!match) return 'unknown';
  const monthKey = `${match[1]}-${match[2]}`;
  if (cycleMode === 'first_to_first' && Number(match[3]) === 1) {
    return shiftMonthStr(monthKey, -1);
  }
  return monthKey;
};

/**
 * Converts a YYYY-MM month string into inclusive { fromDate, toDate } bounds.
 * - calendar (default): YYYY-MM-01 through YYYY-MM-lastDay
 * - first_to_first:     YYYY-MM-02 through nextMonth-01 (so the 1st-of-next-month
 *                       closing reading counts toward this billing month with zero overlap)
 */
export const getMonthDateBounds = (monthStr = '', cycleMode = 'calendar') => {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthStr || '').trim());
  if (!match) {
    const fallback = getDefaultBillingMonthIST();
    return getMonthDateBounds(fallback, cycleMode);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);

  if (cycleMode === 'first_to_first') {
    const nextMonthKey = shiftMonthStr(`${match[1]}-${match[2]}`, 1);
    return {
      fromDate: `${match[1]}-${match[2]}-02`,
      toDate: `${nextMonthKey}-01`,
    };
  }

  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    fromDate: `${match[1]}-${match[2]}-01`,
    toDate: `${match[1]}-${match[2]}-${String(lastDay).padStart(2, '0')}`,
  };
};

/**
 * Resolves inclusive { fromDate, toDate, label } for the Navigator's Period filter.
 */
export const getPeriodDateBounds = ({
  periodMode = 'month',
  billingMonth = '',
  cycleMode = 'first_to_first',
} = {}) => {
  if (periodMode === 'all') {
    return { fromDate: null, toDate: null, label: 'All Time' };
  }
  const anchorMonth = /^\d{4}-\d{2}$/.test(String(billingMonth || '').trim())
    ? billingMonth
    : getDefaultBillingMonthIST();

  if (periodMode === 'last_3m' || periodMode === 'last_6m') {
    const span = periodMode === 'last_6m' ? -5 : -2;
    const startBounds = getMonthDateBounds(shiftMonthStr(anchorMonth, span), cycleMode);
    const endBounds = getMonthDateBounds(anchorMonth, cycleMode);
    return {
      fromDate: startBounds.fromDate,
      toDate: endBounds.toDate,
      label: `${startBounds.fromDate} → ${endBounds.toDate}`,
    };
  }

  const single = getMonthDateBounds(anchorMonth, cycleMode);
  return { ...single, label: `${single.fromDate} → ${single.toDate}` };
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

export const hasAnomalies = (row) =>
  Array.isArray(row?.anomaly_flags) && row.anomaly_flags.length > 0;

export const isEditedByChecker = (row) => {
  if (!row || row.status !== 'approved') return false;
  const readingEdited =
    row.approved_reading !== null &&
    row.approved_reading !== undefined &&
    row.submitted_reading !== null &&
    row.submitted_reading !== undefined &&
    Number(row.approved_reading) !== Number(row.submitted_reading);
  const partnerEdited =
    Boolean(row.approved_tentative_partner_id) &&
    row.approved_tentative_partner_id !== row.tentative_partner_id;
  return readingEdited || partnerEdited;
};

/**
 * Computes top-layer KPI metrics for the All-Hubs Navigator.
 */
export const computeNavigatorMetrics = ({ activeMeters = [], readings = [] } = {}) => {
  const liveReadings = readings.filter((r) => r.status !== 'superseded');
  const capturedMeterIds = new Set();
  let pendingCount = 0;
  let anomalyCount = 0;
  let totalApprovedUnits = 0;

  liveReadings.forEach((r) => {
    if (r.meter_id && r.status !== 'rejected') {
      capturedMeterIds.add(r.meter_id);
    }
    if (r.status === 'pending_approval') pendingCount += 1;
    if (hasAnomalies(r)) anomalyCount += 1;
    if (r.status === 'approved' && r.units_consumed !== null && r.units_consumed !== undefined) {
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
 * Lens 1: Groups active meters and their latest period reading by Hub.
 */
export const groupMetersByHub = ({ activeMeters = [], readings = [] } = {}) => {
  const latestReadingByMeter = new Map();
  readings
    .filter((r) => r.status !== 'superseded')
    .forEach((r) => {
      if (!r.meter_id) return;
      const existing = latestReadingByMeter.get(r.meter_id);
      if (
        !existing ||
        String(r.reading_date || '') > String(existing.reading_date || '') ||
        (r.reading_date === existing.reading_date &&
          String(r.submitted_at || '') > String(existing.submitted_at || ''))
      ) {
        latestReadingByMeter.set(r.meter_id, r);
      }
    });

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
    const latest = latestReadingByMeter.get(meter.id) || null;
    group.totalMeters += 1;
    if (latest && latest.status !== 'rejected') group.capturedCount += 1;
    if (latest?.status === 'pending_approval') group.pendingCount += 1;
    if (latest && hasAnomalies(latest)) group.anomalyCount += 1;
    if (latest?.status === 'approved' && latest.units_consumed != null) {
      group.approvedUnits += Number(latest.units_consumed) || 0;
    }
    group.meters.push({ meter, latestReading: latest });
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
 * Lens 2: Groups readings & default-assigned meters across all hubs by Tentative Partner.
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
        hubIds: new Set(),
        meterIds: new Set(),
        capturedMeterIds: new Set(),
        approvedUnits: 0,
        pendingCount: 0,
        anomalyCount: 0,
        readings: [],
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
    .filter((r) => r.status !== 'superseded')
    .forEach((r) => {
      const partner = getEffectivePartner(r);
      const entry = ensurePartner(partner);
      if (r.hub_id) entry.hubIds.add(r.hub_id);
      if (r.meter_id) {
        entry.meterIds.add(r.meter_id);
        if (r.status !== 'rejected') entry.capturedMeterIds.add(r.meter_id);
      }
      if (r.status === 'pending_approval') entry.pendingCount += 1;
      if (hasAnomalies(r)) entry.anomalyCount += 1;
      if (r.status === 'approved' && r.units_consumed != null) {
        entry.approvedUnits += Number(r.units_consumed) || 0;
      }
      entry.readings.push(r);
    });

  return Array.from(partnerMap.values())
    .filter((p) => p.meterIds.size > 0 || p.readings.length > 0)
    .map((p) => ({
      partnerId: p.partnerId,
      partnerName: p.partnerName,
      partnerCode: p.partnerCode,
      partnerType: p.partnerType,
      whatsappTag: p.whatsappTag,
      hubCount: p.hubIds.size,
      meterCount: p.meterIds.size,
      capturedCount: p.capturedMeterIds.size,
      missingCount: Math.max(0, p.meterIds.size - p.capturedMeterIds.size),
      approvedUnits: round3(p.approvedUnits),
      pendingCount: p.pendingCount,
      anomalyCount: p.anomalyCount,
      readings: p.readings,
    }))
    .sort((a, b) => b.approvedUnits - a.approvedUnits || a.partnerName.localeCompare(b.partnerName));
};

/**
 * Group By Month: Buckets live readings by their logical billing month (respecting 1st-to-1st
 * vs Calendar cycle) so admins can inspect Partner or Hub consumption trends across months.
 */
export const groupReadingsByMonth = ({ readings = [], cycleMode = 'first_to_first' } = {}) => {
  const monthMap = new Map();

  readings
    .filter((r) => r.status !== 'superseded')
    .forEach((r) => {
      const monthKey = getReadingBillingMonth(r.reading_date, cycleMode);
      if (!monthMap.has(monthKey)) {
        monthMap.set(monthKey, {
          monthKey,
          monthLabel: formatBillingMonthLabel(monthKey),
          meterIds: new Set(),
          hubIds: new Set(),
          approvedUnits: 0,
          pendingCount: 0,
          anomalyCount: 0,
          readings: [],
        });
      }
      const entry = monthMap.get(monthKey);
      if (r.meter_id) entry.meterIds.add(r.meter_id);
      if (r.hub_id) entry.hubIds.add(r.hub_id);
      if (r.status === 'pending_approval') entry.pendingCount += 1;
      if (hasAnomalies(r)) entry.anomalyCount += 1;
      if (r.status === 'approved' && r.units_consumed != null) {
        entry.approvedUnits += Number(r.units_consumed) || 0;
      }
      entry.readings.push(r);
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
      readings: m.readings.sort(
        (a, b) =>
          String(b.reading_date || '').localeCompare(String(a.reading_date || '')) ||
          String(a.meter?.meter_code || '').localeCompare(String(b.meter?.meter_code || ''))
      ),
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

const READING_SELECT = `
  *,
  hub:hubs ( id, name, hub_code, city ),
  meter:billing_hub_meters ( id, meter_code, meter_label, meter_group, serial_number, unit, multiplier, status, extra_data ),
  tentative_partner:billing_tentative_partners!billing_meter_readings_tentative_partner_id_fkey ( id, partner_name, partner_code, whatsapp_tag, partner_type ),
  approved_partner:billing_tentative_partners!billing_meter_readings_approved_tentative_partner_id_fkey ( id, partner_name, partner_code, whatsapp_tag, partner_type )
`;

const ACTIVE_METER_SELECT = `
  *,
  hub:hubs ( id, name, hub_code, city ),
  default_partner:billing_tentative_partners ( id, partner_name, partner_code, whatsapp_tag, partner_type )
`;

export const billingMeterReadingsService = {
  async listAllActiveMeters() {
    if (isOfflineBypassEnv()) {
      return getOfflineMetersRaw()
        .filter((m) => m.status === 'active')
        .map((m) => hydrateOfflineMeter(m))
        .sort((a, b) => String(a.meter_code || '').localeCompare(String(b.meter_code || '')));
    }

    const { data, error } = await supabase
      .from('billing_hub_meters')
      .select(ACTIVE_METER_SELECT)
      .eq('status', 'active')
      .order('display_order', { ascending: true })
      .order('meter_code', { ascending: true });

    if (error) throw new Error(error.message || 'Failed to load active hub meters');
    return data || [];
  },

  async listReadings({
    fromDate = null,
    toDate = null,
    hubId = null,
    partnerId = null,
    status = null,
    includeSuperseded = false,
    limit = 500,
  } = {}) {
    if (isOfflineBypassEnv()) {
      return getOfflineReadingsRaw()
        .filter((r) => {
          if (fromDate && String(r.reading_date || '') < fromDate) return false;
          if (toDate && String(r.reading_date || '') > toDate) return false;
          if (hubId && r.hub_id !== hubId) return false;
          if (partnerId && r.tentative_partner_id !== partnerId && r.approved_tentative_partner_id !== partnerId) {
            return false;
          }
          if (status && status !== 'all') {
            if (r.status !== status) return false;
          } else if (!includeSuperseded && r.status === 'superseded') {
            return false;
          }
          return true;
        })
        .map((r) => hydrateOfflineReading(r))
        .sort((a, b) => String(b.reading_date || '').localeCompare(String(a.reading_date || '')))
        .slice(0, limit);
    }

    let query = supabase
      .from('billing_meter_readings')
      .select(READING_SELECT)
      .order('reading_date', { ascending: false })
      .order('submitted_at', { ascending: false })
      .limit(limit);

    if (fromDate) query = query.gte('reading_date', fromDate);
    if (toDate) query = query.lte('reading_date', toDate);
    if (hubId) query = query.eq('hub_id', hubId);
    if (partnerId) {
      query = query.or(
        `tentative_partner_id.eq.${partnerId},approved_tentative_partner_id.eq.${partnerId}`
      );
    }
    if (status && status !== 'all') {
      query = query.eq('status', status);
    } else if (!includeSuperseded) {
      query = query.neq('status', 'superseded');
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message || 'Failed to load meter readings');
    return data || [];
  },

  async listMeterHistory(meterId, limit = 100) {
    if (!meterId) return [];
    if (isOfflineBypassEnv()) {
      return getOfflineReadingsRaw()
        .filter((r) => r.meter_id === meterId)
        .map((r) => hydrateOfflineReading(r))
        .sort((a, b) => String(b.reading_date || '').localeCompare(String(a.reading_date || '')))
        .slice(0, limit);
    }

    const { data, error } = await supabase
      .from('billing_meter_readings')
      .select(READING_SELECT)
      .eq('meter_id', meterId)
      .order('reading_date', { ascending: false })
      .order('submitted_at', { ascending: false })
      .limit(limit);

    if (error) throw new Error(error.message || 'Failed to load meter reading history');
    return data || [];
  },

  async listReadingEvents(readingIds = []) {
    if (!Array.isArray(readingIds) || readingIds.length === 0) return [];
    if (isOfflineBypassEnv()) {
      const idSet = new Set(readingIds);
      return getOfflineEventsRaw()
        .filter((ev) => idSet.has(ev.reading_id))
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    }

    const { data, error } = await supabase
      .from('billing_meter_reading_events')
      .select('*')
      .in('reading_id', readingIds)
      .order('created_at', { ascending: false });

    if (error) throw new Error(error.message || 'Failed to load reading audit trail');
    return data || [];
  },

  /**
   * Lazy photo URL resolver supporting Hot-Cold media storage:
   * - tier === 'cold' -> direct cold pointer
   * - tier === 'hot'  -> 1-hour signed URL from private billing-meter-photos bucket
   */
  async resolvePhotoUrl(link) {
    if (!link?.url) return null;
    if (link.tier === 'cold' || /^(https?:\/\/|data:image\/|blob:)/i.test(link.url)) {
      return link.url;
    }
    if (isOfflineBypassEnv()) {
      return null;
    }
    const { data, error } = await supabase.storage
      .from('billing-meter-photos')
      .createSignedUrl(link.url, 3600);
    if (error) throw new Error(error.message || 'Unable to load meter photo');
    return data?.signedUrl || null;
  },

  /**
   * Returns a Set of `${meter_id}|${reading_date}` keys for existing approved readings,
   * used to flag duplicates before a bulk historical import.
   */
  async listExistingApprovedKeys(meterIds = []) {
    if (isOfflineBypassEnv()) {
      const idSet = meterIds.length > 0 ? new Set(meterIds) : null;
      return new Set(
        getOfflineReadingsRaw()
          .filter((r) => r.status === 'approved' && r.meter_id && (!idSet || idSet.has(r.meter_id)))
          .map((r) => `${r.meter_id}|${r.reading_date}`)
      );
    }

    let query = supabase
      .from('billing_meter_readings')
      .select('meter_id, reading_date')
      .eq('status', 'approved')
      .limit(2000);

    if (meterIds.length > 0) {
      query = query.in('meter_id', meterIds);
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message || 'Failed to check existing approved readings');
    return new Set((data || []).map((r) => `${r.meter_id}|${r.reading_date}`));
  },

  /**
   * Master-admin bulk historical readings import for one or multiple meters.
   * Chains previous_reading & units_consumed chronologically per meter (including
   * existing prior readings in DB), tags every row with a shared import_batch_id
   * for 1-click Undo, and writes audit events.
   */
  async bulkImportHistoricalReadings({
    validRows = [],
    entryType = 'admin_backfill',
    status = 'approved',
    batchLabel = '',
    submittedBy = null,
  } = {}) {
    if (!Array.isArray(validRows) || validRows.length === 0) {
      throw new Error('No valid rows to import');
    }
    if (!['admin_backfill', 'baseline'].includes(entryType)) {
      throw new Error('Bulk historical import only supports admin_backfill or baseline entry types');
    }
    if (!['approved', 'pending_approval'].includes(status)) {
      throw new Error('Bulk historical import status must be approved or pending_approval');
    }

    const nowIso = new Date().toISOString();
    const batchId = makeOfflineId('batch');
    const cleanLabel =
      String(batchLabel || '').trim() || `Bulk historical import (${validRows.length} rows)`;
    const meterIds = Array.from(new Set(validRows.map((r) => r.data.meter_id).filter(Boolean)));

    // Sort incoming rows chronologically per meter; recalculateMeterChain computes
    // previous_reading, units_consumed, and delta anomaly_flags in one single pass
    const sortedRows = [...validRows].sort((a, b) => {
      const meterCmp = String(a.data.meter_id).localeCompare(String(b.data.meter_id));
      if (meterCmp !== 0) return meterCmp;
      return String(a.data.reading_date).localeCompare(String(b.data.reading_date));
    });

    const isApproved = status === 'approved';
    const payloads = sortedRows.map((row) => {
      const {
        meter_id,
        hub_id,
        reading_date,
        reading_value,
        tentative_partner_id,
        notes = '',
      } = row.data;

      return {
        hub_id,
        meter_id,
        tentative_partner_id,
        reading_date,
        entry_type: entryType,
        submitted_reading: reading_value,
        previous_reading: null,
        units_consumed: null,
        is_meter_reset: false,
        anomaly_flags: [],
        links: [],
        notes: notes || null,
        extra_data: {
          import_batch_id: batchId,
          import_batch_label: cleanLabel,
          imported_at: nowIso,
          source: 'master_admin_bulk_import',
        },
        status,
        submitted_by: submittedBy,
        submitted_at: nowIso,
        approved_reading: isApproved ? reading_value : null,
        approved_tentative_partner_id: isApproved ? tentative_partner_id : null,
        approved_by: isApproved ? submittedBy : null,
        approved_at: isApproved ? nowIso : null,
      };
    });

    if (isOfflineBypassEnv()) {
      const existingReadings = getOfflineReadingsRaw();
      const createdRows = payloads.map((p) => ({
        ...p,
        id: makeOfflineId('reading'),
        created_at: nowIso,
        updated_at: nowIso,
      }));
      setOfflineReadingsRaw([...createdRows, ...existingReadings]);

      const existingEvents = getOfflineEventsRaw();
      const createdEvents = createdRows.map((r) => ({
        id: makeOfflineId('event'),
        reading_id: r.id,
        action: 'admin_bulk_backfill',
        from_status: null,
        to_status: r.status,
        actor_id: submittedBy,
        reason: cleanLabel,
        extra_data: { import_batch_id: batchId },
        created_at: nowIso,
      }));
      setOfflineEventsRaw([...createdEvents, ...existingEvents]);
      const { patches } = await this.recalculateMeterChain(meterIds);
      const hydratedRows = createdRows.map((r) =>
        patches.has(r.id) ? { ...r, ...patches.get(r.id) } : r
      );

      return buildImportResult({
        batchId,
        batchLabel: cleanLabel,
        meterCount: meterIds.length,
        rows: hydratedRows,
      });
    }

    if (!submittedBy) {
      throw new Error('Authenticated user ID is required to import readings');
    }

    const { data: inserted, error } = await supabase
      .from('billing_meter_readings')
      .insert(payloads)
      .select('id, meter_id, reading_date, status, extra_data');

    if (error) {
      throw new Error(error.message || 'Bulk historical readings import failed');
    }

    const insertedRows = inserted || [];
    if (insertedRows.length > 0) {
      const eventRows = insertedRows.map((r) => ({
        reading_id: r.id,
        action: 'admin_bulk_backfill',
        from_status: null,
        to_status: r.status,
        actor_id: submittedBy,
        reason: cleanLabel,
        extra_data: { import_batch_id: batchId },
      }));
      const { error: evErr } = await supabase
        .from('billing_meter_reading_events')
        .insert(eventRows);
      if (evErr) {
        // Non-fatal: readings are already persisted; log for diagnostics
        console.warn('Failed to write bulk import audit events:', evErr.message);
      }
    }

    const { patches } = await this.recalculateMeterChain(meterIds);
    const hydratedInserted = insertedRows.map((r) =>
      patches.has(r.id) ? { ...r, ...patches.get(r.id) } : r
    );

    return buildImportResult({
      batchId,
      batchLabel: cleanLabel,
      meterCount: meterIds.length,
      rows: hydratedInserted,
    });
  },

  /**
   * Recalculates previous_reading, units_consumed, and delta anomaly_flags in strict
   * chronological order for all live readings of the given meters. Ensures out-of-order
   * historical backfills (e.g. importing Dec before Nov) and batch undos stay accurate.
   */
  async recalculateMeterChain(meterIds = []) {
    const uniqueIds = Array.from(new Set((meterIds || []).filter(Boolean)));
    if (uniqueIds.length === 0) return { updatedCount: 0, patches: new Map() };

    const nowIso = new Date().toISOString();
    const idSet = new Set(uniqueIds);

    let multiplierByMeter = new Map();
    let liveRows = [];

    if (isOfflineBypassEnv()) {
      getOfflineMetersRaw().forEach((m) => {
        if (idSet.has(m.id)) multiplierByMeter.set(m.id, Number(m.multiplier ?? 1) || 1);
      });
      liveRows = getOfflineReadingsRaw().filter(
        (r) => idSet.has(r.meter_id) && r.status !== 'superseded' && r.status !== 'rejected'
      );
    } else {
      const [metersRes, readingsRes] = await Promise.all([
        supabase.from('billing_hub_meters').select('id, multiplier').in('id', uniqueIds),
        supabase
          .from('billing_meter_readings')
          .select(
            'id, meter_id, reading_date, submitted_at, created_at, entry_type, submitted_reading, approved_reading, previous_reading, units_consumed, is_meter_reset, anomaly_flags, status'
          )
          .in('meter_id', uniqueIds)
          .not('status', 'in', '(superseded,rejected)')
          .order('reading_date', { ascending: true })
          .order('submitted_at', { ascending: true })
          .limit(3000),
      ]);
      if (metersRes.error) {
        throw new Error(metersRes.error.message || 'Failed to load meters for recalculation');
      }
      if (readingsRes.error) {
        throw new Error(readingsRes.error.message || 'Failed to load readings for recalculation');
      }
      (metersRes.data || []).forEach((m) => {
        multiplierByMeter.set(m.id, Number(m.multiplier ?? 1) || 1);
      });
      liveRows = readingsRes.data || [];
    }

    const byMeter = new Map();
    liveRows.forEach((r) => {
      if (!byMeter.has(r.meter_id)) byMeter.set(r.meter_id, []);
      byMeter.get(r.meter_id).push(r);
    });

    const patches = new Map();
    byMeter.forEach((rows, meterId) => {
      const multiplier = multiplierByMeter.get(meterId) || 1;
      const sorted = [...rows].sort((a, b) => {
        const dCmp = String(a.reading_date || '').localeCompare(String(b.reading_date || ''));
        if (dCmp !== 0) return dCmp;
        const sCmp = String(a.submitted_at || '').localeCompare(String(b.submitted_at || ''));
        if (sCmp !== 0) return sCmp;
        return String(a.created_at || '').localeCompare(String(b.created_at || ''));
      });

      let prevVal = null;
      sorted.forEach((r) => {
        const effectiveVal = getEffectiveReadingValue(r);
        if (effectiveVal === null) return;

        const isBaseline = r.entry_type === 'baseline';
        const nextPrev = !isBaseline && prevVal !== null ? prevVal : null;
        const nextUnits =
          nextPrev !== null ? round3((effectiveVal - nextPrev) * multiplier) : null;
        const nextFlags = computeDeltaFlags(
          r.anomaly_flags,
          effectiveVal,
          nextPrev,
          Boolean(r.is_meter_reset)
        );

        const changed =
          !sameNullableNumber(r.previous_reading, nextPrev) ||
          !sameNullableNumber(r.units_consumed, nextUnits) ||
          !sameStringArray(r.anomaly_flags || [], nextFlags);

        if (changed) {
          patches.set(r.id, {
            previous_reading: nextPrev,
            units_consumed: nextUnits,
            anomaly_flags: nextFlags,
            updated_at: nowIso,
          });
        }
        prevVal = effectiveVal;
      });
    });

    if (patches.size === 0) return { updatedCount: 0, patches };

    if (isOfflineBypassEnv()) {
      const updatedAll = getOfflineReadingsRaw().map((r) =>
        patches.has(r.id) ? { ...r, ...patches.get(r.id) } : r
      );
      setOfflineReadingsRaw(updatedAll);
      return { updatedCount: patches.size, patches };
    }

    const results = await Promise.all(
      Array.from(patches.entries()).map(([id, patch]) =>
        supabase.from('billing_meter_readings').update(patch).eq('id', id)
      )
    );
    const failed = results.find((res) => res.error);
    if (failed?.error) {
      throw new Error(failed.error.message || 'Failed to recalculate subsequent meter readings');
    }
    return { updatedCount: patches.size, patches };
  },

  /**
   * Lists recent bulk historical import batches so Master Admin can inspect or undo them.
   */
  async listRecentImportBatches(limit = 20) {
    if (isOfflineBypassEnv()) {
      const tagged = getOfflineReadingsRaw().filter((r) => r?.extra_data?.import_batch_id);
      return summarizeImportBatches(tagged).slice(0, limit);
    }

    const { data, error } = await supabase
      .from('billing_meter_readings')
      .select('id, meter_id, reading_date, extra_data, created_at, submitted_at')
      .not('extra_data->>import_batch_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1000);

    if (error) throw new Error(error.message || 'Failed to load recent import batches');
    return summarizeImportBatches(data || []).slice(0, limit);
  },

  /**
   * Undoes an entire bulk historical import batch by deleting all readings tagged
   * with that import_batch_id (cascades cleanly to billing_meter_reading_events).
   * Restricted to Master Admin at both UI and RLS levels.
   */
  async undoImportBatch(batchId) {
    if (!batchId) throw new Error('Import batch ID is required to undo');

    if (isOfflineBypassEnv()) {
      const existing = getOfflineReadingsRaw();
      const removedIds = new Set();
      const affectedMeterIds = new Set();
      const remaining = existing.filter((r) => {
        if (r?.extra_data?.import_batch_id === batchId) {
          removedIds.add(r.id);
          if (r.meter_id) affectedMeterIds.add(r.meter_id);
          return false;
        }
        return true;
      });
      setOfflineReadingsRaw(remaining);
      if (removedIds.size > 0) {
        const remainingEvents = getOfflineEventsRaw().filter((ev) => !removedIds.has(ev.reading_id));
        setOfflineEventsRaw(remainingEvents);
        await this.recalculateMeterChain(Array.from(affectedMeterIds));
      }
      return { batchId, deletedCount: removedIds.size };
    }

    const { data, error } = await supabase
      .from('billing_meter_readings')
      .delete()
      .eq('extra_data->>import_batch_id', batchId)
      .select('id, meter_id');

    if (error) throw new Error(error.message || 'Failed to undo import batch');
    const deletedRows = data || [];
    const affectedMeterIds = Array.from(new Set(deletedRows.map((r) => r.meter_id).filter(Boolean)));
    if (affectedMeterIds.length > 0) {
      await this.recalculateMeterChain(affectedMeterIds);
    }
    return { batchId, deletedCount: deletedRows.length };
  },
};
