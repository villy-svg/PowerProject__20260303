import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('browser-image-compression', () => ({
  default: vi.fn(async (file) => file),
}));

let mockOffline = true;
let mockIsNative = false;

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => mockIsNative,
  },
}));

const mockCapShare = vi.fn();
vi.mock('@capacitor/share', () => ({
  Share: {
    share: (...args) => mockCapShare(...args),
  },
}));

const mockFsWriteFile = vi.fn();
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    writeFile: (...args) => mockFsWriteFile(...args),
  },
  Directory: { Cache: 'CACHE' },
}));

vi.mock('../core/offlineSnapshotService', () => ({
  isOfflineBypassEnv: () => mockOffline,
}));

const mockSupabaseFrom = vi.fn();
const mockSupabaseStorageFrom = vi.fn();

vi.mock('../core/supabaseClient', () => ({
  supabase: {
    from: (...args) => mockSupabaseFrom(...args),
    storage: { from: (...args) => mockSupabaseStorageFrom(...args) },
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
import { getOfflineReadingsRaw, setOfflineReadingsRaw } from './billingOfflineStore';

describe('billingMeterCaptureService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOffline = true;
    mockIsNative = false;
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
    expect(reset.unitsConsumed).toBeNull();
    expect(reset.anomalyFlags).toContain('meter_reset');

    const resetHigher = evaluateReadingSanity({
      readingValue: 1500,
      previousReading: 1200,
      isMeterReset: true,
      readingDate: '2027-01-01',
      todayIST: '2027-01-01',
    });
    expect(resetHigher.unitsConsumed).toBeNull();
    expect(resetHigher.anomalyFlags).toEqual(['meter_reset']);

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

  it('uses native Capacitor Share + Filesystem Cache with photo + caption on Android/iOS APK', async () => {
    mockIsNative = true;
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    mockFsWriteFile.mockResolvedValueOnce({ uri: 'file:///data/user/0/in.powerproject.app/cache/meter-reading-share.jpg' });
    mockCapShare.mockResolvedValueOnce({});

    const photoFile = new File(['img-bytes'], 'meter.jpg', { type: 'image/jpeg' });
    const res = await shareCaptureToWhatsapp({ caption: 'METER READING #ECT', photoFile });

    expect(writeText).toHaveBeenCalledWith('METER READING #ECT');
    expect(mockFsWriteFile).toHaveBeenCalledWith(
      expect.objectContaining({
        path: 'meter-reading-share.jpg',
        directory: 'CACHE',
      })
    );
    expect(mockCapShare).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'METER READING #ECT',
        files: ['file:///data/user/0/in.powerproject.app/cache/meter-reading-share.jpg'],
      })
    );
    expect(res).toEqual({ shared: true, method: 'native_files', clipboardCopied: true });
  });

  it('falls back to wa.me deep link on older APKs when @capacitor/share is unimplemented', async () => {
    mockIsNative = true;
    const writeText = vi.fn(async () => {});
    const openSpy = vi.spyOn(window, 'open').mockReturnValue({});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    mockFsWriteFile.mockRejectedValueOnce(new Error('UNIMPLEMENTED'));
    mockCapShare.mockRejectedValueOnce(new Error('"Share" plugin is not implemented on android'));

    const photoFile = new File(['img-bytes'], 'meter.jpg', { type: 'image/jpeg' });
    const res = await shareCaptureToWhatsapp({ caption: 'METER READING #OLD', photoFile });

    expect(openSpy).toHaveBeenCalledWith(
      'https://wa.me/?text=METER%20READING%20%23OLD',
      '_blank',
      'noopener,noreferrer'
    );
    expect(res).toEqual({ shared: true, method: 'whatsapp_deeplink', clipboardCopied: true });
    openSpy.mockRestore();
  });

  it('returns cancelled without opening wa.me when user dismisses native share sheet', async () => {
    mockIsNative = true;
    const writeText = vi.fn(async () => {});
    const openSpy = vi.spyOn(window, 'open').mockReturnValue({});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    mockFsWriteFile.mockResolvedValueOnce({ uri: 'file:///cache/meter-reading-share.jpg' });
    mockCapShare.mockRejectedValueOnce(new Error('Share canceled'));

    const photoFile = new File(['img-bytes'], 'meter.jpg', { type: 'image/jpeg' });
    const res = await shareCaptureToWhatsapp({ caption: 'METER READING #CANCEL', photoFile });

    expect(openSpy).not.toHaveBeenCalled();
    expect(res).toEqual({ shared: false, method: 'cancelled', clipboardCopied: true });
    openSpy.mockRestore();
  });

  it('retries web text-only share if web file share rejects, and falls back to wa.me if navigator.share is missing', async () => {
    const writeText = vi.fn(async () => {});
    const share = vi
      .fn()
      .mockRejectedValueOnce(new Error('File share blocked'))
      .mockResolvedValueOnce(undefined);
    const canShare = vi.fn(() => true);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true });

    const photoFile = new File(['img'], 'meter.jpg', { type: 'image/jpeg' });
    const retryRes = await shareCaptureToWhatsapp({ caption: 'METER READING #RETRY', photoFile });
    expect(share).toHaveBeenCalledTimes(2);
    expect(retryRes).toEqual({ shared: true, method: 'native_text', clipboardCopied: true });

    // Now simulate browser without navigator.share
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    const openSpy = vi.spyOn(window, 'open').mockReturnValue({});
    const fallbackRes = await shareCaptureToWhatsapp({ caption: 'METER READING #WEB', photoFile });
    expect(openSpy).toHaveBeenCalledWith(
      'https://wa.me/?text=METER%20READING%20%23WEB',
      '_blank',
      'noopener,noreferrer'
    );
    expect(fallbackRes).toEqual({ shared: true, method: 'whatsapp_deeplink', clipboardCopied: true });
    openSpy.mockRestore();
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
    expect(faulty.reading.anomaly_flags).toEqual(['unable_to_read']);
    expect(getOfflineReadingsRaw().some((r) => r.id === faulty.reading.id)).toBe(true);

    const unlisted = await billingMeterCaptureService.submitOperatorReading({
      hub,
      partner,
      unlistedMeterNumber: 'NEW-999',
      readingDate: getTodayDateIST(),
      entryType: 'unlisted_meter_flag',
      readingValue: '120',
      photoFile,
      submittedBy: 'user-1',
    });
    expect(unlisted.reading.entry_type).toBe('unlisted_meter_flag');
    expect(unlisted.reading.anomaly_flags).toEqual(['unlisted_meter_flag']);
  });

  it('sorts offline workspace readings newest-first when computing previousByMeterId', async () => {
    setOfflineReadingsRaw([
      {
        id: 'rdg-older',
        hub_id: 'offline-hub-ect',
        meter_id: 'offline-meter-1',
        reading_date: '2026-11-01',
        submitted_reading: 1000,
        approved_reading: 1000,
        units_consumed: 100,
        status: 'approved',
        submitted_at: '2026-11-01T08:00:00Z',
        created_at: '2026-11-01T08:00:00Z',
      },
      {
        id: 'rdg-newer',
        hub_id: 'offline-hub-ect',
        meter_id: 'offline-meter-1',
        reading_date: '2026-12-01',
        submitted_reading: 1450,
        approved_reading: 1450,
        units_consumed: 450,
        status: 'approved',
        submitted_at: '2026-12-01T09:00:00Z',
        created_at: '2026-12-01T09:00:00Z',
      },
    ]);

    const { previousByMeterId } = await billingMeterCaptureService.loadHubCaptureWorkspace({
      hubId: 'offline-hub-ect',
      readingDate: '2026-12-15',
    });

    expect(previousByMeterId.get('offline-meter-1')).toEqual({
      value: 1450,
      readingDate: '2026-12-01',
      unitsConsumed: 450,
    });
  });

  it('throws when the online pre-insert approved check returns a Supabase error', async () => {
    mockOffline = false;
    mockSupabaseStorageFrom.mockReturnValue({
      upload: vi.fn(async () => ({ error: null })),
    });
    mockSupabaseFrom.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      limit: vi.fn(async () => ({ data: null, error: { message: 'DB connection failed' } })),
    });

    const photoFile = new File(['abc'], 'meter.jpg', { type: 'image/jpeg' });
    await expect(
      billingMeterCaptureService.submitOperatorReading({
        hub: { id: 'h1', hub_code: 'ECT', name: 'Electronic City' },
        meter: { id: 'm1', meter_code: 'M1', serial_number: 'SN1', meter_label: 'Bay 1', unit: 'kWh', multiplier: 1 },
        partner: { id: 'p1', partner_code: 'INF', partner_name: 'Indofast', whatsapp_tag: '#Indofast' },
        readingDate: getTodayDateIST(),
        entryType: 'standard',
        readingValue: '500',
        previousReading: 400,
        photoFile,
        submittedBy: 'user-1',
      })
    ).rejects.toThrow('DB connection failed');
  });
});
