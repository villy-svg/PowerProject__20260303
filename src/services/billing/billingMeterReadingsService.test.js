import { describe, it, expect, vi } from 'vitest';
import {
  getMonthDateBounds,
  computeNavigatorMetrics,
  groupMetersByHub,
  groupReadingsByPartner,
  isEditedByChecker,
  buildReadingsCsv,
} from './billingMeterReadingsService';

vi.mock('../core/supabaseClient', () => ({
  supabase: { from: vi.fn(), storage: { from: vi.fn() } },
}));

const HUB_A = { id: 'h1', name: 'Whitefield Hub', hub_code: 'BLR01' };
const HUB_B = { id: 'h2', name: 'Indiranagar Hub', hub_code: 'BLR02' };
const PARTNER_1 = { id: 'p1', partner_name: 'BluSmart', partner_code: 'BLUSMART', whatsapp_tag: '#BluSmart', partner_type: 'client', is_active: true };
const PARTNER_2 = { id: 'p2', partner_name: 'BESCOM', partner_code: 'BESCOM', whatsapp_tag: '#BESCOM', partner_type: 'vendor', is_active: true };

const ACTIVE_METERS = [
  { id: 'm1', hub_id: 'h1', meter_code: 'MTR01', meter_label: 'Bay 01', unit: 'kWh', multiplier: 1, hub: HUB_A, default_partner: PARTNER_1 },
  { id: 'm2', hub_id: 'h1', meter_code: 'MTR02', meter_label: 'Bay 02', unit: 'kWh', multiplier: 1, hub: HUB_A, default_partner: PARTNER_1 },
  { id: 'm3', hub_id: 'h2', meter_code: 'MTR01', meter_label: 'Main LT', unit: 'kWh', multiplier: 1, hub: HUB_B, default_partner: PARTNER_2 },
];

const READINGS = [
  {
    id: 'r1',
    hub_id: 'h1',
    meter_id: 'm1',
    reading_date: '2026-12-05',
    submitted_at: '2026-12-05T10:00:00Z',
    previous_reading: 1000,
    submitted_reading: 1200,
    approved_reading: 1210,
    units_consumed: 210,
    status: 'approved',
    anomaly_flags: [],
    shared_to_whatsapp_at: '2026-12-05T10:01:00Z',
    correction_reason: 'Glare on last digit',
    hub: HUB_A,
    meter: ACTIVE_METERS[0],
    tentative_partner_id: 'p1',
    tentative_partner: PARTNER_1,
  },
  {
    id: 'r2',
    hub_id: 'h2',
    meter_id: 'm3',
    reading_date: '2026-12-06',
    submitted_at: '2026-12-06T10:00:00Z',
    previous_reading: 500,
    submitted_reading: 490,
    approved_reading: null,
    units_consumed: null,
    status: 'pending_approval',
    anomaly_flags: ['lower_than_previous'],
    shared_to_whatsapp_at: null,
    hub: HUB_B,
    meter: ACTIVE_METERS[2],
    tentative_partner_id: 'p2',
    tentative_partner: PARTNER_2,
  },
  {
    id: 'r3-superseded',
    hub_id: 'h1',
    meter_id: 'm1',
    reading_date: '2026-12-05',
    submitted_at: '2026-12-05T09:00:00Z',
    submitted_reading: 1190,
    units_consumed: 190,
    status: 'superseded',
    anomaly_flags: ['spike'],
    hub: HUB_A,
    meter: ACTIVE_METERS[0],
    tentative_partner_id: 'p1',
    tentative_partner: PARTNER_1,
  },
];

describe('billingMeterReadingsService pure analytics & CSV helpers', () => {
  it('computes leap-year-safe month bounds', () => {
    expect(getMonthDateBounds('2024-02')).toEqual({ fromDate: '2024-02-01', toDate: '2024-02-29' });
    expect(getMonthDateBounds('2026-12')).toEqual({ fromDate: '2026-12-01', toDate: '2026-12-31' });
  });

  it('computes KPI coverage, missing meters, pending, anomalies, and approved units excluding superseded rows', () => {
    const metrics = computeNavigatorMetrics({ activeMeters: ACTIVE_METERS, readings: READINGS });
    expect(metrics.totalActiveMeters).toBe(3);
    expect(metrics.capturedCount).toBe(2);
    expect(metrics.coveragePct).toBe(67);
    expect(metrics.missingMeters.map((m) => m.id)).toEqual(['m2']);
    expect(metrics.pendingCount).toBe(1);
    expect(metrics.anomalyCount).toBe(1);
    expect(metrics.totalApprovedUnits).toBe(210);
    expect(isEditedByChecker(READINGS[0])).toBe(true);
    expect(isEditedByChecker(READINGS[1])).toBe(false);
  });

  it('groups consistently across By Hub and By Partner lenses and generates valid CSV', () => {
    const byHub = groupMetersByHub({ activeMeters: ACTIVE_METERS, readings: READINGS });
    expect(byHub).toHaveLength(2);
    const whitefield = byHub.find((h) => h.hubId === 'h1');
    expect(whitefield.capturedCount).toBe(1);
    expect(whitefield.missingCount).toBe(1);
    expect(whitefield.approvedUnits).toBe(210);

    const byPartner = groupReadingsByPartner({
      activeMeters: ACTIVE_METERS,
      readings: READINGS,
      partners: [PARTNER_1, PARTNER_2],
    });
    expect(byPartner).toHaveLength(2);
    expect(byPartner[0].partnerName).toBe('BluSmart');
    expect(byPartner[0].approvedUnits).toBe(210);
    expect(byPartner[0].missingCount).toBe(1);

    const csv = buildReadingsCsv([READINGS[0]]);
    expect(csv).toContain('Reading Date,Hub Code,Hub Name,Meter Code');
    expect(csv).toContain('2026-12-05,BLR01,Whitefield Hub,MTR01,Bay 01,BluSmart,1000,1200,1210,210,kWh,approved,,Yes,Glare on last digit');
  });
});
