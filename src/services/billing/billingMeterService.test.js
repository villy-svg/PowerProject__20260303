import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  normalizeMeterCode,
  normalizeMappedMachines,
  getMappedMachines,
  getParentMeterId,
  isSubMeter,
  buildParentMeterOptions,
  parseBulkMetersText,
  billingMeterService,
} from './billingMeterService';

import {
  clearBillingOfflineCaches,
  getOfflineMetersRaw,
  setOfflineMetersRaw,
} from './billingOfflineStore';
import { supabase } from '../core/supabaseClient';

let mockOffline = false;

vi.mock('../core/offlineSnapshotService', () => ({
  isOfflineBypassEnv: () => mockOffline,
}));

vi.mock('../core/supabaseClient', () => ({
  supabase: {
    from: vi.fn(),
  },
}));

describe('billingMeterService helpers & validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOffline = false;
    clearBillingOfflineCaches();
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
      defaultHub: { id: 'h1', hub_code: 'BLR01' },
      partnerByCodeMap,
    });

    expect(result.rows).toHaveLength(6);
    expect(result.validRows).toHaveLength(2);
    expect(result.errorCount).toBe(4);

    expect(result.validRows[0].data).toEqual({
      hub_id: 'h1',
      meter_code: 'MTR01',
      serial_number: 'SN-01',
      meter_label: 'Bay 01 Charger',
      meter_group: 'Zone A',
      default_tentative_partner_id: 'p1',
      unit: 'kWh',
      multiplier: 1,
      mapped_machines: [],
    });
    expect(result.validRows[1].data).toEqual({
      hub_id: 'h1',
      meter_code: 'MTR02',
      serial_number: 'SN-02',
      meter_label: 'Bay 02 Charger',
      meter_group: 'Zone A',
      default_tentative_partner_id: null,
      unit: 'kVAh',
      multiplier: 1.5,
      mapped_machines: [],
    });

    expect(result.rows[2].errors[0]).toMatch(/Duplicate code/);
    expect(result.rows[3].errors[0]).toMatch(/already exists/);
    expect(result.rows[4].errors[0]).toMatch(/Unknown partner code/);
    expect(result.rows[5].errors[0]).toMatch(/Multiplier/);
  });

  it('supports multi-hub bulk paste by Partner with hub_code column and defaultPartner fallback', () => {
    const hubByCodeMap = new Map([
      ['ECT', { id: 'h1', hub_code: 'ECT', name: 'Electronic City' }],
      ['HDI', { id: 'h2', hub_code: 'HDI', name: 'Hoodi' }],
    ]);
    const defaultPartner = { id: 'p-inf', partner_code: 'INF', partner_name: 'Indofast Energy' };

    const input = [
      'hub_code,meter_code,serial_number,meter_label,meter_group,default_partner_code,unit,multiplier',
      'ECT,MTR01,SN-101,Bay 01,Zone A,,kWh,1',
      'HDI,MTR01,SN-102,Bay 01,Zone B,,kWh,1',
      'BADHUB,MTR03,SN-103,Unknown Hub,Zone C,,kWh,1',
    ].join('\n');

    const result = parseBulkMetersText(input, {
      hubByCodeMap,
      defaultPartner,
    });

    expect(result.hasHubColumn).toBe(true);
    expect(result.validRows).toHaveLength(2);
    expect(result.errorCount).toBe(1);
    expect(result.validRows[0].data.hub_id).toBe('h1');
    expect(result.validRows[1].data.hub_id).toBe('h2');
    expect(result.validRows[0].data.default_tentative_partner_id).toBe('p-inf');
    expect(result.validRows[1].data.default_tentative_partner_id).toBe('p-inf');
    expect(result.rows[2].errors[0]).toMatch(/Unknown hub code/);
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

  it('normalizes and deduplicates mapped_machines and parses them from bulk meter paste', () => {
    expect(normalizeMappedMachines(' CHG-01, chg-01 | CHG-02 ; SWAP-03 ')).toEqual([
      'CHG-01',
      'CHG-02',
      'SWAP-03',
    ]);
    expect(getMappedMachines({ extra_data: { mapped_machines: ['CHG-01', 'CHG-02'] } })).toEqual([
      'CHG-01',
      'CHG-02',
    ]);

    const parsed = parseBulkMetersText(
      [
        'meter_code,serial_number,meter_label,meter_group,default_partner_code,unit,multiplier,mapped_machines',
        'MTR10,SN-10,Multi Charger,Zone A,,kWh,1,CHG-01 | CHG-02 | CHG-03',
      ].join('\n'),
      { defaultHub: { id: 'h1', hub_code: 'BLR01' } }
    );
    expect(parsed.validRows).toHaveLength(1);
    expect(parsed.validRows[0].data.mapped_machines).toEqual(['CHG-01', 'CHG-02', 'CHG-03']);
  });

  it('preserves existing extra_data keys when updating mapped_machines in offline mode', async () => {
    mockOffline = true;
    const seeded = getOfflineMetersRaw();
    const target = seeded[0];
    setOfflineMetersRaw(
      seeded.map((m) =>
        m.id === target.id
          ? { ...m, extra_data: { install_note: 'Panel B', legacy_id: 42, mapped_machines: ['OLD-1'] } }
          : m
      )
    );

    const updated = await billingMeterService.updateMeter(target.id, {
      mapped_machines: 'CHG-10 | CHG-11',
    });

    expect(updated.extra_data).toEqual({
      install_note: 'Panel B',
      legacy_id: 42,
      mapped_machines: ['CHG-10', 'CHG-11'],
    });
  });

  it('preserves existing extra_data keys when updating mapped_machines in online mode', async () => {
    mockOffline = false;
    let capturedPatch = null;

    supabase.from.mockImplementation(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn(async () => ({
            data: { extra_data: { vendor_ref: 'BESCOM-9', mapped_machines: ['OLD-1'] } },
            error: null,
          })),
        })),
      })),
      update: vi.fn((patch) => {
        capturedPatch = patch;
        return {
          eq: vi.fn(() => ({
            select: vi.fn(() => ({
              single: vi.fn(async () => ({ data: { id: 'm1', ...patch }, error: null })),
            })),
          })),
        };
      }),
    }));

    const updated = await billingMeterService.updateMeter('m1', {
      mapped_machines: ['CHG-20', 'chg-20', 'CHG-21'],
    });

    expect(capturedPatch.extra_data).toEqual({
      vendor_ref: 'BESCOM-9',
      mapped_machines: ['CHG-20', 'CHG-21'],
    });
    expect(updated.extra_data).toEqual({
      vendor_ref: 'BESCOM-9',
      mapped_machines: ['CHG-20', 'CHG-21'],
    });
  });

  it('resolves parent_meter_id helpers and builds same-hub master meter options without self or nested sub-meters', () => {
    const meters = [
      { id: 'm-master-a', hub_id: 'h1', status: 'active', meter_code: 'MTR-MAIN-A', meter_label: 'Main A', extra_data: {} },
      { id: 'm-sub-1', hub_id: 'h1', status: 'active', meter_code: 'MTR-SUB-1', meter_label: 'Sub 1', extra_data: { parent_meter_id: 'm-master-a' } },
      { id: 'm-standalone', hub_id: 'h1', status: 'active', meter_code: 'MTR-02', meter_label: 'Standalone', extra_data: {} },
      { id: 'm-other-hub', hub_id: 'h2', status: 'active', meter_code: 'MTR-OTHER', meter_label: 'Other Hub', extra_data: {} },
      { id: 'm-retired', hub_id: 'h1', status: 'spoilt_retired', meter_code: 'MTR-OLD', meter_label: 'Retired', extra_data: {} },
    ];

    expect(getParentMeterId(meters[0])).toBeNull();
    expect(isSubMeter(meters[0])).toBe(false);
    expect(getParentMeterId(meters[1])).toBe('m-master-a');
    expect(isSubMeter(meters[1])).toBe(true);

    const opts = buildParentMeterOptions(meters, { hubId: 'h1', excludeMeterId: 'm-standalone' });
    expect(opts.map((o) => o.value)).toEqual(['', 'm-master-a']);
    expect(buildParentMeterOptions(meters, { hubId: '__spare__' })).toEqual([
      { value: '', label: 'None (Counted in totals)' },
    ]);
  });

  it('persists, clears, and guards parent_meter_id on create, update, move, and spare in offline mode', async () => {
    mockOffline = true;
    const created = await billingMeterService.createMeter({
      hub_id: 'hub-kb',
      meter_code: 'KB-SUB-01',
      meter_label: 'Bay 1 Sub',
      parent_meter_id: 'master-kb-1',
      mapped_machines: ['CHG-1'],
    });
    expect(created.extra_data).toEqual({
      mapped_machines: ['CHG-1'],
      parent_meter_id: 'master-kb-1',
    });

    await expect(
      billingMeterService.updateMeter(created.id, { parent_meter_id: created.id })
    ).rejects.toThrow(/own master meter/i);

    // Moving to a different hub clears hub-local parent_meter_id while keeping mapped_machines
    const moved = await billingMeterService.moveMeter({
      meter: created,
      toHubId: 'hub-other',
      reason: 'Relocated',
    });
    expect(moved.extra_data).toEqual({ mapped_machines: ['CHG-1'] });

    // Re-linking and then moving to Spare Pool also clears parent_meter_id
    const relinked = await billingMeterService.updateMeter(moved.id, {
      parent_meter_id: 'master-other-1',
    });
    expect(getParentMeterId(relinked)).toBe('master-other-1');

    const spared = await billingMeterService.moveToSparePool({
      meter: relinked,
      reason: 'Removed for maintenance',
    });
    expect(getParentMeterId(spared)).toBeNull();
    expect(spared.extra_data).toEqual({ mapped_machines: ['CHG-1'] });
  });
});
