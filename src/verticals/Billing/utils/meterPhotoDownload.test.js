import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildMeterPhotoFilename, downloadMeterPhotoAsJpg } from './meterPhotoDownload';

describe('meterPhotoDownload', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('builds YYMM_MeterLabel_MeterNumber.jpg and maps 1st-of-month readings to the previous billing month (2027-01-01 -> 2612)', () => {
    const janFirstReading = {
      reading_date: '2027-01-01',
      meter: { meter_label: 'BSM_01', meter_code: 'MTR_HDI_01', serial_number: '26179520' },
      tentative_partner: { partner_code: 'BSM', partner_name: 'Battery Smart' },
    };

    expect(buildMeterPhotoFilename({ reading: janFirstReading })).toBe('2612_BSM_01_26179520.jpg');
    expect(buildMeterPhotoFilename({ reading: janFirstReading, photoIndex: 1 })).toBe(
      '2612_BSM_01_26179520_2.jpg'
    );

    const janSecondReading = {
      reading_date: '2027-01-02',
      meter: { meter_label: 'EXE_01', meter_code: 'MTR02', serial_number: 'SN-990112' },
    };
    expect(buildMeterPhotoFilename({ reading: janSecondReading })).toBe('2701_EXE_01_SN-990112.jpg');
  });

  it('falls back to meter_code when meter_label is absent and handles unlisted meters', () => {
    const unlistedReading = {
      reading_date: '2026-12-01',
      extra_data: { unlisted_meter_number: '26179520' },
    };
    expect(buildMeterPhotoFilename({ reading: unlistedReading })).toBe('2611_UNLISTED_26179520.jpg');

    const codeOnlyMeter = { meter_code: 'MTR09', serial_number: '887766' };
    expect(
      buildMeterPhotoFilename({
        reading: { reading_date: '2026-12-15' },
        meter: codeOnlyMeter,
      })
    ).toBe('2612_MTR09_887766.jpg');
  });

  it('downloads an existing JPEG blob directly with the canonical .jpg filename', async () => {
    const jpegBlob = new Blob(['fake-jpg'], { type: 'image/jpeg' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => jpegBlob })));

    const createObjectURL = vi.fn(() => 'blob:meter-jpg');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const filename = await downloadMeterPhotoAsJpg({
      url: 'https://example.test/photo.jpg',
      reading: {
        reading_date: '2027-01-01',
        meter: { meter_label: 'EXE_01', meter_code: 'MTR01', serial_number: '998877' },
      },
    });

    expect(filename).toBe('2612_EXE_01_998877.jpg');
    expect(createObjectURL).toHaveBeenCalledWith(jpegBlob);
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it('falls back to direct anchor download when fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('CORS blocked');
    }));
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const filename = await downloadMeterPhotoAsJpg({
      url: 'https://example.test/photo.webp',
      reading: {
        reading_date: '2026-12-23',
        meter: { meter_label: 'BSM_01', meter_code: 'MTR01', serial_number: '998877' },
      },
    });

    expect(filename).toBe('2612_BSM_01_998877.jpg');
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });
});
