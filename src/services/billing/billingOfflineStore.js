/**
 * Dev-Only Billing Offline Store
 *
 * Follows the exact PowerProject offline bypass pattern (offlineSnapshotService.js):
 * - Stores read-only snapshots of Billing tables in localStorage under dedicated keys.
 * - When running in VITE_OFFLINE_BYPASS=true mode, Billing services read/write locally
 *   against these keys so local UI review works end-to-end without hitting Supabase RLS.
 * - If no live snapshot has been pulled yet, falls back to a small built-in sample seed
 *   for the current IST billing month so every Billing screen can be reviewed immediately.
 */

import { getDefaultBillingMonthIST } from './billingUtils';

export const BILLING_OFFLINE_KEYS = {
  hubs: 'powerpod_billing_hubs_offline',
  partners: 'powerpod_billing_partners_offline',
  meters: 'powerpod_billing_meters_offline',
  history: 'powerpod_billing_meter_history_offline',
  readings: 'powerpod_billing_readings_offline',
  events: 'powerpod_billing_reading_events_offline',
};

const buildSeedData = () => {
  const month = getDefaultBillingMonthIST();
  const nowIso = new Date().toISOString();

  const hubs = [
    { id: 'offline-hub-ect', name: 'Electronic City Phase II', hub_code: 'ECT', city: 'Bengaluru', status: 'active' },
    { id: 'offline-hub-hdi', name: 'Hoodi Charging Hub', hub_code: 'HDI', city: 'Bengaluru', status: 'active' },
    { id: 'offline-hub-hpf', name: 'Hopefarm Hub', hub_code: 'HPF', city: 'Bengaluru', status: 'active' },
  ];

  const partners = [
    {
      id: 'offline-partner-inf',
      partner_name: 'Indofast Energy',
      partner_code: 'INF',
      whatsapp_tag: '#IndofastEnergy',
      partner_type: 'both',
      is_active: true,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'offline-partner-blu',
      partner_name: 'BluSmart Mobility',
      partner_code: 'BLUSMART',
      whatsapp_tag: '#BluSmartMobility',
      partner_type: 'client',
      is_active: true,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'offline-partner-kzm',
      partner_name: 'Kazam EV',
      partner_code: 'KAZAM',
      whatsapp_tag: '#KazamEV',
      partner_type: 'vendor',
      is_active: true,
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];

  const meters = [
    {
      id: 'offline-meter-1',
      hub_id: 'offline-hub-ect',
      meter_code: '24086908',
      serial_number: '24086908',
      meter_label: 'INF_4',
      meter_group: 'INF',
      default_tentative_partner_id: 'offline-partner-inf',
      unit: 'kWh',
      multiplier: 1,
      display_order: 0,
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'offline-meter-2',
      hub_id: 'offline-hub-ect',
      meter_code: 'MTR_ECT_02',
      serial_number: 'SN-882014',
      meter_label: 'Bay 02 Fast Charger',
      meter_group: 'Zone A',
      default_tentative_partner_id: 'offline-partner-blu',
      unit: 'kWh',
      multiplier: 1,
      display_order: 1,
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'offline-meter-3',
      hub_id: 'offline-hub-hdi',
      meter_code: 'MTR_HDI_01',
      serial_number: 'SN-990112',
      meter_label: 'Main LT Incomer',
      meter_group: 'Main LT',
      default_tentative_partner_id: 'offline-partner-kzm',
      unit: 'kVAh',
      multiplier: 2,
      display_order: 0,
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'offline-meter-4',
      hub_id: 'offline-hub-hpf',
      meter_code: 'MTR_HPF_01',
      serial_number: 'SN-774510',
      meter_label: 'Bay 01 Charger',
      meter_group: 'Zone B',
      default_tentative_partner_id: 'offline-partner-blu',
      unit: 'kWh',
      multiplier: 1,
      display_order: 0,
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'offline-meter-spare',
      hub_id: null,
      meter_code: 'SPARE_01',
      serial_number: 'SN-SPARE-01',
      meter_label: 'Spare 3-Phase Submeter',
      meter_group: 'Warehouse',
      default_tentative_partner_id: null,
      unit: 'kWh',
      multiplier: 1,
      display_order: 0,
      status: 'spare',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'offline-meter-retired',
      hub_id: 'offline-hub-ect',
      meter_code: 'OLD_ECT_09',
      serial_number: 'SN-OLD-09',
      meter_label: 'Old Bay 09 Submeter',
      meter_group: 'Zone A',
      default_tentative_partner_id: 'offline-partner-inf',
      unit: 'kWh',
      multiplier: 1,
      display_order: 0,
      status: 'spoilt_retired',
      retired_at: nowIso,
      retired_reason: 'Burnt LCD screen — replaced with INF_4',
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];

  const history = [
    {
      id: 'offline-hist-1',
      meter_id: 'offline-meter-1',
      from_hub_id: null,
      to_hub_id: 'offline-hub-ect',
      from_tentative_partner_id: null,
      to_tentative_partner_id: 'offline-partner-inf',
      handoff_reading: 12400,
      reason: 'Deployed from Spare Pool to Electronic City Phase II',
      extra_data: { action: 'move', from_status: 'spare', to_status: 'active' },
      moved_at: nowIso,
    },
  ];

  const readings = [
    {
      id: 'offline-rdg-1',
      hub_id: 'offline-hub-ect',
      meter_id: 'offline-meter-1',
      tentative_partner_id: 'offline-partner-inf',
      approved_tentative_partner_id: 'offline-partner-inf',
      reading_date: `${month}-05`,
      entry_type: 'standard',
      previous_reading: 12400,
      submitted_reading: 13125,
      approved_reading: 13125,
      units_consumed: 725,
      status: 'approved',
      anomaly_flags: [],
      links: [],
      shared_to_whatsapp_at: nowIso,
      submitted_by: 'offline-op-1',
      submitted_by_name: 'Kiran Nair',
      submitted_at: nowIso,
      approved_by: 'offline-reviewer',
      approved_by_name: 'Ananya Rao',
      approved_at: nowIso,
    },
    {
      id: 'offline-rdg-2',
      hub_id: 'offline-hub-ect',
      meter_id: 'offline-meter-2',
      tentative_partner_id: 'offline-partner-blu',
      approved_tentative_partner_id: null,
      reading_date: `${month}-06`,
      entry_type: 'standard',
      previous_reading: 4210,
      submitted_reading: 4890,
      approved_reading: null,
      units_consumed: 680,
      status: 'pending_approval',
      anomaly_flags: [],
      links: [],
      shared_to_whatsapp_at: nowIso,
      submitted_by: 'offline-op-2',
      submitted_by_name: 'Riya Sharma',
      submitted_at: nowIso,
    },
    {
      id: 'offline-rdg-3',
      hub_id: 'offline-hub-hdi',
      meter_id: 'offline-meter-3',
      tentative_partner_id: 'offline-partner-kzm',
      approved_tentative_partner_id: null,
      reading_date: `${month}-06`,
      entry_type: 'standard',
      previous_reading: 9100,
      submitted_reading: 11850,
      approved_reading: null,
      units_consumed: 5500,
      status: 'pending_approval',
      anomaly_flags: ['high_spike'],
      links: [],
      submitted_by: 'offline-op-2',
      submitted_by_name: 'Riya Sharma',
      submitted_at: nowIso,
    },
  ];

  const events = [
    {
      id: 'offline-ev-1',
      reading_id: 'offline-rdg-1',
      action: 'approved',
      from_status: 'pending_approval',
      to_status: 'approved',
      actor_id: 'offline-reviewer',
      reason: 'Verified against meter photo.',
      extra_data: {},
      created_at: nowIso,
    },
  ];

  return { hubs, partners, meters, history, readings, events };
};

const readList = (key, seedKey) => {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Ignore storage read errors
  }
  const seed = buildSeedData()[seedKey] || [];
  try {
    localStorage.setItem(key, JSON.stringify(seed));
  } catch {
    // Ignore storage write errors
  }
  return seed;
};

const writeList = (key, rows) => {
  try {
    localStorage.setItem(key, JSON.stringify(rows || []));
  } catch {
    // Ignore storage write errors
  }
  return rows || [];
};

export const makeOfflineId = (prefix = 'offline') => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
};

export const clearBillingOfflineCaches = () => {
  Object.values(BILLING_OFFLINE_KEYS).forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore storage unavailability
    }
  });
};

export const saveBillingOfflineSnapshot = ({
  hubs,
  partners,
  meters,
  history,
  readings,
  events,
} = {}) => {
  if (Array.isArray(hubs)) writeList(BILLING_OFFLINE_KEYS.hubs, hubs);
  if (Array.isArray(partners)) writeList(BILLING_OFFLINE_KEYS.partners, partners);
  if (Array.isArray(meters)) writeList(BILLING_OFFLINE_KEYS.meters, meters);
  if (Array.isArray(history)) writeList(BILLING_OFFLINE_KEYS.history, history);
  if (Array.isArray(readings)) writeList(BILLING_OFFLINE_KEYS.readings, readings);
  if (Array.isArray(events)) writeList(BILLING_OFFLINE_KEYS.events, events);
};

export const getOfflineHubs = () => readList(BILLING_OFFLINE_KEYS.hubs, 'hubs');
export const getOfflinePartners = () => readList(BILLING_OFFLINE_KEYS.partners, 'partners');
export const setOfflinePartners = (rows) => writeList(BILLING_OFFLINE_KEYS.partners, rows);
export const getOfflineMetersRaw = () => readList(BILLING_OFFLINE_KEYS.meters, 'meters');
export const setOfflineMetersRaw = (rows) => writeList(BILLING_OFFLINE_KEYS.meters, rows);
export const getOfflineHistoryRaw = () => readList(BILLING_OFFLINE_KEYS.history, 'history');
export const setOfflineHistoryRaw = (rows) => writeList(BILLING_OFFLINE_KEYS.history, rows);
export const getOfflineReadingsRaw = () => readList(BILLING_OFFLINE_KEYS.readings, 'readings');
export const setOfflineReadingsRaw = (rows) => writeList(BILLING_OFFLINE_KEYS.readings, rows);
export const getOfflineEventsRaw = () => readList(BILLING_OFFLINE_KEYS.events, 'events');
export const setOfflineEventsRaw = (rows) => writeList(BILLING_OFFLINE_KEYS.events, rows);

// Prepends one or more stamped audit events into the offline reading events list
export const appendOfflineEvents = (events = []) => {
  if (!Array.isArray(events) || events.length === 0) return getOfflineEventsRaw();
  const nowIso = new Date().toISOString();
  const stamped = events.map((event) => ({
    id: makeOfflineId('event'),
    created_at: nowIso,
    ...event,
  }));
  return setOfflineEventsRaw([...stamped, ...getOfflineEventsRaw()]);
};

export const appendOfflineEvent = (event) => {
  if (!event) return getOfflineEventsRaw();
  return appendOfflineEvents([event]);
};

export const hydrateOfflineMeter = (meter, hubs = getOfflineHubs(), partners = getOfflinePartners()) => {
  if (!meter) return null;
  const hub = meter.hub || hubs.find((h) => h.id === meter.hub_id) || null;
  const defaultPartner =
    meter.default_partner ||
    partners.find((p) => p.id === meter.default_tentative_partner_id) ||
    null;
  return {
    ...meter,
    hub: hub ? { id: hub.id, name: hub.name, hub_code: hub.hub_code, city: hub.city } : null,
    default_partner: defaultPartner
      ? {
          id: defaultPartner.id,
          partner_name: defaultPartner.partner_name,
          partner_code: defaultPartner.partner_code,
          whatsapp_tag: defaultPartner.whatsapp_tag,
          partner_type: defaultPartner.partner_type,
          extra_data: defaultPartner.extra_data || {},
        }
      : null,
  };
};

export const hydrateOfflineHistory = (ev, hubs = getOfflineHubs(), partners = getOfflinePartners()) => ({
  ...ev,
  from_hub: ev.from_hub || hubs.find((h) => h.id === ev.from_hub_id) || null,
  to_hub: ev.to_hub || hubs.find((h) => h.id === ev.to_hub_id) || null,
  from_partner: ev.from_partner || partners.find((p) => p.id === ev.from_tentative_partner_id) || null,
  to_partner: ev.to_partner || partners.find((p) => p.id === ev.to_tentative_partner_id) || null,
});

export const hydrateOfflineReading = (
  row,
  hubs = getOfflineHubs(),
  meters = getOfflineMetersRaw(),
  partners = getOfflinePartners()
) => ({
  ...row,
  hub: row.hub || hubs.find((h) => h.id === row.hub_id) || null,
  meter: row.meter || meters.find((m) => m.id === row.meter_id) || null,
  tentative_partner:
    row.tentative_partner || partners.find((p) => p.id === row.tentative_partner_id) || null,
  approved_partner:
    row.approved_partner || partners.find((p) => p.id === row.approved_tentative_partner_id) || null,
});
