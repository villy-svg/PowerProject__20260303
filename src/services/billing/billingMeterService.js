import { supabase } from '../core/supabaseClient';

export const METER_UNITS = [
  { value: 'kWh', label: 'kWh' },
  { value: 'kVAh', label: 'kVAh' },
  { value: 'MWh', label: 'MWh' },
];

export const BULK_IMPORT_SAMPLE = [
  'meter_code,serial_number,meter_label,meter_group,default_partner_code,unit,multiplier',
  'MTR01,SN-1001,Bay 01 Fast Charger,Zone A,,kWh,1',
  'MTR02,SN-1002,Bay 02 Fast Charger,Zone A,,kWh,1',
  'MTR03,SN-1003,Main LT Incomer,Main LT,,kWh,1',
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
 * Splits a single CSV or TSV line, respecting quoted commas when CSV.
 */
const splitRowCells = (line, delimiter) => {
  if (delimiter === '\t') {
    return line.split('\t').map((c) => c.trim());
  }
  const cells = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
};

/**
 * Parses Excel/Google Sheets paste (TSV) or CSV text into validated meter rows.
 * Expected column order:
 *   meter_code, serial_number, meter_label, meter_group, default_partner_code, unit, multiplier
 */
export const parseBulkMetersText = (
  rawText = '',
  { existingActiveCodes = [], existingSerials = [], partnerByCodeMap = new Map() } = {}
) => {
  const rawLines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (rawLines.length === 0) {
    return { rows: [], validRows: [], errorCount: 0 };
  }

  const existingCodeSet = new Set(existingActiveCodes.map((c) => normalizeMeterCode(c)));
  const existingSerialSet = new Set(
    existingSerials.filter(Boolean).map((s) => String(s).trim().toLowerCase())
  );
  const seenBatchCodes = new Set();
  const seenBatchSerials = new Set();

  const firstDelimiter = rawLines[0].includes('\t') ? '\t' : ',';
  const firstCells = splitRowCells(rawLines[0], firstDelimiter);
  const firstHeader = (firstCells[0] || '').toLowerCase().replace(/\s+/g, '_');
  const hasHeader = firstHeader === 'meter_code' || firstHeader === 'code';
  const dataLines = hasHeader ? rawLines.slice(1) : rawLines;

  const rows = dataLines.map((line, idx) => {
    const delimiter = line.includes('\t') ? '\t' : ',';
    const cells = splitRowCells(line, delimiter);
    const [
      rawCode = '',
      rawSerial = '',
      rawLabel = '',
      rawGroup = '',
      rawPartnerCode = '',
      rawUnit = '',
      rawMultiplier = '',
    ] = cells;

    const errors = [];
    const meter_code = normalizeMeterCode(rawCode);
    const serial_number = normalizeOptionalText(rawSerial);
    const meter_label = String(rawLabel || '').trim();
    const meter_group = normalizeOptionalText(rawGroup);
    const partnerCodeClean = normalizeMeterCode(rawPartnerCode);
    const unit = String(rawUnit || '').trim() || 'kWh';
    const multiplierNum = rawMultiplier === '' ? 1 : Number(rawMultiplier);

    if (!meter_code) errors.push('Meter Code is required');
    if (!meter_label) errors.push('Meter Label is required');
    if (!Number.isFinite(multiplierNum) || multiplierNum <= 0) {
      errors.push('Multiplier must be > 0');
    }

    if (meter_code) {
      if (existingCodeSet.has(meter_code)) {
        errors.push(`Code "${meter_code}" already active at this hub`);
      } else if (seenBatchCodes.has(meter_code)) {
        errors.push(`Duplicate code "${meter_code}" in paste`);
      } else {
        seenBatchCodes.add(meter_code);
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

    let default_tentative_partner_id = null;
    let partnerDisplay = '';
    if (partnerCodeClean) {
      const matched = partnerByCodeMap.get(partnerCodeClean);
      if (!matched) {
        errors.push(`Unknown partner code "${partnerCodeClean}"`);
      } else {
        default_tentative_partner_id = matched.id;
        partnerDisplay = matched.partner_name;
      }
    }

    return {
      lineNumber: idx + (hasHeader ? 2 : 1),
      valid: errors.length === 0,
      errors,
      partnerDisplay,
      data: {
        meter_code,
        serial_number,
        meter_label,
        meter_group,
        default_tentative_partner_id,
        unit,
        multiplier: Number.isFinite(multiplierNum) && multiplierNum > 0 ? multiplierNum : 1,
      },
    };
  });

  const validRows = rows.filter((r) => r.valid);
  return {
    rows,
    validRows,
    errorCount: rows.length - validRows.length,
  };
};

const METER_SELECT = `
  *,
  hub:hubs ( id, name, hub_code, city ),
  default_partner:billing_tentative_partners ( id, partner_name, partner_code, whatsapp_tag, partner_type )
`;

export const billingMeterService = {
  async listPhysicalHubs() {
    const { data, error } = await supabase
      .from('hubs')
      .select('id, name, hub_code, city, status')
      .order('name', { ascending: true });

    if (error) throw new Error(error.message || 'Failed to load hubs');

    return (data || []).filter((h) => {
      const code = String(h.hub_code || '').trim().toUpperCase();
      const name = String(h.name || '').trim().toUpperCase();
      return !AGGREGATE_HUB_CODES.has(code) && !AGGREGATE_HUB_CODES.has(name);
    });
  },

  async listMeters({ hubId = null, status = 'active' } = {}) {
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
    created_by = null,
  }) {
    const cleanCode = normalizeMeterCode(meter_code);
    const cleanLabel = String(meter_label || '').trim();
    const mult = Number(multiplier);

    if (status === 'active' && !hub_id) throw new Error('Select a hub for an active meter.');
    if (!cleanCode) throw new Error('Meter code is required.');
    if (!cleanLabel) throw new Error('Meter label is required.');
    if (!Number.isFinite(mult) || mult <= 0) throw new Error('Multiplier must be greater than 0.');

    const { data, error } = await supabase
      .from('billing_hub_meters')
      .insert({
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
        created_by,
      })
      .select(METER_SELECT)
      .single();

    if (error) throw new Error(formatMeterDbError(error, 'Failed to create meter'));
    return data;
  },

  async bulkImportMeters({ hubId, validRows = [], startDisplayOrder = 0, createdBy = null }) {
    if (!hubId) throw new Error('Select a target hub before importing meters.');
    if (!validRows.length) throw new Error('No valid meter rows to import.');

    const payload = validRows.map((row, idx) => ({
      hub_id: hubId,
      meter_code: row.data.meter_code,
      serial_number: row.data.serial_number,
      meter_label: row.data.meter_label,
      meter_group: row.data.meter_group,
      default_tentative_partner_id: row.data.default_tentative_partner_id,
      unit: row.data.unit,
      multiplier: row.data.multiplier,
      display_order: startDisplayOrder + idx,
      status: 'active',
      created_by: createdBy,
    }));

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
    if ('meter_code' in cleanPatch) {
      cleanPatch.meter_code = normalizeMeterCode(cleanPatch.meter_code);
      if (!cleanPatch.meter_code) throw new Error('Meter code is required.');
    }
    if ('meter_label' in cleanPatch) {
      cleanPatch.meter_label = String(cleanPatch.meter_label || '').trim();
      if (!cleanPatch.meter_label) throw new Error('Meter label is required.');
    }
    if ('serial_number' in cleanPatch) {
      cleanPatch.serial_number = normalizeOptionalText(cleanPatch.serial_number);
    }
    if ('meter_group' in cleanPatch) {
      cleanPatch.meter_group = normalizeOptionalText(cleanPatch.meter_group);
    }
    if ('multiplier' in cleanPatch) {
      const mult = Number(cleanPatch.multiplier);
      if (!Number.isFinite(mult) || mult <= 0) throw new Error('Multiplier must be greater than 0.');
      cleanPatch.multiplier = mult;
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

  async reorderMeters(orderedMeters = []) {
    const updates = orderedMeters
      .map((meter, idx) => ({ id: meter.id, prev: meter.display_order, next: idx }))
      .filter((item) => item.prev !== item.next);

    if (updates.length === 0) return;

    const results = await Promise.all(
      updates.map((item) =>
        supabase
          .from('billing_hub_meters')
          .update({ display_order: item.next, updated_at: new Date().toISOString() })
          .eq('id', item.id)
      )
    );

    const failed = results.find((r) => r.error);
    if (failed?.error) {
      throw new Error(formatMeterDbError(failed.error, 'Failed to save meter order'));
    }
  },

  async moveMeter({ meter, toHubId, toPartnerId = null, handoffReading = null, reason = '', movedBy = null }) {
    if (!meter?.id) throw new Error('Meter is required.');
    if (meter.status === 'spoilt_retired') {
      throw new Error('A permanently retired (spoilt) meter cannot be moved.');
    }
    if (!toHubId) throw new Error('Select a destination hub.');

    const parsedHandoff =
      handoffReading !== null && handoffReading !== '' ? Number(handoffReading) : null;
    if (parsedHandoff !== null && (!Number.isFinite(parsedHandoff) || parsedHandoff < 0)) {
      throw new Error('Handoff reading must be a non-negative number.');
    }

    const { data, error } = await supabase
      .from('billing_hub_meters')
      .update({
        hub_id: toHubId,
        default_tentative_partner_id: toPartnerId || null,
        status: 'active',
        updated_at: new Date().toISOString(),
      })
      .eq('id', meter.id)
      .select(METER_SELECT)
      .single();

    if (error) throw new Error(formatMeterDbError(error, 'Failed to move meter'));

    const { error: historyErr } = await supabase
      .from('billing_meter_assignment_history')
      .insert({
        meter_id: meter.id,
        from_hub_id: meter.hub_id || null,
        to_hub_id: toHubId,
        from_tentative_partner_id: meter.default_tentative_partner_id || null,
        to_tentative_partner_id: toPartnerId || null,
        handoff_reading: parsedHandoff,
        reason: normalizeOptionalText(reason) || 'Relocated / reassigned meter',
        extra_data: { action: 'move', from_status: meter.status, to_status: 'active' },
        moved_by: movedBy,
      });

    if (historyErr) {
      console.warn('[billingMeterService] Move succeeded but history insert failed:', historyErr.message);
    }

    return data;
  },

  async moveToSparePool({ meter, handoffReading = null, reason = '', movedBy = null }) {
    if (!meter?.id) throw new Error('Meter is required.');
    if (meter.status === 'spoilt_retired') {
      throw new Error('A permanently retired (spoilt) meter cannot be moved to the Spare Pool.');
    }

    const parsedHandoff =
      handoffReading !== null && handoffReading !== '' ? Number(handoffReading) : null;
    if (parsedHandoff !== null && (!Number.isFinite(parsedHandoff) || parsedHandoff < 0)) {
      throw new Error('Handoff reading must be a non-negative number.');
    }

    const { data, error } = await supabase
      .from('billing_hub_meters')
      .update({
        hub_id: null,
        status: 'spare',
        updated_at: new Date().toISOString(),
      })
      .eq('id', meter.id)
      .select(METER_SELECT)
      .single();

    if (error) throw new Error(formatMeterDbError(error, 'Failed to move meter to Spare Pool'));

    const { error: historyErr } = await supabase
      .from('billing_meter_assignment_history')
      .insert({
        meter_id: meter.id,
        from_hub_id: meter.hub_id || null,
        to_hub_id: null,
        from_tentative_partner_id: meter.default_tentative_partner_id || null,
        to_tentative_partner_id: meter.default_tentative_partner_id || null,
        handoff_reading: parsedHandoff,
        reason: normalizeOptionalText(reason) || 'Moved to Spare Pool',
        extra_data: { action: 'spare', from_status: meter.status, to_status: 'spare' },
        moved_by: movedBy,
      });

    if (historyErr) {
      console.warn('[billingMeterService] Spare transition succeeded but history insert failed:', historyErr.message);
    }

    return data;
  },

  async retireSpoiltMeter({ meter, retiredReason, movedBy = null }) {
    if (!meter?.id) throw new Error('Meter is required.');
    const cleanReason = String(retiredReason || '').trim();
    if (!cleanReason) {
      throw new Error('A mandatory retirement reason is required to permanently retire a spoilt meter.');
    }

    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from('billing_hub_meters')
      .update({
        status: 'spoilt_retired',
        retired_at: nowIso,
        retired_reason: cleanReason,
        updated_at: nowIso,
      })
      .eq('id', meter.id)
      .select(METER_SELECT)
      .single();

    if (error) throw new Error(formatMeterDbError(error, 'Failed to retire meter'));

    const { error: historyErr } = await supabase
      .from('billing_meter_assignment_history')
      .insert({
        meter_id: meter.id,
        from_hub_id: meter.hub_id || null,
        to_hub_id: meter.hub_id || null,
        from_tentative_partner_id: meter.default_tentative_partner_id || null,
        to_tentative_partner_id: meter.default_tentative_partner_id || null,
        handoff_reading: null,
        reason: cleanReason,
        extra_data: { action: 'spoilt_retired', from_status: meter.status, to_status: 'spoilt_retired' },
        moved_by: movedBy,
      });

    if (historyErr) {
      console.warn('[billingMeterService] Retire succeeded but history insert failed:', historyErr.message);
    }

    return data;
  },
};
