import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildMeterPhotoFilename, downloadMeterPhotoAsJpg } from './meterPhotoDownload';

describe('meterPhotoDownload', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('builds YYMM_PartnerCode_MeterCode_MeterNumber.jpg from reading, meter, and partner', () => {
    const reading = {
      reading_date: '2026-12-06',
      meter: { meter_code: 'MTR_HDI_01', serial_number: 'SN-990112' },
      tentative_partner: { partner_code: 'KAZAM', partner_name: 'Kazam EV' },
    };

    expect(buildMeterPhotoFilename({ reading })).toBe('2612_KAZAM_MTR-HDI-01_SN-990112.jpg');
    expect(buildMeterPhotoFilename({ reading, photoIndex: 1 })).toBe(
      '2612_KAZAM_MTR-HDI-01_SN-990112_2.jpg'
    );
  });

  it('prefers approved_partner and explicit meter/partner overrides, and handles unlisted meters', () => {
    const reading = {
      reading_date: '2027-01-15',
      tentative_partner: { partner_code: 'BLU' },
      approved_partner: { partner_code: 'INF' },
      extra_data: { unlisted_meter_number: '26179520' },
    };

    expect(buildMeterPhotoFilename({ reading })).toBe('2701_INF_UNLISTED_26179520.jpg');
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
        reading_date: '2026-12-23',
        meter: { meter_code: 'MTR01', serial_number: '998877' },
        tentative_partner: { partner_code: 'BLU' },
      },
    });

    expect(filename).toBe('2612_BLU_MTR01_998877.jpg');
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
        meter: { meter_code: 'MTR01', serial_number: '998877' },
        tentative_partner: { partner_code: 'BLU' },
      },
    });

    expect(filename).toBe('2612_BLU_MTR01_998877.jpg');
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });
});
