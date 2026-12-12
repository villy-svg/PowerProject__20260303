import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  normalizeMeterCode,
  parseBulkMetersText,
  billingMeterService,
} from './billingMeterService';

vi.mock('../core/supabaseClient', () => ({
  supabase: {
    from: vi.fn(),
  },
}));

describe('billingMeterService helpers & validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('normalizes meter codes to trimmed uppercase', () => {
    expect(normalizeMeterCode(' mtr 01 ')).toBe('MTR_01');
    expect(normalizeMeterCode('chg04')).toBe('CHG04');
  });

  it('parses CSV and TSV pastes, skips header, maps partner codes, and flags duplicates/errors', () => {
    const partnerByCodeMap = new Map([
      ['BLUSMART', { id: 'p1', partner_name: 'BluSmart Mobility' }],
    ]);

    const input = [
      'meter_code,serial_number,meter_label,meter_group,default_partner_code,unit,multiplier',
      'mtr01,SN-01,Bay 01 Charger,Zone A,BLUSMART,kWh,1',
      'MTR02\tSN-02\tBay 02 Charger\tZone A\t\tkVAh\t1.5',
      'MTR01,SN-03,Duplicate Code,Zone B,,,1',
      'MTR03,SN-99,Existing Serial,Zone B,,,1',
      'MTR04,SN-04,Bad Partner,Zone B,UNKNOWN_P,,1',
      'MTR05,SN-05,Bad Mult,Zone B,,kWh,0',
    ].join('\n');

    const result = parseBulkMetersText(input, {
      existingActiveCodes: ['EXISTING01'],
      existingSerials: ['SN-99'],
      partnerByCodeMap,
    });

    expect(result.rows).toHaveLength(6);
    expect(result.validRows).toHaveLength(2);
    expect(result.errorCount).toBe(4);

    expect(result.validRows[0].data).toEqual({
      meter_code: 'MTR01',
      serial_number: 'SN-01',
      meter_label: 'Bay 01 Charger',
      meter_group: 'Zone A',
      default_tentative_partner_id: 'p1',
      unit: 'kWh',
      multiplier: 1,
    });
    expect(result.validRows[1].data).toEqual({
      meter_code: 'MTR02',
      serial_number: 'SN-02',
      meter_label: 'Bay 02 Charger',
      meter_group: 'Zone A',
      default_tentative_partner_id: null,
      unit: 'kVAh',
      multiplier: 1.5,
    });

    expect(result.rows[2].errors[0]).toMatch(/Duplicate code/);
    expect(result.rows[3].errors[0]).toMatch(/already exists/);
    expect(result.rows[4].errors[0]).toMatch(/Unknown partner code/);
    expect(result.rows[5].errors[0]).toMatch(/Multiplier/);
  });

  it('blocks moving or sparing a permanently spoilt_retired meter and requires reason on retire', async () => {
    const retiredMeter = { id: 'm1', status: 'spoilt_retired', hub_id: 'h1' };

    await expect(
      billingMeterService.moveMeter({ meter: retiredMeter, toHubId: 'h2' })
    ).rejects.toThrow(/permanently retired/i);

    await expect(
      billingMeterService.moveToSparePool({ meter: retiredMeter })
    ).rejects.toThrow(/permanently retired/i);

    await expect(
      billingMeterService.retireSpoiltMeter({ meter: { id: 'm2', status: 'active' }, retiredReason: '   ' })
    ).rejects.toThrow(/mandatory retirement reason/i);
  });
});
