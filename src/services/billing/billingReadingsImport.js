import { round3, splitDelimitedLine } from './billingUtils';

export const BULK_READINGS_IMPORT_SAMPLE = [
  'meter_code,reading_date,reading_value,partner_code,notes',
  '24086908,2026-10-31,13400,INF,Oct closing reading',
  '24086908,2026-11-30,13825,INF,Nov closing reading',
  'MTR_ECT_02,2026-11-30,9420,,Backfill from Excel',
].join('\n');

export const buildImportResult = ({ batchId, batchLabel, meterCount, rows }) => {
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

export const summarizeImportBatches = (rows = []) => {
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
