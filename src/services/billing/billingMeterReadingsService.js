// @prod-critical
import { supabase } from '../core/supabaseClient';
import { billingMeterService } from './billingMeterService';
import { isOfflineBypassEnv } from '../core/offlineSnapshotService';
import {
  BILLING_PHOTOS_BUCKET,
  round3,
  generateUuid,
} from './billingUtils';
import {
  getOfflineMetersRaw,
  getOfflineReadingsRaw,
  setOfflineReadingsRaw,
  getOfflineEventsRaw,
  setOfflineEventsRaw,
  appendOfflineEvents,
  hydrateOfflineReading,
  makeOfflineId,
} from './billingOfflineStore';
import {
  computeDeltaFlags,
  getEffectiveReadingValue,
} from './billingReadingsAnalytics';
import {
  buildImportResult,
  summarizeImportBatches,
} from './billingReadingsImport';

// Re-export cycle, analytics, and import helpers so all existing imports stay 100% compatible
export {
  getDefaultBillingMonthIST,
  BILLING_PERIOD_MODES,
  formatBillingMonthLabel,
  getReadingBillingMonth,
  getMonthDateBounds,
  getPeriodDateBounds,
  getPeriodFetchBounds,
  assignReadingBillingMonths,
  filterReadingsForPeriod,
} from './billingCycleUtils';

export {
  READING_STATUS_BADGE,
  formatMeterNumber,
  formatReadingTimestamp,
  computeDeltaFlags,
  getEffectiveReadingValue,
  getEffectivePartner,
  isPartnerExcludedFromUnitTotals,
  getParentMeterId,
  isSubMeter,
  isLiveNavigatorReading,
  hasAnomalies,
  isEditedByChecker,
  summarizeReadingsByMeter,
  computeNavigatorMetrics,
  groupMetersByHub,
  groupReadingsByPartner,
  groupReadingsByMonth,
  buildReadingsCsv,
} from './billingReadingsAnalytics';

export {
  BULK_READINGS_IMPORT_SAMPLE,
  normalizeImportDate,
  parseBulkHistoricalReadingsText,
} from './billingReadingsImport';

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

const READING_SELECT = `
  *,
  hub:hubs ( id, name, hub_code, city ),
  meter:billing_hub_meters ( id, meter_code, meter_label, meter_group, serial_number, unit, multiplier, status, extra_data ),
  tentative_partner:billing_tentative_partners!billing_meter_readings_tentative_partner_id_fkey ( id, partner_name, partner_code, whatsapp_tag, partner_type, extra_data ),
  approved_partner:billing_tentative_partners!billing_meter_readings_approved_tentative_partner_id_fkey ( id, partner_name, partner_code, whatsapp_tag, partner_type, extra_data )
`;

/**
 * Batch-resolves submitted_by and approved_by UUIDs against public.user_profiles
 * so MeterReviewDrawer and history views display real operator/reviewer names
 * instead of hardcoded fallbacks. Non-fatal if profile lookup fails.
 */
export async function attachUserDisplayNames(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return rows || [];
  const userIds = Array.from(
    new Set(
      rows
        .flatMap((r) => [r?.submitted_by, r?.approved_by])
        .filter((id) => typeof id === 'string' && id.trim() !== '')
    )
  );
  if (userIds.length === 0) return rows;

  try {
    const { data, error } = await supabase
      .from('user_profiles')
      .select('id, name, email')
      .in('id', userIds);

    if (error || !Array.isArray(data)) return rows;

    const nameById = new Map();
    data.forEach((p) => {
      if (!p?.id) return;
      const label = String(p.name || '').trim() || String(p.email || '').trim();
      if (label) nameById.set(p.id, label);
    });

    if (nameById.size === 0) return rows;

    return rows.map((r) => {
      if (!r) return r;
      const submittedName = r.submitted_by_name || (r.submitted_by ? nameById.get(r.submitted_by) : null) || null;
      const approvedName = r.approved_by_name || (r.approved_by ? nameById.get(r.approved_by) : null) || null;
      return {
        ...r,
        submitted_by_name: submittedName,
        approved_by_name: approvedName,
      };
    });
  } catch {
    return rows;
  }
}

export const billingMeterReadingsService = {
  // Delegates to billingMeterService to avoid duplicating active-meter query & offline hydration
  async listAllActiveMeters() {
    return billingMeterService.listMeters({ status: 'active' });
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
    return attachUserDisplayNames(data || []);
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
    return attachUserDisplayNames(data || []);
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
      .from(BILLING_PHOTOS_BUCKET)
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
    const batchId = generateUuid();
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

      appendOfflineEvents(
        createdRows.map((r) => ({
          reading_id: r.id,
          action: 'admin_bulk_backfill',
          from_status: null,
          to_status: r.status,
          actor_id: submittedBy,
          reason: cleanLabel,
          extra_data: { import_batch_id: batchId },
          created_at: nowIso,
        }))
      );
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
            'id, meter_id, reading_date, submitted_at, created_at, entry_type, submitted_reading, approved_reading, previous_reading, units_consumed, is_meter_reset, anomaly_flags, accepted_anomaly_flags, status'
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
          !r.is_meter_reset && nextPrev !== null
            ? round3((effectiveVal - nextPrev) * multiplier)
            : null;
        const nextFlags = computeDeltaFlags(
          r.anomaly_flags,
          effectiveVal,
          nextPrev,
          Boolean(r.is_meter_reset),
          r.accepted_anomaly_flags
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

    const CHUNK_SIZE = 25;
    const entries = Array.from(patches.entries());
    for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
      const chunk = entries.slice(i, i + CHUNK_SIZE);
      const results = await Promise.all(
        chunk.map(([id, patch]) =>
          supabase.from('billing_meter_readings').update(patch).eq('id', id)
        )
      );
      const failed = results.find((res) => res.error);
      if (failed?.error) {
        throw new Error(failed.error.message || 'Failed to recalculate subsequent meter readings');
      }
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
