import { describe, it, expect, beforeEach } from 'vitest';
import {
  BILLING_OFFLINE_KEYS,
  clearBillingOfflineCaches,
  saveBillingOfflineSnapshot,
  getOfflineHubs,
  getOfflinePartners,
  getOfflineMetersRaw,
  getOfflineReadingsRaw,
  hydrateOfflineMeter,
  hydrateOfflineReading,
} from './billingOfflineStore';

describe('billingOfflineStore', () => {
  beforeEach(() => {
    clearBillingOfflineCaches();
  });

  it('seeds realistic Billing sample data in localStorage when no snapshot exists', () => {
    const hubs = getOfflineHubs();
    const partners = getOfflinePartners();
    const meters = getOfflineMetersRaw();
    const readings = getOfflineReadingsRaw();

    expect(hubs.length).toBeGreaterThanOrEqual(3);
    expect(partners.length).toBeGreaterThanOrEqual(3);
    expect(meters.some((m) => m.status === 'active')).toBe(true);
    expect(meters.some((m) => m.status === 'spare')).toBe(true);
    expect(meters.some((m) => m.status === 'spoilt_retired')).toBe(true);
    expect(readings.length).toBeGreaterThanOrEqual(3);

    const hydrated = hydrateOfflineMeter(meters[0]);
    expect(hydrated.hub?.hub_code).toBe('ECT');
    expect(hydrated.default_partner?.partner_code).toBe('INF');

    const hydratedReading = hydrateOfflineReading(readings[0]);
    expect(hydratedReading.hub?.hub_code).toBe('ECT');
    expect(hydratedReading.meter?.meter_code).toBe('24086908');
  });

  it('persists live snapshots and clears all Billing offline cache keys', () => {
    saveBillingOfflineSnapshot({
      hubs: [{ id: 'h-live', name: 'Live Hub', hub_code: 'LIV', city: 'Bengaluru' }],
      partners: [{ id: 'p-live', partner_name: 'Live Partner', partner_code: 'LIVE', is_active: true }],
    });

    expect(getOfflineHubs()).toHaveLength(1);
    expect(getOfflineHubs()[0].hub_code).toBe('LIV');
    expect(getOfflinePartners()[0].partner_code).toBe('LIVE');

    clearBillingOfflineCaches();
    Object.values(BILLING_OFFLINE_KEYS).forEach((key) => {
      expect(localStorage.getItem(key)).toBeNull();
    });
  });
});
