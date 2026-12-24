import { describe, it, expect } from 'vitest';
import {
  LARGE_DISTANCE_THRESHOLD_M,
  isLargeDistance,
  extractGeoCoords,
  formatGeoCoords,
  calculateHaversineMeters,
  extractAttendanceGeoEvents,
} from './attendanceDistanceUtils';

describe('attendanceDistanceUtils', () => {
  it('defines LARGE_DISTANCE_THRESHOLD_M as 1000m and enforces strict > 1000m boundary', () => {
    expect(LARGE_DISTANCE_THRESHOLD_M).toBe(1000);
    expect(isLargeDistance(0)).toBe(false);
    expect(isLargeDistance(50)).toBe(false);
    expect(isLargeDistance(999)).toBe(false);
    expect(isLargeDistance(1000)).toBe(false);
    expect(isLargeDistance(1001)).toBe(true);
    expect(isLargeDistance(2500)).toBe(true);
    expect(isLargeDistance(null)).toBe(false);
    expect(isLargeDistance(undefined)).toBe(false);
    expect(isLargeDistance(Number.NaN)).toBe(false);
  });

  it('extracts and formats valid coordinates while ignoring force-checkout notes and invalid values', () => {
    expect(extractGeoCoords({ lat: 12.9352, lng: 77.6245, accuracy: 12 })).toEqual({
      lat: 12.9352,
      lng: 77.6245,
    });
    expect(formatGeoCoords({ lat: 12.9352, lng: 77.6245 })).toBe('12.93520, 77.62450');
    expect(extractGeoCoords({ note: 'Forced by admin (auto 11-hour fallback)' })).toBeNull();
    expect(formatGeoCoords({ note: 'Forced by admin' })).toBe('');
    expect(extractGeoCoords({ lat: '', lng: '' })).toBeNull();
    expect(extractGeoCoords(null)).toBeNull();
    expect(extractGeoCoords({ lat: 95, lng: 77 })).toBeNull();
  });

  it('calculates Haversine distance accurately in rounded metres', () => {
    expect(calculateHaversineMeters(12.9352, 77.6245, 12.9352, 77.6245)).toBe(0);
    // ~0.01 degree latitude is ~1112 m
    const dist = calculateHaversineMeters(12.9352, 77.6245, 12.9452, 77.6245);
    expect(dist).toBeGreaterThan(1100);
    expect(dist).toBeLessThan(1130);
    expect(calculateHaversineMeters(null, 77.6245, 12.9352, 77.6245)).toBeNull();
  });

  it('extracts both Log In and Log Out events from session_logs_data and computes hub distances', () => {
    const hubMap = new Map([
      ['h1', { id: 'h1', hub_code: 'BLR-01', name: 'Koramangala', lat: 12.9352, lng: 77.6245 }],
      ['h2', { id: 'h2', hub_code: 'BLR-02', name: 'Indiranagar', lat: 12.9784, lng: 77.6408 }],
    ]);
    const employee = { id: 'e1', hub_id: 'h1', hubs: { id: 'h1', hub_code: 'BLR-01' } };
    const record = {
      session_logs_data: [
        {
          hub_id: 'h2',
          login_time: '2026-12-02T04:30:00Z',
          logout_time: '2026-12-02T14:30:00Z',
          login_geolocation: { lat: 12.9784, lng: 77.6408 }, // 0m from h2
          logout_geolocation: { lat: 12.9984, lng: 77.6408 }, // ~2224m from h2
        },
      ],
    };

    const { events, firstLoginEvent, lastLogoutEvent } = extractAttendanceGeoEvents(
      record,
      employee,
      hubMap
    );

    expect(events).toHaveLength(2);
    expect(firstLoginEvent).toMatchObject({
      eventType: 'Log In',
      hubLabel: 'BLR-02',
      distanceM: 0,
      coordsFormatted: '12.97840, 77.64080',
    });
    expect(lastLogoutEvent).toMatchObject({
      eventType: 'Log Out',
      hubLabel: 'BLR-02',
      coordsFormatted: '12.99840, 77.64080',
    });
    expect(lastLogoutEvent.distanceM).toBeGreaterThan(2000);
  });

  it('falls back to top-level geolocation when session_logs_data is empty', () => {
    const hubMap = new Map([
      ['h1', { id: 'h1', hub_code: 'BLR-01', lat: 12.9352, lng: 77.6245 }],
    ]);
    const employee = { id: 'e1', hub_id: 'h1' };
    const record = {
      first_login_time: '2026-12-02T04:30:00Z',
      login_geolocation: { lat: 12.9552, lng: 77.6245 }, // ~2224m
      logout_geolocation: { note: 'Forced by admin' },
      session_logs_data: [],
    };

    const { events, firstLoginEvent, lastLogoutEvent } = extractAttendanceGeoEvents(
      record,
      employee,
      hubMap
    );

    expect(events).toHaveLength(1);
    expect(firstLoginEvent.distanceM).toBeGreaterThan(2000);
    expect(lastLogoutEvent).toBeNull();
  });
});
