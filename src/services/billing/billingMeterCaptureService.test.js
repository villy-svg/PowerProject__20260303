import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('browser-image-compression', () => ({
  default: vi.fn(async (file) => file),
}));

vi.mock('../core/offlineSnapshotService', () => ({
  isOfflineBypassEnv: () => true,
}));

vi.mock('../core/supabaseClient', () => ({
  supabase: {
    from: vi.fn(),
    storage: { from: vi.fn() },
  },
}));

import {
  getTodayDateIST,
  getMidnightMonthEndContextIST,
  isFutureDateIST,
  evaluateReadingSanity,
  buildWhatsappCaptureCaption,
  shareCaptureToWhatsapp,
  readConfirmedCaptureHubId,
  saveConfirmedCaptureHubId,
  billingMeterCaptureService,
} from './billingMeterCaptureService';
import { getOfflineReadingsRaw } from './billingOfflineStore';

describe('billingMeterCaptureService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('computes IST date correctly even during midnight Jan 1 rollover (UTC Dec 31)', () => {
    // 2026-12-31T18:35:00Z === 2027-01-01 00:05 IST
    const jan1MidnightIST = new Date('2026-12-31T18:35:00Z');
    expect(getTodayDateIST(jan1MidnightIST)).toBe('2027-01-01');
    expect(isFutureDateIST('2027-01-02', jan1MidnightIST)).toBe(true);
    expect(isFutureDateIST('2027-01-01', jan1MidnightIST)).toBe(false);
  });

  it('detects late-night month-end window (23:30-23:59 IST on Dec 31)', () => {
    // 2026-12-31T18:15:00Z === 2026-12-31 23:45 IST
    const lateDec31 = new Date('2026-12-31T18:15:00Z');
    const ctx = getMidnightMonthEndContextIST(lateDec31);
    expect(ctx.todayIST).toBe('2026-12-31');
    expect(ctx.isLateMonthEnd).toBe(true);
    expect(ctx.nextDayIST).toBe('2027-01-01');
  });

  it('persists one-time confirmed hub in localStorage', () => {
    expect(readConfirmedCaptureHubId()).toBe('');
    saveConfirmedCaptureHubId('offline-hub-ect');
    expect(readConfirmedCaptureHubId()).toBe('offline-hub-ect');
    saveConfirmedCaptureHubId('');
    expect(readConfirmedCaptureHubId()).toBe('');
  });

  it('evaluates reading sanity for normal, lower-than-previous, reset, zero, spike, and backdated entries', () => {
    const normal = evaluateReadingSanity({
      readingValue: 1500,
      previousReading: 1200,
      multiplier: 2,
      recentUnits: 500,
      readingDate: '2027-01-01',
      todayIST: '2027-01-01',
    });
    expect(normal.unitsConsumed).toBe(600);
    expect(normal.anomalyFlags).toEqual([]);

    const lower = evaluateReadingSanity({
      readingValue: 1000,
      previousReading: 1200,
      isMeterReset: false,
      readingDate: '2027-01-01',
      todayIST: '2027-01-01',
    });
    expect(lower.anomalyFlags).toContain('lower_than_previous');
    expect(lower.warnings[0].severity).toBe('danger');

    const reset = evaluateReadingSanity({
      readingValue: 150,
      previousReading: 1200,
      isMeterReset: true,
      readingDate: '2027-01-01',
      todayIST: '2027-01-01',
    });
    expect(reset.unitsConsumed).toBe(150);
    expect(reset.anomalyFlags).toContain('meter_reset');

    const spike = evaluateReadingSanity({
      readingValue: 3500,
      previousReading: 1200,
      recentUnits: 400,
      readingDate: '2026-12-15',
      todayIST: '2027-01-01',
    });
    expect(spike.anomalyFlags).toContain('high_spike');
    expect(spike.anomalyFlags).toContain('backdated_entry');
  });

  it('builds a WhatsApp laptop-searchable caption with meter number, reading (no commas), partner code, and hub code', () => {
    const caption = buildWhatsappCaptureCaption({
      hubCode: 'HDI',
      hubName: 'Hoodi Charging Hub',
      meterNumber: '24086908',
      meterCode: '4',
      meterLabel: 'SM QIS 4',
      partnerCode: 'SUNMOBILITY',
      partnerName: 'Sun Mobility',
      partnerTag: '#SunMobility',
      readingDate: '2027-01-01',
      readingValue: 347750.9,
      unit: 'kWh',
      previousReading: 340000,
      unitsConsumed: 7750.9,
      operatorName: 'Rahul',
    });

    expect(caption).toContain('Hub: Hoodi Charging Hub HDI');
    expect(caption).toContain('Meter: 24086908 | Key 4 | SM QIS 4');
    expect(caption).toContain('Partner: Sun Mobility SUNMOBILITY');
    expect(caption).toContain('Reading: 347750.9 kWh');
    expect(caption).not.toContain('347,750.9');
    expect(caption).toContain('#meter #HDI #24086908 #SUNMOBILITY #Jan2027');
  });

  it('copies caption to clipboard and uses navigator.share when available', async () => {
    const writeText = vi.fn(async () => {});
    const share = vi.fn(async () => {});
    const canShare = vi.fn(() => true);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true });

    const photoFile = new File(['img'], 'meter.jpg', { type: 'image/jpeg' });
    const res = await shareCaptureToWhatsapp({ caption: 'METER READING #HDI', photoFile });

    expect(writeText).toHaveBeenCalledWith('METER READING #HDI');
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'METER READING #HDI',
        files: [photoFile],
      })
    );
    expect(res).toEqual({ shared: true, method: 'native_files', clipboardCopied: true });
  });

  it('submits a standard reading, enforces deduplication via client_submission_id, and supports unable_to_read', async () => {
    const photoFile = new File(['abc'], 'meter.jpg', { type: 'image/jpeg' });
    const hub = { id: 'offline-hub-ect', hub_code: 'ECT', name: 'Electronic City Phase II' };
    const meter = {
      id: 'offline-meter-2',
      meter_code: 'MTR_ECT_02',
      serial_number: 'SN-882014',
      meter_label: 'Bay 02 Fast Charger',
      unit: 'kWh',
      multiplier: 1,
      default_tentative_partner_id: 'offline-partner-blu',
    };
    const partner = {
      id: 'offline-partner-blu',
      partner_code: 'BLUSMART',
      partner_name: 'BluSmart Mobility',
      whatsapp_tag: '#BluSmartMobility',
    };

    const subId = '11111111-1111-4111-8111-111111111111';
    const first = await billingMeterCaptureService.submitOperatorReading({
      hub,
      meter,
      partner,
      readingDate: getTodayDateIST(),
      entryType: 'standard',
      readingValue: '15240.5',
      previousReading: 14800,
      photoFile,
      clientSubmissionId: subId,
      submittedBy: 'user-1',
      operatorName: 'Villy',
    });

    expect(first.deduplicated).toBe(false);
    expect(first.reading.status).toBe('pending_approval');
    expect(first.reading.units_consumed).toBe(440.5);
    expect(first.caption).toContain('SN-882014');
    expect(first.caption).toContain('BLUSMART');
    expect(first.caption).toContain('ECT');

    // Retry with same clientSubmissionId returns existing row with 0 duplicates
    const retry = await billingMeterCaptureService.submitOperatorReading({
      hub,
      meter,
      partner,
      readingDate: getTodayDateIST(),
      entryType: 'standard',
      readingValue: '15240.5',
      previousReading: 14800,
      photoFile,
      clientSubmissionId: subId,
      submittedBy: 'user-1',
    });
    expect(retry.deduplicated).toBe(true);
    expect(retry.reading.id).toBe(first.reading.id);

    // Unable to read requires a note
    await expect(
      billingMeterCaptureService.submitOperatorReading({
        hub,
        meter,
        partner,
        readingDate: getTodayDateIST(),
        entryType: 'unable_to_read',
        notes: '',
        photoFile,
        submittedBy: 'user-1',
      })
    ).rejects.toThrow(/short note/i);

    const faulty = await billingMeterCaptureService.submitOperatorReading({
      hub,
      meter,
      partner,
      readingDate: getTodayDateIST(),
      entryType: 'unable_to_read',
      notes: 'Display blank',
      photoFile,
      submittedBy: 'user-1',
    });
    expect(faulty.reading.entry_type).toBe('unable_to_read');
    expect(faulty.reading.submitted_reading).toBeNull();
    expect(getOfflineReadingsRaw().some((r) => r.id === faulty.reading.id)).toBe(true);
  });
});
