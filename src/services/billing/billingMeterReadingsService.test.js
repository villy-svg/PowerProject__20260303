import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  getMonthDateBounds,
  getPeriodDateBounds,
  getPeriodFetchBounds,
  getReadingBillingMonth,
  assignReadingBillingMonths,
  filterReadingsForPeriod,
  summarizeReadingsByMeter,
  computeNavigatorMetrics,
  computeDeltaFlags,
  groupMetersByHub,
  groupReadingsByPartner,
  groupReadingsByMonth,
  hasAnomalies,
  isEditedByChecker,
  buildReadingsCsv,
  normalizeImportDate,
  parseBulkHistoricalReadingsText,
  billingMeterReadingsService,
} from './billingMeterReadingsService';
import {
  clearBillingOfflineCaches,
  getOfflineReadingsRaw,
  setOfflineReadingsRaw,
} from './billingOfflineStore';
import { supabase } from '../core/supabaseClient';

const mockIsOfflineBypassEnv = vi.fn(() => false);

vi.mock('../core/supabaseClient', () => ({
  supabase: { from: vi.fn(), storage: { from: vi.fn() } },
}));

vi.mock('../core/offlineSnapshotService', () => ({
  isOfflineBypassEnv: () => mockIsOfflineBypassEnv(),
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
  it('computes leap-year-safe calendar and 1st-to-1st billing cycle bounds (including year rollover)', () => {
    expect(getMonthDateBounds('2024-02')).toEqual({ fromDate: '2024-02-01', toDate: '2024-02-29' });
    expect(getMonthDateBounds('2026-12')).toEqual({ fromDate: '2026-12-01', toDate: '2026-12-31' });
    expect(getMonthDateBounds('2026-11', 'first_to_first')).toEqual({
      fromDate: '2026-11-02',
      toDate: '2026-12-01',
    });
    expect(getMonthDateBounds('2026-12', 'first_to_first')).toEqual({
      fromDate: '2026-12-02',
      toDate: '2027-01-01',
    });
    expect(getReadingBillingMonth('2026-12-01', 'first_to_first')).toBe('2026-11');
    expect(getReadingBillingMonth('2027-01-01', 'first_to_first')).toBe('2026-12');
    expect(getReadingBillingMonth('2026-12-01', 'calendar')).toBe('2026-12');
    expect(getPeriodDateBounds({ periodMode: 'all' })).toEqual({
      fromDate: null,
      toDate: null,
      label: 'All Time',
    });
    expect(
      getPeriodDateBounds({ periodMode: 'last_3m', billingMonth: '2026-11', cycleMode: 'first_to_first' })
    ).toEqual({
      fromDate: '2026-09-02',
      toDate: '2026-12-01',
      label: '2026-09-02 → 2026-12-01',
    });
  });

  it('groups readings by logical billing month under 1st-to-1st cycle', () => {
    const byMonth = groupReadingsByMonth({
      cycleMode: 'first_to_first',
      readings: [
        { ...READINGS[0], id: 'm-oct', reading_date: '2026-11-01', units_consumed: 180 },
        { ...READINGS[0], id: 'm-nov', reading_date: '2026-12-01', units_consumed: 240 },
      ],
    });
    expect(byMonth).toHaveLength(2);
    expect(byMonth[0].monthKey).toBe('2026-11');
    expect(byMonth[0].approvedUnits).toBe(240);
    expect(byMonth[1].monthKey).toBe('2026-10');
    expect(byMonth[1].approvedUnits).toBe(180);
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
    // Floating-point noise below 3 decimal places is not flagged as a checker edit
    expect(
      isEditedByChecker({
        status: 'approved',
        submitted_reading: 1200,
        approved_reading: 1200.0001,
        tentative_partner_id: 'p1',
        approved_tentative_partner_id: 'p1',
      })
    ).toBe(false);
  });

  it('excludes rejected and superseded readings from active anomaly flags and counts', () => {
    const rejectedAnomaly = {
      ...READINGS[1],
      id: 'r-rejected-anomaly',
      meter_id: 'm2',
      meter: ACTIVE_METERS[1],
      hub_id: 'h1',
      hub: HUB_A,
      tentative_partner_id: 'p1',
      tentative_partner: PARTNER_1,
      status: 'rejected',
      anomaly_flags: ['unlisted_meter_flag', 'lower_than_previous'],
    };

    expect(hasAnomalies(null)).toBe(false);
    expect(hasAnomalies(rejectedAnomaly)).toBe(false);
    expect(hasAnomalies(READINGS[2])).toBe(false); // superseded
    expect(hasAnomalies(READINGS[1])).toBe(true); // pending_approval
    expect(hasAnomalies({ ...READINGS[1], status: 'revision_requested' })).toBe(true);
    expect(hasAnomalies({ ...READINGS[1], status: 'approved' })).toBe(true);

    const combined = [...READINGS, rejectedAnomaly];
    const metrics = computeNavigatorMetrics({ activeMeters: ACTIVE_METERS, readings: combined });
    expect(metrics.anomalyCount).toBe(1);

    const byHub = groupMetersByHub({ activeMeters: ACTIVE_METERS, readings: combined });
    expect(byHub.find((h) => h.hubId === 'h1').anomalyCount).toBe(0);
    expect(byHub.find((h) => h.hubId === 'h2').anomalyCount).toBe(1);

    const byPartner = groupReadingsByPartner({
      activeMeters: ACTIVE_METERS,
      readings: combined,
      partners: [PARTNER_1, PARTNER_2],
    });
    expect(byPartner.find((p) => p.partnerId === 'p1').anomalyCount).toBe(0);
    expect(byPartner.find((p) => p.partnerId === 'p2').anomalyCount).toBe(1);

    const byMonth = groupReadingsByMonth({ readings: combined, cycleMode: 'first_to_first' });
    expect(byMonth[0].anomalyCount).toBe(1);
  });

  it('never re-raises delta anomaly flags that were already accepted on a reading', () => {
    expect(computeDeltaFlags([], 500, 500, false, [])).toEqual(['zero_consumption']);
    expect(computeDeltaFlags([], 500, 500, false, ['zero_consumption'])).toEqual([]);
    expect(computeDeltaFlags([], 480, 500, false, ['lower_than_previous'])).toEqual([]);
    expect(computeDeltaFlags(['high_spike'], 500, 500, false, ['high_spike', 'zero_consumption'])).toEqual([]);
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
    expect(csv).toContain('Mapped Machines');
    expect(csv).toContain('2026-12-05,BLR01,Whitefield Hub,MTR01,Bay 01,BluSmart,1000,1200,1210,210,kWh,approved,,Yes,Glare on last digit,');
  });

  it('excludes sub-meters from Approved Units across all 4 rollups while still tracking coverage & anomalies (branching + burnt-out sub-meter)', () => {
    const HUB_KB = { id: 'h-kb', name: 'KB Hub', hub_code: 'KB' };
    const INDOFAST = {
      id: 'p-inf',
      partner_name: 'Indofast Energy',
      partner_code: 'INF',
      whatsapp_tag: '#Indofast',
      partner_type: 'client',
      is_active: true,
    };

    const masterA = { id: 'kb-ma', hub_id: 'h-kb', meter_code: 'KB-MAIN-A', meter_label: 'Master A', unit: 'kWh', multiplier: 1, hub: HUB_KB, default_partner: INDOFAST, extra_data: {} };
    const subA1 = { id: 'kb-sa1', hub_id: 'h-kb', meter_code: 'KB-SUB-A1', meter_label: 'Sub A1', unit: 'kWh', multiplier: 1, hub: HUB_KB, default_partner: INDOFAST, extra_data: { parent_meter_id: 'kb-ma' } };
    const subA2Burnt = { id: 'kb-sa2', hub_id: 'h-kb', meter_code: 'KB-SUB-A2', meter_label: 'Sub A2 (Burnt)', unit: 'kWh', multiplier: 1, hub: HUB_KB, default_partner: INDOFAST, extra_data: { parent_meter_id: 'kb-ma' } };
    const standalone1 = { id: 'kb-st1', hub_id: 'h-kb', meter_code: 'KB-ST-1', meter_label: 'Standalone 1', unit: 'kWh', multiplier: 1, hub: HUB_KB, default_partner: INDOFAST, extra_data: {} };
    const standalone2 = { id: 'kb-st2', hub_id: 'h-kb', meter_code: 'KB-ST-2', meter_label: 'Standalone 2', unit: 'kWh', multiplier: 1, hub: HUB_KB, default_partner: INDOFAST, extra_data: {} };
    const masterB = { id: 'kb-mb', hub_id: 'h-kb', meter_code: 'KB-MAIN-B', meter_label: 'Master B', unit: 'kWh', multiplier: 1, hub: HUB_KB, default_partner: INDOFAST, extra_data: {} };
    const subB1 = { id: 'kb-sb1', hub_id: 'h-kb', meter_code: 'KB-SUB-B1', meter_label: 'Sub B1', unit: 'kWh', multiplier: 1, hub: HUB_KB, default_partner: INDOFAST, extra_data: { parent_meter_id: 'kb-mb' } };

    const kbMeters = [masterA, subA1, subA2Burnt, standalone1, standalone2, masterB, subB1];
    const makeApproved = (id, meter, units, extra = {}) => ({
      id,
      hub_id: 'h-kb',
      meter_id: meter.id,
      reading_date: '2026-12-10',
      submitted_at: '2026-12-10T10:00:00Z',
      units_consumed: units,
      status: 'approved',
      anomaly_flags: [],
      hub: HUB_KB,
      meter,
      tentative_partner_id: 'p-inf',
      tentative_partner: INDOFAST,
      ...extra,
    });

    // Sub A1 (300) + Sub A2 missing/burnt does NOT equal Master A (1000) — Master A is still source of truth!
    // Expected total: Master A (1000) + Standalone 1 (200) + Standalone 2 (150) + Master B (500) = 1850
    const kbReadings = [
      makeApproved('r-ma', masterA, 1000),
      makeApproved('r-sa1', subA1, 300, { anomaly_flags: ['high_spike'] }),
      // subA2Burnt has no reading (burnt out / missing)
      makeApproved('r-st1', standalone1, 200),
      makeApproved('r-st2', standalone2, 150),
      makeApproved('r-mb', masterB, 500),
      makeApproved('r-sb1', subB1, 480),
    ];

    const metrics = computeNavigatorMetrics({ activeMeters: kbMeters, readings: kbReadings });
    expect(metrics.totalApprovedUnits).toBe(1850);
    expect(metrics.capturedCount).toBe(6);
    expect(metrics.missingMeters.map((m) => m.id)).toEqual(['kb-sa2']);
    expect(metrics.anomalyCount).toBe(1);

    const byHub = groupMetersByHub({ activeMeters: kbMeters, readings: kbReadings });
    expect(byHub[0].approvedUnits).toBe(1850);
    expect(byHub[0].capturedCount).toBe(6);
    expect(byHub[0].missingCount).toBe(1);

    const byPartner = groupReadingsByPartner({
      activeMeters: kbMeters,
      readings: kbReadings,
      partners: [INDOFAST],
    });
    expect(byPartner[0].approvedUnits).toBe(1850);
    expect(byPartner[0].meterCount).toBe(7);
    expect(byPartner[0].capturedCount).toBe(6);

    const byMonth = groupReadingsByMonth({ readings: kbReadings, cycleMode: 'first_to_first' });
    expect(byMonth[0].approvedUnits).toBe(1850);
  });

  it('sums mid-month + closing readings in By Hub and flags unclosed mid-month meters as anomalies once period close is reached', () => {
    const HUB_KB = { id: 'h-kb', name: 'KB Hub', hub_code: 'KB' };
    const mClosed = { id: 'm-closed', hub_id: 'h-kb', meter_code: 'KB-01', meter_label: 'Closed Meter', unit: 'kWh', multiplier: 1, hub: HUB_KB, default_partner: PARTNER_1, extra_data: {} };
    const mMidOnly = { id: 'm-mid', hub_id: 'h-kb', meter_code: 'KB-02', meter_label: 'Mid-Month Only', unit: 'kWh', multiplier: 1, hub: HUB_KB, default_partner: PARTNER_1, extra_data: {} };

    const readings = [
      // mClosed has Dec 28 (250) + Jan 1 (50) => total 300 kWh, properly closed on 2027-01-01
      { id: 'r1', hub_id: 'h-kb', meter_id: 'm-closed', reading_date: '2026-12-28', submitted_at: '2026-12-28T10:00:00Z', units_consumed: 250, status: 'approved', anomaly_flags: [], hub: HUB_KB, meter: mClosed },
      { id: 'r2', hub_id: 'h-kb', meter_id: 'm-closed', reading_date: '2027-01-01', submitted_at: '2027-01-01T08:00:00Z', units_consumed: 50, status: 'approved', anomaly_flags: [], hub: HUB_KB, meter: mClosed },
      // mMidOnly only has Dec 17 (120) and no Jan 1 closing reading
      { id: 'r3', hub_id: 'h-kb', meter_id: 'm-mid', reading_date: '2026-12-17', submitted_at: '2026-12-17T10:00:00Z', units_consumed: 120, status: 'approved', anomaly_flags: [], hub: HUB_KB, meter: mMidOnly },
    ];

    // Before Jan 1 (e.g., Dec 28): no unclosed mid-month anomaly yet, and full 300 + 120 = 420 kWh summed
    const beforeClose = groupMetersByHub({
      activeMeters: [mClosed, mMidOnly],
      readings,
      periodToDate: '2027-01-01',
      todayDate: '2026-12-28',
    });
    expect(beforeClose[0].approvedUnits).toBe(420);
    expect(beforeClose[0].anomalyCount).toBe(0);
    expect(beforeClose[0].meters.find((m) => m.meter.id === 'm-closed').periodApprovedUnits).toBe(300);
    expect(beforeClose[0].meters.find((m) => m.meter.id === 'm-mid').isUnclosedMidMonth).toBe(false);

    // On/after Jan 1: mMidOnly is flagged as an unclosed mid-month anomaly; mClosed is clean
    const onClose = groupMetersByHub({
      activeMeters: [mClosed, mMidOnly],
      readings,
      periodToDate: '2027-01-01',
      todayDate: '2027-01-01',
    });
    expect(onClose[0].approvedUnits).toBe(420);
    expect(onClose[0].anomalyCount).toBe(1);
    expect(onClose[0].meters.find((m) => m.meter.id === 'm-closed').isUnclosedMidMonth).toBe(false);
    expect(onClose[0].meters.find((m) => m.meter.id === 'm-mid').isUnclosedMidMonth).toBe(true);
  });

  it('absorbs earliest 2nd/3rd reading into previous month ONLY when 1st is missing, conserving units across adjacent months', () => {
    // Buffered fetch bounds widen first_to_first by -1 day / +2 days for clean boundary resolution
    expect(getPeriodFetchBounds({ periodMode: 'month', billingMonth: '2026-11', cycleMode: 'first_to_first' })).toEqual(
      expect.objectContaining({ fromDate: '2026-11-01', toDate: '2026-12-03' })
    );

    const m1Readings = [
      // Nov mid-month: 9000 -> 9500 (+500)
      { id: 'n-mid', meter_id: 'm1', hub_id: 'h1', reading_date: '2026-11-15', previous_reading: 9000, approved_reading: 9500, units_consumed: 500, status: 'approved', meter: ACTIVE_METERS[0], hub: HUB_A, tentative_partner: PARTNER_1 },
      // Dec 1 rejected (must NOT block Dec 2 absorption!)
      { id: 'd-rej', meter_id: 'm1', hub_id: 'h1', reading_date: '2026-12-01', previous_reading: 9500, submitted_reading: 9999, units_consumed: null, status: 'rejected', meter: ACTIVE_METERS[0], hub: HUB_A, tentative_partner: PARTNER_1 },
      // Dec 2 valid -> absorbed into Nov (9500 -> 10050, +550)
      { id: 'd-02', meter_id: 'm1', hub_id: 'h1', reading_date: '2026-12-02', previous_reading: 9500, approved_reading: 10050, units_consumed: 550, status: 'approved', meter: ACTIVE_METERS[0], hub: HUB_A, tentative_partner: PARTNER_1 },
      // Dec 3 second reading -> stays in Dec (10050 -> 10100, +50)
      { id: 'd-03', meter_id: 'm1', hub_id: 'h1', reading_date: '2026-12-03', previous_reading: 10050, approved_reading: 10100, units_consumed: 50, status: 'approved', meter: ACTIVE_METERS[0], hub: HUB_A, tentative_partner: PARTNER_1 },
      // Dec 28 latest -> stays in Dec (10100 -> 10900, +800)
      { id: 'd-28', meter_id: 'm1', hub_id: 'h1', reading_date: '2026-12-28', previous_reading: 10100, approved_reading: 10900, units_consumed: 800, status: 'approved', meter: ACTIVE_METERS[0], hub: HUB_A, tentative_partner: PARTNER_1 },
    ];

    const monthMap = assignReadingBillingMonths(m1Readings, 'first_to_first');
    expect(monthMap.get('n-mid')).toBe('2026-11');
    expect(monthMap.get('d-02')).toBe('2026-11'); // absorbed because live Dec 1 is missing
    expect(monthMap.get('d-03')).toBe('2026-12'); // second reading in grace window stays in Dec
    expect(monthMap.get('d-28')).toBe('2026-12');

    // Consecutive months conservation: Nov (500+550=1050) + Dec (50+800=850) = 1900 = 10900 - 9000
    const novLive = filterReadingsForPeriod(m1Readings.filter((r) => r.status !== 'rejected'), { periodMode: 'month', billingMonth: '2026-11', cycleMode: 'first_to_first' });
    const decLive = filterReadingsForPeriod(m1Readings.filter((r) => r.status !== 'rejected'), { periodMode: 'month', billingMonth: '2026-12', cycleMode: 'first_to_first' });
    const novSummary = summarizeReadingsByMeter(novLive);
    const decSummary = summarizeReadingsByMeter(decLive);

    expect(novSummary).toHaveLength(1);
    expect(novSummary[0].periodOpeningReading).toBe(9000);
    expect(novSummary[0].periodLatestReading).toBe(10050);
    expect(novSummary[0].periodApprovedUnits).toBe(1050);

    expect(decSummary).toHaveLength(1);
    expect(decSummary[0].periodOpeningReading).toBe(10050);
    expect(decSummary[0].periodLatestReading).toBe(10900);
    expect(decSummary[0].periodApprovedUnits).toBe(850);

    // When a live 1st DOES exist, 2nd is NOT absorbed into previous month
    const withFirst = [
      { id: 'c-01', meter_id: 'm2', reading_date: '2026-12-01', previous_reading: 100, approved_reading: 200, units_consumed: 100, status: 'approved' },
      { id: 'c-02', meter_id: 'm2', reading_date: '2026-12-02', previous_reading: 200, approved_reading: 240, units_consumed: 40, status: 'approved' },
    ];
    const mapWithFirst = assignReadingBillingMonths(withFirst, 'first_to_first');
    expect(mapWithFirst.get('c-01')).toBe('2026-11');
    expect(mapWithFirst.get('c-02')).toBe('2026-12');

    // Brand-new meter baseline on Dec 2 (previous_reading: null) must NOT create a ghost Nov entry
    const brandNew = [
      { id: 'new-02', meter_id: 'm3', reading_date: '2026-12-02', entry_type: 'baseline', previous_reading: null, approved_reading: 500, units_consumed: null, status: 'approved' },
      { id: 'new-28', meter_id: 'm3', reading_date: '2026-12-28', previous_reading: 500, approved_reading: 900, units_consumed: 400, status: 'approved' },
    ];
    const mapNew = assignReadingBillingMonths(brandNew, 'first_to_first');
    expect(mapNew.get('new-02')).toBe('2026-12');
    expect(mapNew.get('new-28')).toBe('2026-12');
    const newSummary = summarizeReadingsByMeter(brandNew);
    expect(newSummary[0].periodOpeningReading).toBe(500);
    expect(newSummary[0].periodLatestReading).toBe(900);
    expect(newSummary[0].periodApprovedUnits).toBe(400);
  });

  it('excludes rejected readings from By Hub, By Partner, and By Month and collapses each view to 1 meter-wise row', () => {
    const rows = [
      { ...READINGS[0], id: 'r-dec10', reading_date: '2026-12-10', previous_reading: 1000, approved_reading: 1150, units_consumed: 150, status: 'approved' },
      { ...READINGS[0], id: 'r-dec20', reading_date: '2026-12-20', previous_reading: 1150, approved_reading: 1300, units_consumed: 150, status: 'approved' },
      // Later rejected duplicate must NOT shadow Dec 20 in By Hub or appear in Partner/Month
      { ...READINGS[0], id: 'r-dec25-rej', reading_date: '2026-12-25', previous_reading: 1300, submitted_reading: 9999, approved_reading: null, units_consumed: null, status: 'rejected' },
    ];

    const byHub = groupMetersByHub({ activeMeters: ACTIVE_METERS, readings: rows });
    const m1Entry = byHub.find((h) => h.hubId === 'h1').meters.find((m) => m.meter.id === 'm1');
    expect(m1Entry.latestReading.status).toBe('approved');
    expect(m1Entry.latestReading.periodLatestDate).toBe('2026-12-20');
    expect(m1Entry.periodOpeningReading).toBe(1000);
    expect(m1Entry.periodApprovedUnits).toBe(300);

    const byPartner = groupReadingsByPartner({ activeMeters: ACTIVE_METERS, readings: rows, partners: [PARTNER_1] });
    expect(byPartner[0].readings).toHaveLength(1);
    expect(byPartner[0].readings[0].periodOpeningReading).toBe(1000);
    expect(byPartner[0].readings[0].periodLatestReading).toBe(1300);
    expect(byPartner[0].readings[0].periodApprovedUnits).toBe(300);

    const byMonth = groupReadingsByMonth({ readings: rows, cycleMode: 'first_to_first' });
    expect(byMonth).toHaveLength(1);
    expect(byMonth[0].readings).toHaveLength(1);
    expect(byMonth[0].readings[0].periodApprovedUnits).toBe(300);
  });

  it('excludes partners with extra_data.exclude_from_unit_totals from KPI, By Hub, and By Month totals while keeping their By Partner card visible', () => {
    const excludedPartner = {
      id: 'p-internal',
      partner_name: 'BESCOM Grid',
      partner_code: 'BESCOM',
      is_active: true,
      extra_data: { exclude_from_unit_totals: true },
    };
    const includedMeter = { ...ACTIVE_METERS[0], id: 'm-inc', default_partner: PARTNER_1 };
    const excludedMeter = { ...ACTIVE_METERS[0], id: 'm-exc', meter_code: 'MTR-EXC', default_partner: excludedPartner };
    const rows = [
      {
        ...READINGS[0],
        id: 'r-inc',
        meter_id: 'm-inc',
        meter: includedMeter,
        tentative_partner: PARTNER_1,
        approved_partner: PARTNER_1,
        units_consumed: 400,
        status: 'approved',
      },
      {
        ...READINGS[0],
        id: 'r-exc',
        meter_id: 'm-exc',
        meter: excludedMeter,
        tentative_partner: excludedPartner,
        approved_partner: excludedPartner,
        units_consumed: 900,
        status: 'approved',
      },
    ];

    const kpi = computeNavigatorMetrics({ activeMeters: [includedMeter, excludedMeter], readings: rows });
    expect(kpi.totalApprovedUnits).toBe(400);

    const byHub = groupMetersByHub({ activeMeters: [includedMeter, excludedMeter], readings: rows });
    expect(byHub[0].approvedUnits).toBe(400);

    const byMonth = groupReadingsByMonth({ readings: rows, cycleMode: 'first_to_first' });
    expect(byMonth[0].approvedUnits).toBe(400);

    const byPartner = groupReadingsByPartner({
      activeMeters: [includedMeter, excludedMeter],
      readings: rows,
      partners: [PARTNER_1, excludedPartner],
    });
    const excGroup = byPartner.find((g) => g.partnerId === 'p-internal');
    expect(excGroup.approvedUnits).toBe(900);
    expect(excGroup.excludeFromUnitTotals).toBe(true);
  });
});

describe('bulk historical readings parser, import & batch undo', () => {
  beforeEach(() => {
    mockIsOfflineBypassEnv.mockReturnValue(false);
    clearBillingOfflineCaches();
  });

  it('normalizes YYYY-MM-DD and DD/MM/YYYY dates and rejects invalid calendar dates', () => {
    expect(normalizeImportDate('2026-11-30')).toBe('2026-11-30');
    expect(normalizeImportDate('30/11/2026')).toBe('2026-11-30');
    expect(normalizeImportDate('5-1-2026')).toBe('2026-01-05');
    expect(normalizeImportDate('31/02/2026')).toBeNull();
    expect(normalizeImportDate('not-a-date')).toBeNull();
  });

  it('parses multi-meter rows, falls back to default partner, chains preview units, and flags duplicates', () => {
    const meters = [
      { id: 'm1', hub_id: 'h1', meter_code: 'MTR01', unit: 'kWh', multiplier: 1, hub: HUB_A, default_partner: PARTNER_1 },
      { id: 'm2', hub_id: 'h1', meter_code: 'MTR02', unit: 'kVAh', multiplier: 2, hub: HUB_A, default_partner: PARTNER_1 },
    ];
    const pasted = [
      'meter_code,reading_date,reading_value,partner_code,notes',
      'MTR01,2026-10-31,1000,,Oct closing',
      'MTR01,30/11/2026,"1,250",BESCOM,Nov closing',
      'MTR02,2026-11-30,500,,Hub B',
      'MTR01,2026-11-30,1300,,Duplicate in paste',
      'MTR02,2026-10-31,450,,Already approved in DB',
    ].join('\n');

    const result = parseBulkHistoricalReadingsText(pasted, {
      meters,
      partners: [PARTNER_1, PARTNER_2],
      existingApprovedKeys: new Set(['m2|2026-10-31']),
      status: 'approved',
    });

    expect(result.validRows).toHaveLength(3);
    expect(result.errorCount).toBe(2);
    expect(result.uniqueMeterCount).toBe(2);

    const novMtr01 = result.validRows.find((r) => r.data.meter_code === 'MTR01' && r.data.reading_date === '2026-11-30');
    expect(novMtr01.data.preview_previous).toBe(1000);
    expect(novMtr01.data.preview_units).toBe(250);
    expect(novMtr01.data.partner_name).toBe('BESCOM');
  });

  it('imports historical readings as a tagged batch and cleanly undoes the entire batch', async () => {
    mockIsOfflineBypassEnv.mockReturnValue(true);
    const meters = await billingMeterReadingsService.listAllActiveMeters();
    const targetMeter = meters[0];

    const parsed = parseBulkHistoricalReadingsText(
      [
        'meter_code,reading_date,reading_value,partner_code,notes',
        `${targetMeter.meter_code},2026-09-30,10000,,Sep baseline`,
        `${targetMeter.meter_code},2026-10-31,10450,,Oct closing`,
      ].join('\n'),
      { meters, partners: [targetMeter.default_partner].filter(Boolean) }
    );

    expect(parsed.validRows).toHaveLength(2);

    const imported = await billingMeterReadingsService.bulkImportHistoricalReadings({
      validRows: parsed.validRows,
      batchLabel: 'Sep-Oct backfill',
      submittedBy: 'master-admin-1',
    });

    expect(imported.insertedCount).toBe(2);
    expect(imported.meterCount).toBe(1);
    const octRow = imported.rows.find((r) => r.reading_date === '2026-10-31');
    expect(octRow.previous_reading).toBe(10000);
    expect(octRow.units_consumed).toBe(450 * (targetMeter.multiplier || 1));

    const batches = await billingMeterReadingsService.listRecentImportBatches();
    expect(batches).toHaveLength(1);
    expect(batches[0].batchId).toBe(imported.batchId);
    expect(batches[0].rowCount).toBe(2);

    const undone = await billingMeterReadingsService.undoImportBatch(imported.batchId);
    expect(undone.deletedCount).toBe(2);

    const afterBatches = await billingMeterReadingsService.listRecentImportBatches();
    expect(afterBatches).toHaveLength(0);
  });

  it('rejects ambiguous bare meter_code across multiple hubs and resolves HUB_CODE:METER_CODE', () => {
    const parsed = parseBulkHistoricalReadingsText(
      [
        'MTR01,2026-11-30,1000',
        'BLR01:MTR01,2026-11-30,1000',
        'BLR02:MTR01,2026-11-30,2000',
      ].join('\n'),
      { meters: ACTIVE_METERS, partners: [PARTNER_1, PARTNER_2] }
    );

    expect(parsed.errorCount).toBe(1);
    expect(parsed.rows[0].errors[0]).toMatch(/Ambiguous meter/i);
    expect(parsed.validRows).toHaveLength(2);
    expect(parsed.validRows[0].data.meter_id).toBe('m1');
    expect(parsed.validRows[1].data.meter_id).toBe('m3');
  });

  it('recalculates later readings automatically when an earlier reading is imported afterwards or undone', async () => {
    mockIsOfflineBypassEnv.mockReturnValue(true);
    const meters = await billingMeterReadingsService.listAllActiveMeters();
    // Pick a meter with no seeded readings (or use dates well before any seed)
    const targetMeter = meters[0];
    const partners = [targetMeter.default_partner].filter(Boolean);
    const mult = targetMeter.multiplier || 1;

    // 1. Import future reading FIRST (2025-12-01 = 1200) -> no predecessor yet
    const futureParsed = parseBulkHistoricalReadingsText(
      `${targetMeter.meter_code},2025-12-01,1200,,Dec 1 reading`,
      { meters, partners }
    );
    const futureBatch = await billingMeterReadingsService.bulkImportHistoricalReadings({
      validRows: futureParsed.validRows,
      batchLabel: 'Future first',
      submittedBy: 'master-admin-1',
    });

    let history = await billingMeterReadingsService.listMeterHistory(targetMeter.id);
    let decRow = history.find((r) => r.reading_date === '2025-12-01');
    expect(decRow.previous_reading).toBeNull();
    expect(decRow.units_consumed).toBeNull();

    // 2. Import past reading SECOND (2025-11-01 = 1000) -> Dec 1 must auto-recalculate to 200 * mult
    const pastParsed = parseBulkHistoricalReadingsText(
      `${targetMeter.meter_code},2025-11-01,1000,,Nov 1 reading`,
      { meters, partners }
    );
    const pastBatch = await billingMeterReadingsService.bulkImportHistoricalReadings({
      validRows: pastParsed.validRows,
      batchLabel: 'Past second',
      submittedBy: 'master-admin-1',
    });

    history = await billingMeterReadingsService.listMeterHistory(targetMeter.id);
    decRow = history.find((r) => r.reading_date === '2025-12-01');
    expect(decRow.previous_reading).toBe(1000);
    expect(decRow.units_consumed).toBe(200 * mult);

    // 3. Undo the past batch -> Dec 1 must auto-recalculate back to null
    await billingMeterReadingsService.undoImportBatch(pastBatch.batchId);
    history = await billingMeterReadingsService.listMeterHistory(targetMeter.id);
    decRow = history.find((r) => r.reading_date === '2025-12-01');
    expect(decRow.previous_reading).toBeNull();
    expect(decRow.units_consumed).toBeNull();

    // Cleanup future batch
    await billingMeterReadingsService.undoImportBatch(futureBatch.batchId);
  });

  it('chains accurately when the prior reading is 0 (e.g. Nov 1 = 0 -> Dec 1 = 450)', async () => {
    mockIsOfflineBypassEnv.mockReturnValue(true);
    const meters = await billingMeterReadingsService.listAllActiveMeters();
    const targetMeter = meters[0];
    const partners = [targetMeter.default_partner].filter(Boolean);
    const mult = targetMeter.multiplier || 1;

    const parsed = parseBulkHistoricalReadingsText(
      [
        `${targetMeter.meter_code},2025-11-01,0,,Nov 1 zero opening`,
        `${targetMeter.meter_code},2025-12-01,450,,Dec 1 closing`,
      ].join('\n'),
      { meters, partners }
    );
    expect(parsed.validRows).toHaveLength(2);

    const batch = await billingMeterReadingsService.bulkImportHistoricalReadings({
      validRows: parsed.validRows,
      batchLabel: 'Zero opening test',
      submittedBy: 'master-admin-1',
    });

    const history = await billingMeterReadingsService.listMeterHistory(targetMeter.id);
    const decRow = history.find((r) => r.reading_date === '2025-12-01');
    expect(decRow.previous_reading).toBe(0);
    expect(decRow.units_consumed).toBe(450 * mult);

    await billingMeterReadingsService.undoImportBatch(batch.batchId);
  });

  it('sets units_consumed to null on is_meter_reset rows and computes normal deltas on subsequent rows', async () => {
    mockIsOfflineBypassEnv.mockReturnValue(true);
    const meters = await billingMeterReadingsService.listAllActiveMeters();
    const targetMeter = meters[0];
    const mult = targetMeter.multiplier || 1;

    setOfflineReadingsRaw([
      {
        id: 'r-pre',
        hub_id: targetMeter.hub_id,
        meter_id: targetMeter.id,
        reading_date: '2025-09-01',
        entry_type: 'standard',
        submitted_reading: 1000,
        approved_reading: 1000,
        previous_reading: null,
        units_consumed: null,
        is_meter_reset: false,
        anomaly_flags: [],
        status: 'approved',
        submitted_at: '2025-09-01T10:00:00Z',
        created_at: '2025-09-01T10:00:00Z',
      },
      {
        id: 'r-reset',
        hub_id: targetMeter.hub_id,
        meter_id: targetMeter.id,
        reading_date: '2025-10-01',
        entry_type: 'standard',
        submitted_reading: 150,
        approved_reading: 150,
        previous_reading: 1000,
        units_consumed: 150, // Stale incorrect value that must be cleared to null
        is_meter_reset: true,
        anomaly_flags: ['meter_reset'],
        status: 'approved',
        submitted_at: '2025-10-01T10:00:00Z',
        created_at: '2025-10-01T10:00:00Z',
      },
      {
        id: 'r-after',
        hub_id: targetMeter.hub_id,
        meter_id: targetMeter.id,
        reading_date: '2025-11-01',
        entry_type: 'standard',
        submitted_reading: 400,
        approved_reading: 400,
        previous_reading: null,
        units_consumed: null,
        is_meter_reset: false,
        anomaly_flags: [],
        status: 'approved',
        submitted_at: '2025-11-01T10:00:00Z',
        created_at: '2025-11-01T10:00:00Z',
      },
    ]);

    const res = await billingMeterReadingsService.recalculateMeterChain([targetMeter.id]);
    expect(res.updatedCount).toBe(2);

    const rows = getOfflineReadingsRaw();
    const resetRow = rows.find((r) => r.id === 'r-reset');
    const afterRow = rows.find((r) => r.id === 'r-after');

    expect(resetRow.previous_reading).toBe(1000);
    expect(resetRow.units_consumed).toBeNull();
    expect(afterRow.previous_reading).toBe(150);
    expect(afterRow.units_consumed).toBe(250 * mult);
  });

  it('chunks online recalculateMeterChain updates in batches of 25', async () => {
    mockIsOfflineBypassEnv.mockReturnValue(false);
    vi.clearAllMocks();

    const onlineRows = Array.from({ length: 28 }, (_, i) => ({
      id: `r-${i}`,
      meter_id: 'm1',
      reading_date: `2025-01-${String(i + 1).padStart(2, '0')}`,
      submitted_at: `2025-01-${String(i + 1).padStart(2, '0')}T10:00:00Z`,
      created_at: `2025-01-${String(i + 1).padStart(2, '0')}T10:00:00Z`,
      entry_type: 'standard',
      submitted_reading: (i + 1) * 100,
      approved_reading: (i + 1) * 100,
      previous_reading: null,
      units_consumed: null,
      is_meter_reset: false,
      anomaly_flags: [],
      accepted_anomaly_flags: [],
      status: 'approved',
    }));

    let inFlight = 0;
    let maxInFlight = 0;
    const updatedIds = [];

    supabase.from.mockImplementation((table) => {
      if (table === 'billing_hub_meters') {
        return {
          select: vi.fn().mockReturnThis(),
          in: vi.fn(async () => ({ data: [{ id: 'm1', multiplier: 1 }], error: null })),
        };
      }
      return {
        select: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        not: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn(async () => ({ data: onlineRows, error: null })),
        update: vi.fn(() => ({
          eq: vi.fn(async (_col, id) => {
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            await Promise.resolve();
            inFlight -= 1;
            updatedIds.push(id);
            return { error: null };
          }),
        })),
      };
    });

    const result = await billingMeterReadingsService.recalculateMeterChain(['m1']);
    expect(result.updatedCount).toBe(27);
    expect(updatedIds).toHaveLength(27);
    expect(maxInFlight).toBeLessThanOrEqual(25);
  });

  it('syncs meter_reset in computeDeltaFlags with isMeterReset and respects acceptedFlags', () => {
    expect(computeDeltaFlags(['meter_reset'], 165, 13.8, false, [])).toEqual([]);
    expect(computeDeltaFlags(['lower_than_previous'], 10, 165, true, [])).toEqual(['meter_reset']);
    expect(computeDeltaFlags([], 10, 10, true, [])).toEqual(['meter_reset']);
    expect(computeDeltaFlags(['meter_reset'], 10, 165, true, ['meter_reset'])).toEqual([]);
  });
});
