// @prod-critical
import { supabase } from '../core/supabaseClient';
import { isOfflineBypassEnv } from '../core/offlineSnapshotService';
import { splitDelimitedLine } from './billingUtils';
import {
  getOfflineHubs,
  getOfflineMetersRaw,
  setOfflineMetersRaw,
  getOfflineHistoryRaw,
  setOfflineHistoryRaw,
  getOfflineReadingsRaw,
  hydrateOfflineMeter,
  hydrateOfflineHistory,
  makeOfflineId,
} from './billingOfflineStore';

export const METER_UNITS = [
  { value: 'kWh', label: 'kWh' },
  { value: 'kVAh', label: 'kVAh' },
  { value: 'MWh', label: 'MWh' },
];

export const BULK_IMPORT_SAMPLE = [
  'meter_code,serial_number,meter_label,meter_group,default_partner_code,unit,multiplier,mapped_machines',
  'MTR01,SN-1001,Bay 01 Fast Charger,Zone A,,kWh,1,CHG-01 | CHG-02',
  'MTR02,SN-1002,Bay 02 Fast Charger,Zone A,,kWh,1,CHG-03',
  'MTR03,SN-1003,Main LT Incomer,Main LT,,kWh,1,',
].join('\n');

export const BULK_IMPORT_MULTI_HUB_SAMPLE = [
  'hub_code,meter_code,serial_number,meter_label,meter_group,default_partner_code,unit,multiplier,mapped_machines',
  'ECT,MTR01,SN-1001,Bay 01 Fast Charger,Zone A,INF,kWh,1,CHG-01 | CHG-02',
  'HDI,MTR02,SN-1002,Bay 02 Fast Charger,Zone A,BLUSMART,kWh,1,CHG-03',
  'HPF,MTR03,SN-1003,Main LT Incomer,Main LT,,kWh,1,',
].join('\n');

const AGGREGATE_HUB_CODES = new Set(['ALL', 'MULTI']);

export const normalizeMeterCode = (raw = '') =>
  String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');

const normalizeOptionalText = (raw) => {
  const cleaned = String(raw ?? '').trim();
  return cleaned.length > 0 ? cleaned : null;
};

/**
 * Normalizes a list or delimited string (comma, pipe, semicolon, newline) of machine IDs/names
 * into a deduplicated (case-insensitive) array of trimmed non-empty strings.
 */
export const normalizeMappedMachines = (input) => {
  const parts = Array.isArray(input)
    ? input
    : String(input ?? '').split(/[,|;\r\n]+/);
  const seen = new Set();
  const out = [];
  parts.forEach((item) => {
    const clean = String(item ?? '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  });
  return out;
};

export const getMappedMachines = (meter) =>
  normalizeMappedMachines(meter?.extra_data?.mapped_machines || []);

/**
 * Returns the parent/master meter UUID stored in extra_data.parent_meter_id, or null.
 * Sub-meters point to their master meter so unit rollups count only the master meter
 * and never double-count sub-meters.
 */
export const getParentMeterId = (meter) => {
  const cleaned = String(meter?.extra_data?.parent_meter_id ?? '').trim();
  return cleaned.length > 0 ? cleaned : null;
};

export const isSubMeter = (meter) => Boolean(getParentMeterId(meter));

/**
 * Builds dropdown options for selecting an optional Master / Parent Meter within the same hub.
 * Excludes the meter itself and excludes other sub-meters (prevents chains/cycles).
 */
export const buildParentMeterOptions = (
  meters = [],
  { hubId = null, excludeMeterId = null } = {}
) => {
  const base = [{ value: '', label: 'None (Counted in totals)' }];
  if (!hubId || hubId === '__spare__') return base;
  const candidates = meters
    .filter(
      (m) =>
        m.status === 'active' &&
        m.hub_id === hubId &&
        m.id !== excludeMeterId &&
        !isSubMeter(m)
    )
    .sort((a, b) =>
      String(a.meter_code || '').localeCompare(String(b.meter_code || ''), undefined, {
        numeric: true,
        sensitivity: 'base',
      })
    );
  return [
    ...base,
    ...candidates.map((m) => ({
      value: m.id,
      label: m.meter_label ? `${m.meter_code} — ${m.meter_label}` : m.meter_code,
    })),
  ];
};

const stripParentMeterFromExtraData = (extraData) => {
  const next =
    extraData && typeof extraData === 'object' && !Array.isArray(extraData)
      ? { ...extraData }
      : {};
  delete next.parent_meter_id;
  return next;
};

const parseOptionalHandoffReading = (handoffReading) => {
  if (handoffReading === null || handoffReading === undefined || handoffReading === '') {
    return null;
  }
  const parsed = Number(handoffReading);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error('Handoff reading must be a non-negative number.');
  }
  return parsed;
};

const logAssignmentHistory = async ({
  meter,
  toHubId,
  toPartnerId,
  handoffReading = null,
  reason,
  action,
  toStatus,
  movedBy = null,
}) => {
  const row = {
    meter_id: meter.id,
    from_hub_id: meter.hub_id || null,
    to_hub_id: toHubId,
    from_tentative_partner_id: meter.default_tentative_partner_id || null,
    to_tentative_partner_id: toPartnerId,
    handoff_reading: handoffReading,
    reason,
    extra_data: { action, from_status: meter.status, to_status: toStatus },
    moved_by: movedBy,
  };

  if (isOfflineBypassEnv()) {
    const existing = getOfflineHistoryRaw();
    setOfflineHistoryRaw([
      { ...row, id: makeOfflineId('hist'), moved_at: new Date().toISOString() },
      ...existing,
    ]);
    return;
  }

  const { error } = await supabase
    .from('billing_meter_assignment_history')
    .insert(row);
  if (error) {
    console.warn(`[billingMeterService] ${action} succeeded but history insert failed:`, error.message);
  }
};

const formatMeterDbError = (error, fallback) => {
  const msg = String(error?.message || '');
  if (msg.includes('uq_billing_hub_meters_active_code')) {
    return 'An active meter with this Meter Code already exists at this hub.';
  }
  if (msg.includes('uq_billing_hub_meters_serial')) {
    return 'A meter with this Serial Number already exists in the system.';
  }
  if (msg.includes('spoilt_retired')) {
    return 'A permanently retired (spoilt) meter cannot be reactivated or moved.';
  }
  return msg || fallback;
};

/**
 * Parses Excel/Google Sheets paste (TSV) or CSV text into validated meter rows.
 * Supports both:
 *   - Multi-hub (8 cols): hub_code, meter_code, serial_number, meter_label, meter_group, default_partner_code, unit, multiplier
 *   - Single-hub (7 cols): meter_code, serial_number, meter_label, meter_group, default_partner_code, unit, multiplier
 */
export const parseBulkMetersText = (
  rawText = '',
  {
    existingActiveCodes = [],
    existingActiveHubCodeKeys = [],
    existingSerials = [],
    hubByCodeMap = new Map(),
    defaultHub = null,
    partnerByCodeMap = new Map(),
    defaultPartner = null,
  } = {}
) => {
  const rawLines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (rawLines.length === 0) {
    return { rows: [], validRows: [], errorCount: 0, hasHubColumn: !defaultHub };
  }

  const existingCodeSet = new Set(existingActiveCodes.map((c) => normalizeMeterCode(c)));
  const existingHubCodeKeySet = new Set(existingActiveHubCodeKeys);
  const existingSerialSet = new Set(
    existingSerials.filter(Boolean).map((s) => String(s).trim().toLowerCase())
  );
  const seenBatchKeys = new Set();
  const seenBatchSerials = new Set();

  const firstDelimiter = rawLines[0].includes('\t') ? '\t' : ',';
  const firstCells = splitDelimitedLine(rawLines[0], firstDelimiter);
  const firstHeader = (firstCells[0] || '').toLowerCase().replace(/\s+/g, '_');
  const headerHasHub = firstHeader === 'hub_code' || firstHeader === 'hub';
  const hasHeader = headerHasHub || firstHeader === 'meter_code' || firstHeader === 'code';
  const hasHubColumn = headerHasHub || !defaultHub;
  const dataLines = hasHeader ? rawLines.slice(1) : rawLines;

  const rows = dataLines.map((line, idx) => {
    const delimiter = line.includes('\t') ? '\t' : ',';
    const cells = splitDelimitedLine(line, delimiter);
    const offset = hasHubColumn ? 1 : 0;
    const rawHubCode = hasHubColumn ? (cells[0] || '') : '';
    const [
      rawCode = '',
      rawSerial = '',
      rawLabel = '',
      rawGroup = '',
      rawPartnerCode = '',
      rawUnit = '',
      rawMultiplier = '',
      rawMappedMachines = '',
    ] = cells.slice(offset);

    const errors = [];
    const hubCodeClean = normalizeMeterCode(rawHubCode);
    const meter_code = normalizeMeterCode(rawCode);
    const serial_number = normalizeOptionalText(rawSerial);
    const meter_label = String(rawLabel || '').trim();
    const meter_group = normalizeOptionalText(rawGroup);
    const partnerCodeClean = normalizeMeterCode(rawPartnerCode);
    const unit = String(rawUnit || '').trim() || 'kWh';
    const multiplierNum = rawMultiplier === '' ? 1 : Number(rawMultiplier);

    let resolvedHub = defaultHub || null;
    if (hasHubColumn) {
      if (hubCodeClean) {
        const matchedHub = hubByCodeMap.get(hubCodeClean);
        if (!matchedHub) {
          errors.push(`Unknown hub code "${hubCodeClean}"`);
          resolvedHub = null;
        } else {
          resolvedHub = matchedHub;
        }
      } else if (!resolvedHub) {
        errors.push('Hub Code is required');
      }
    }

    if (!meter_code) errors.push('Meter Code is required');
    if (!meter_label) errors.push('Meter Label is required');
    if (!Number.isFinite(multiplierNum) || multiplierNum <= 0) {
      errors.push('Multiplier must be > 0');
    }

    if (meter_code) {
      const scopeKey = `${resolvedHub?.id || '__single__'}::${meter_code}`;
      if (existingHubCodeKeySet.has(scopeKey) || (!hasHubColumn && existingCodeSet.has(meter_code))) {
        errors.push(`Code "${meter_code}" already active at this hub`);
      } else if (seenBatchKeys.has(scopeKey)) {
        errors.push(`Duplicate code "${meter_code}" in paste`);
      } else {
        seenBatchKeys.add(scopeKey);
      }
    }

    if (serial_number) {
      const lowerSerial = serial_number.toLowerCase();
      if (existingSerialSet.has(lowerSerial)) {
        errors.push(`Serial "${serial_number}" already exists`);
      } else if (seenBatchSerials.has(lowerSerial)) {
        errors.push(`Duplicate serial "${serial_number}" in paste`);
      } else {
        seenBatchSerials.add(lowerSerial);
      }
    }

    let default_tentative_partner_id = defaultPartner?.id || null;
    let partnerDisplay = defaultPartner?.partner_code || defaultPartner?.partner_name || '';
    if (partnerCodeClean) {
      const matched = partnerByCodeMap.get(partnerCodeClean);
      if (!matched) {
        errors.push(`Unknown partner code "${partnerCodeClean}"`);
      } else {
        default_tentative_partner_id = matched.id;
        partnerDisplay = matched.partner_code || matched.partner_name;
      }
    }

    const mapped_machines = normalizeMappedMachines(rawMappedMachines);

    const rowData = {
      ...(resolvedHub?.id ? { hub_id: resolvedHub.id } : {}),
      meter_code,
      serial_number,
      meter_label,
      meter_group,
      default_tentative_partner_id,
      unit,
      multiplier: Number.isFinite(multiplierNum) && multiplierNum > 0 ? multiplierNum : 1,
      mapped_machines,
    };

    return {
      lineNumber: idx + (hasHeader ? 2 : 1),
      valid: errors.length === 0,
      errors,
      hubDisplay: resolvedHub?.hub_code || resolvedHub?.name || '',
      partnerDisplay,
      data: rowData,
    };
  });

  const validRows = rows.filter((r) => r.valid);
  return {
    rows,
    validRows,
    errorCount: rows.length - validRows.length,
    hasHubColumn,
  };
};

const METER_SELECT = `
  *,
  hub:hubs ( id, name, hub_code, city ),
  default_partner:billing_tentative_partners ( id, partner_name, partner_code, whatsapp_tag, partner_type, extra_data )
`;

const filterPhysicalHubs = (rows = []) =>
  rows.filter((h) => {
    const code = String(h.hub_code || '').trim().toUpperCase();
    const name = String(h.name || '').trim().toUpperCase();
    return !AGGREGATE_HUB_CODES.has(code) && !AGGREGATE_HUB_CODES.has(name);
  });

const updateOfflineMeterRecord = (meterId, patch) => {
  const rows = getOfflineMetersRaw();
  let updated = null;
  const next = rows.map((m) => {
    if (m.id !== meterId) return m;
    if (m.status === 'spoilt_retired') {
      throw new Error('A permanently retired (spoilt) meter cannot be reactivated or moved.');
    }
    updated = { ...m, ...patch, updated_at: new Date().toISOString() };
    return updated;
  });
  if (!updated) throw new Error('Meter not found.');
  setOfflineMetersRaw(next);
  return hydrateOfflineMeter(updated);
};

// Shared lifecycle patch + assignment-history writer used by move, spare, and retire flows
const applyMeterLifecyclePatch = async ({
  meter,
  patch,
  errorFallback,
  toHubId,
  toPartnerId,
  handoffReading = null,
  reason,
  action,
  toStatus,
  movedBy = null,
}) => {
  let data;
  if (isOfflineBypassEnv()) {
    data = updateOfflineMeterRecord(meter.id, patch);
  } else {
    const res = await supabase
      .from('billing_hub_meters')
      .update(patch)
      .eq('id', meter.id)
      .select(METER_SELECT)
      .single();
    if (res.error) throw new Error(formatMeterDbError(res.error, errorFallback));
    data = res.data;
  }

  await logAssignmentHistory({
    meter,
    toHubId,
    toPartnerId,
    handoffReading,
    reason,
    action,
    toStatus,
    movedBy,
  });

  return data;
};

export const billingMeterService = {
  async listPhysicalHubs() {
    if (isOfflineBypassEnv()) {
      return filterPhysicalHubs(getOfflineHubs()).sort((a, b) =>
        String(a.name || '').localeCompare(String(b.name || ''))
      );
    }

    const { data, error } = await supabase
      .from('hubs')
      .select('id, name, hub_code, city, status')
      .order('name', { ascending: true });

    if (error) throw new Error(error.message || 'Failed to load hubs');

    return filterPhysicalHubs(data || []);
  },

  async listMeters({ hubId = null, status = 'active' } = {}) {
    if (isOfflineBypassEnv()) {
      return getOfflineMetersRaw()
        .filter((m) => {
          if (status && m.status !== status) return false;
          if (status === 'active' && hubId && m.hub_id !== hubId) return false;
          return true;
        })
        .map((m) => hydrateOfflineMeter(m))
        .sort((a, b) => String(a.meter_code || '').localeCompare(String(b.meter_code || '')));
    }

    let query = supabase
      .from('billing_hub_meters')
      .select(METER_SELECT)
      .order('display_order', { ascending: true })
      .order('meter_code', { ascending: true });

    if (status) {
      query = query.eq('status', status);
    }
    if (status === 'active' && hubId) {
      query = query.eq('hub_id', hubId);
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message || 'Failed to load hub meters');
    return data || [];
  },

  async getPendingReadingsCount(meterId) {
    if (!meterId) return 0;
    if (isOfflineBypassEnv()) {
      return getOfflineReadingsRaw().filter(
        (r) => r.meter_id === meterId && r.status === 'pending_approval'
      ).length;
    }

    const { count, error } = await supabase
      .from('billing_meter_readings')
      .select('id', { count: 'exact', head: true })
      .eq('meter_id', meterId)
      .eq('status', 'pending_approval');

    if (error) throw new Error(error.message || 'Failed to check pending readings');
    return count || 0;
  },

  async listAssignmentHistory(meterId) {
    if (!meterId) return [];
    if (isOfflineBypassEnv()) {
      return getOfflineHistoryRaw()
        .filter((ev) => ev.meter_id === meterId)
        .map((ev) => hydrateOfflineHistory(ev))
        .sort((a, b) => String(b.moved_at || '').localeCompare(String(a.moved_at || '')));
    }

    const { data, error } = await supabase
      .from('billing_meter_assignment_history')
      .select(`
        *,
        from_hub:hubs!billing_meter_assignment_history_from_hub_id_fkey ( id, name, hub_code ),
        to_hub:hubs!billing_meter_assignment_history_to_hub_id_fkey ( id, name, hub_code ),
        from_partner:billing_tentative_partners!billing_meter_assignment_history_from_tentative_partner_id_fkey ( id, partner_name, partner_code ),
        to_partner:billing_tentative_partners!billing_meter_assignment_history_to_tentative_partner_id_fkey ( id, partner_name, partner_code )
      `)
      .eq('meter_id', meterId)
      .order('moved_at', { ascending: false });

    if (error) throw new Error(error.message || 'Failed to load meter history');
    return data || [];
  },

  async createMeter({
    hub_id,
    meter_code,
    serial_number = null,
    meter_label,
    meter_group = null,
    default_tentative_partner_id = null,
    unit = 'kWh',
    multiplier = 1,
    display_order = 0,
    status = 'active',
    mapped_machines = [],
    parent_meter_id = null,
    extra_data = {},
    created_by = null,
  }) {
    const cleanCode = normalizeMeterCode(meter_code);
    const cleanLabel = String(meter_label || '').trim();
    const mult = Number(multiplier);
    const cleanMachines = normalizeMappedMachines(mapped_machines);
    const cleanParentId = status === 'spare' ? null : normalizeOptionalText(parent_meter_id);

    if (status === 'active' && !hub_id) throw new Error('Select a hub for an active meter.');
    if (!cleanCode) throw new Error('Meter code is required.');
    if (!cleanLabel) throw new Error('Meter label is required.');
    if (!Number.isFinite(mult) || mult <= 0) throw new Error('Multiplier must be greater than 0.');

    const mergedExtra = {
      ...(extra_data && typeof extra_data === 'object' && !Array.isArray(extra_data) ? extra_data : {}),
      mapped_machines: cleanMachines,
    };
    if (cleanParentId) {
      mergedExtra.parent_meter_id = cleanParentId;
    } else {
      delete mergedExtra.parent_meter_id;
    }

    const record = {
      hub_id: status === 'spare' ? null : hub_id,
      meter_code: cleanCode,
      serial_number: normalizeOptionalText(serial_number),
      meter_label: cleanLabel,
      meter_group: normalizeOptionalText(meter_group),
      default_tentative_partner_id: default_tentative_partner_id || null,
      unit: String(unit || 'kWh').trim() || 'kWh',
      multiplier: mult,
      display_order: Number.isFinite(Number(display_order)) ? Number(display_order) : 0,
      status,
      extra_data: mergedExtra,
      created_by,
    };

    if (isOfflineBypassEnv()) {
      const existing = getOfflineMetersRaw();
      if (
        status === 'active' &&
        existing.some((m) => m.status === 'active' && m.hub_id === record.hub_id && m.meter_code === cleanCode)
      ) {
        throw new Error('An active meter with this Meter Code already exists at this hub.');
      }
      if (
        record.serial_number &&
        existing.some(
          (m) => m.serial_number && m.serial_number.toLowerCase() === record.serial_number.toLowerCase()
        )
      ) {
        throw new Error('A meter with this Serial Number already exists in the system.');
      }
      const nowIso = new Date().toISOString();
      const created = { ...record, id: makeOfflineId('meter'), created_at: nowIso, updated_at: nowIso };
      setOfflineMetersRaw([...existing, created]);
      return hydrateOfflineMeter(created);
    }

    const { data, error } = await supabase
      .from('billing_hub_meters')
      .insert(record)
      .select(METER_SELECT)
      .single();

    if (error) throw new Error(formatMeterDbError(error, 'Failed to create meter'));
    return data;
  },

  async bulkImportMeters({ hubId = null, validRows = [], startDisplayOrder = 0, createdBy = null }) {
    if (!validRows.length) throw new Error('No valid meter rows to import.');

    const payload = validRows.map((row, idx) => {
      const resolvedHubId = row.data.hub_id || hubId;
      if (!resolvedHubId) {
        throw new Error(`Row ${row.lineNumber || idx + 1} is missing a target Hub.`);
      }
      return {
        hub_id: resolvedHubId,
        meter_code: row.data.meter_code,
        serial_number: row.data.serial_number,
        meter_label: row.data.meter_label,
        meter_group: row.data.meter_group,
        default_tentative_partner_id: row.data.default_tentative_partner_id,
        unit: row.data.unit,
        multiplier: row.data.multiplier,
        display_order: startDisplayOrder + idx,
        status: 'active',
        extra_data: {
          mapped_machines: normalizeMappedMachines(row.data.mapped_machines),
        },
        created_by: createdBy,
      };
    });

    if (isOfflineBypassEnv()) {
      const nowIso = new Date().toISOString();
      const created = payload.map((item) => ({
        ...item,
        id: makeOfflineId('meter'),
        created_at: nowIso,
        updated_at: nowIso,
      }));
      setOfflineMetersRaw([...getOfflineMetersRaw(), ...created]);
      return created.map((m) => hydrateOfflineMeter(m));
    }

    const { data, error } = await supabase
      .from('billing_hub_meters')
      .insert(payload)
      .select(METER_SELECT);

    if (error) throw new Error(formatMeterDbError(error, 'Bulk meter import failed'));
    return data || [];
  },

  async updateMeter(meterId, updates) {
    if (!meterId) throw new Error('Meter ID is required.');
    const cleanPatch = { ...updates, updated_at: new Date().toISOString() };
    // Serial number is immutable after meter creation
    delete cleanPatch.serial_number;
    if ('meter_code' in cleanPatch) {
      cleanPatch.meter_code = normalizeMeterCode(cleanPatch.meter_code);
      if (!cleanPatch.meter_code) throw new Error('Meter code is required.');
    }
    if ('meter_label' in cleanPatch) {
      cleanPatch.meter_label = String(cleanPatch.meter_label || '').trim();
      if (!cleanPatch.meter_label) throw new Error('Meter label is required.');
    }
    if ('meter_group' in cleanPatch) {
      cleanPatch.meter_group = normalizeOptionalText(cleanPatch.meter_group);
    }
    if ('multiplier' in cleanPatch) {
      const mult = Number(cleanPatch.multiplier);
      if (!Number.isFinite(mult) || mult <= 0) throw new Error('Multiplier must be greater than 0.');
      cleanPatch.multiplier = mult;
    }
    if ('mapped_machines' in cleanPatch || 'parent_meter_id' in cleanPatch) {
      let existingExtra = {};
      if (
        cleanPatch.extra_data &&
        typeof cleanPatch.extra_data === 'object' &&
        !Array.isArray(cleanPatch.extra_data)
      ) {
        existingExtra = cleanPatch.extra_data;
      } else if (isOfflineBypassEnv()) {
        const currentMeter = getOfflineMetersRaw().find((m) => m.id === meterId);
        if (
          currentMeter?.extra_data &&
          typeof currentMeter.extra_data === 'object' &&
          !Array.isArray(currentMeter.extra_data)
        ) {
          existingExtra = currentMeter.extra_data;
        }
      } else {
        const { data: existingRow, error: fetchErr } = await supabase
          .from('billing_hub_meters')
          .select('extra_data')
          .eq('id', meterId)
          .maybeSingle();
        if (fetchErr) {
          throw new Error(formatMeterDbError(fetchErr, 'Failed to load existing meter metadata'));
        }
        if (
          existingRow?.extra_data &&
          typeof existingRow.extra_data === 'object' &&
          !Array.isArray(existingRow.extra_data)
        ) {
          existingExtra = existingRow.extra_data;
        }
      }

      const nextExtra = { ...existingExtra };
      if ('mapped_machines' in cleanPatch) {
        nextExtra.mapped_machines = normalizeMappedMachines(cleanPatch.mapped_machines);
        delete cleanPatch.mapped_machines;
      }
      if ('parent_meter_id' in cleanPatch) {
        const cleanParentId = normalizeOptionalText(cleanPatch.parent_meter_id);
        if (cleanParentId && cleanParentId === meterId) {
          throw new Error('A meter cannot be its own master meter.');
        }
        if (cleanParentId) {
          nextExtra.parent_meter_id = cleanParentId;
        } else {
          delete nextExtra.parent_meter_id;
        }
        delete cleanPatch.parent_meter_id;
      }
      cleanPatch.extra_data = nextExtra;
    }

    if (isOfflineBypassEnv()) {
      return updateOfflineMeterRecord(meterId, cleanPatch);
    }

    const { data, error } = await supabase
      .from('billing_hub_meters')
      .update(cleanPatch)
      .eq('id', meterId)
      .select(METER_SELECT)
      .single();

    if (error) throw new Error(formatMeterDbError(error, 'Failed to update meter'));
    return data;
  },

  async moveMeter({ meter, toHubId, toPartnerId = null, handoffReading = null, reason = '', movedBy = null }) {
    if (!meter?.id) throw new Error('Meter is required.');
    if (meter.status === 'spoilt_retired') {
      throw new Error('A permanently retired (spoilt) meter cannot be moved.');
    }
    if (!toHubId) throw new Error('Select a destination hub.');

    const parsedHandoff = parseOptionalHandoffReading(handoffReading);
    // Clear hub-local parent link when relocating to a different hub
    const shouldClearParent = Boolean(getParentMeterId(meter)) && toHubId !== meter.hub_id;

    return applyMeterLifecyclePatch({
      meter,
      patch: {
        hub_id: toHubId,
        default_tentative_partner_id: toPartnerId || null,
        status: 'active',
        ...(shouldClearParent ? { extra_data: stripParentMeterFromExtraData(meter.extra_data) } : {}),
        updated_at: new Date().toISOString(),
      },
      errorFallback: 'Failed to move meter',
      toHubId,
      toPartnerId: toPartnerId || null,
      handoffReading: parsedHandoff,
      reason: normalizeOptionalText(reason) || 'Relocated / reassigned meter',
      action: 'move',
      toStatus: 'active',
      movedBy,
    });
  },

  async moveToSparePool({ meter, handoffReading = null, reason = '', movedBy = null }) {
    if (!meter?.id) throw new Error('Meter is required.');
    if (meter.status === 'spoilt_retired') {
      throw new Error('A permanently retired (spoilt) meter cannot be moved to the Spare Pool.');
    }

    const parsedHandoff = parseOptionalHandoffReading(handoffReading);
    const shouldClearParent = Boolean(getParentMeterId(meter));

    return applyMeterLifecyclePatch({
      meter,
      patch: {
        hub_id: null,
        status: 'spare',
        ...(shouldClearParent ? { extra_data: stripParentMeterFromExtraData(meter.extra_data) } : {}),
        updated_at: new Date().toISOString(),
      },
      errorFallback: 'Failed to move meter to Spare Pool',
      toHubId: null,
      toPartnerId: meter.default_tentative_partner_id || null,
      handoffReading: parsedHandoff,
      reason: normalizeOptionalText(reason) || 'Moved to Spare Pool',
      action: 'spare',
      toStatus: 'spare',
      movedBy,
    });
  },

  async retireSpoiltMeter({ meter, retiredReason, movedBy = null }) {
    if (!meter?.id) throw new Error('Meter is required.');
    const cleanReason = String(retiredReason || '').trim();
    if (!cleanReason) {
      throw new Error('A mandatory retirement reason is required to permanently retire a spoilt meter.');
    }

    const nowIso = new Date().toISOString();

    return applyMeterLifecyclePatch({
      meter,
      patch: {
        status: 'spoilt_retired',
        retired_at: nowIso,
        retired_reason: cleanReason,
        updated_at: nowIso,
      },
      errorFallback: 'Failed to retire meter',
      toHubId: meter.hub_id || null,
      toPartnerId: meter.default_tentative_partner_id || null,
      handoffReading: null,
      reason: cleanReason,
      action: 'spoilt_retired',
      toStatus: 'spoilt_retired',
      movedBy,
    });
  },
};
