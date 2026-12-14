import { supabase } from '../core/supabaseClient';
import { isOfflineBypassEnv } from '../core/offlineSnapshotService';
import {
  getOfflineMetersRaw,
  getOfflineReadingsRaw,
  getOfflineEventsRaw,
  hydrateOfflineMeter,
  hydrateOfflineReading,
} from './billingOfflineStore';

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

/**
 * Converts a YYYY-MM month string into inclusive { fromDate, toDate } bounds.
 */
export const getMonthDateBounds = (monthStr = '') => {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthStr || '').trim());
  if (!match) {
    const fallback = getDefaultBillingMonthIST();
    return getMonthDateBounds(fallback);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    fromDate: `${match[1]}-${match[2]}-01`,
    toDate: `${match[1]}-${match[2]}-${String(lastDay).padStart(2, '0')}`,
  };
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
    totalApprovedUnits: Math.round(totalApprovedUnits * 1000) / 1000,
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
      approvedUnits: Math.round(g.approvedUnits * 1000) / 1000,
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
      approvedUnits: Math.round(p.approvedUnits * 1000) / 1000,
      pendingCount: p.pendingCount,
      anomalyCount: p.anomalyCount,
      readings: p.readings,
    }))
    .sort((a, b) => b.approvedUnits - a.approvedUnits || a.partnerName.localeCompare(b.partnerName));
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
      ];
      return cells.map(escapeCsvCell).join(',');
    }),
  ];

  return lines.join('\n');
};

const READING_SELECT = `
  *,
  hub:hubs ( id, name, hub_code, city ),
  meter:billing_hub_meters ( id, meter_code, meter_label, meter_group, serial_number, unit, multiplier, status ),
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
    if (link.tier === 'cold' || /^https?:\/\//i.test(link.url)) {
      return link.url;
    }
    const { data, error } = await supabase.storage
      .from('billing-meter-photos')
      .createSignedUrl(link.url, 3600);
    if (error) throw new Error(error.message || 'Unable to load meter photo');
    return data?.signedUrl || null;
  },
};
