import { describe, it, expect, beforeEach } from 'vitest';
import {
  BILLING_OFFLINE_KEYS,
  clearBillingOfflineCaches,
  saveBillingOfflineSnapshot,
  getOfflineHubs,
  getOfflinePartners,
  getOfflineMetersRaw,
  getOfflineReadingsRaw,
  getOfflineEventsRaw,
  appendOfflineEvent,
  appendOfflineEvents,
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

    const spiked = readings.find((r) => r.id === 'offline-rdg-3');
    expect(spiked.anomaly_flags).toEqual(['high_spike']);

    const events = getOfflineEventsRaw();
    expect(events[0]).toMatchObject({
      id: 'offline-ev-1',
      reading_id: 'offline-rdg-1',
      action: 'approved',
      from_status: 'pending_approval',
      to_status: 'approved',
      actor_id: 'offline-reviewer',
      reason: 'Verified against meter photo.',
      extra_data: {},
    });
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

  it('prepends single and batched audit events with generated IDs and timestamps', () => {
    appendOfflineEvent({ reading_id: 'r-1', action: 'submitted' });
    appendOfflineEvents([
      { reading_id: 'r-2', action: 'admin_bulk_backfill' },
      { reading_id: 'r-3', action: 'admin_bulk_backfill' },
    ]);
    const events = getOfflineEventsRaw();
    expect(events[0]).toMatchObject({ reading_id: 'r-2', action: 'admin_bulk_backfill' });
    expect(events[1]).toMatchObject({ reading_id: 'r-3', action: 'admin_bulk_backfill' });
    expect(events[2]).toMatchObject({ reading_id: 'r-1', action: 'submitted' });
    expect(events[0].id).toBeTruthy();
    expect(events[0].created_at).toBeTruthy();
  });
});
