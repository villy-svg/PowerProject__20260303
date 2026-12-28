import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockRpc = vi.fn();
const mockLte = vi.fn();
const mockGte = vi.fn(() => ({ lte: mockLte }));
const mockSelect = vi.fn(() => ({ gte: mockGte }));
const mockFrom = vi.fn(() => ({ select: mockSelect }));

vi.mock('../core/supabaseClient', () => ({
  supabase: {
    rpc: (...args) => mockRpc(...args),
    from: (...args) => mockFrom(...args),
  },
}));

import {
  UPCOMING_ROSTER_CACHE_TTL_MS,
  readCachedUpcomingRoster,
  writeCachedUpcomingRoster,
  clearCachedUpcomingRoster,
  fetchApprovedRosterMap,
  publishRosterPlan,
  fetchMyUpcomingRoster,
} from './rosterService';

describe('rosterService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('caches upcoming roster for 6 hours and invalidates on expiry or IST day change', () => {
    const sample = [{ shift_date: '2026-12-29', attendance_status: 'present', shift_type: 'day' }];
    const t0 = 1_700_000_000_000;

    writeCachedUpcomingRoster('user-1', sample, '2026-12-28', t0);
    expect(readCachedUpcomingRoster('user-1', '2026-12-28', t0 + 1000)).toEqual(sample);
    // Day rollover invalidates immediately
    expect(readCachedUpcomingRoster('user-1', '2026-12-29', t0 + 1000)).toBeNull();
    // TTL expiry invalidates at >= 6 hours
    expect(readCachedUpcomingRoster('user-1', '2026-12-28', t0 + UPCOMING_ROSTER_CACHE_TTL_MS)).toBeNull();
  });

  it('fetchMyUpcomingRoster defaults to 7 days, hits RPC once, and isolates cache by day span', async () => {
    const rows = [
      { shift_date: '2026-12-29', attendance_status: 'present', shift_type: 'day' },
      { shift_date: '2026-12-30', attendance_status: 'week-off', shift_type: null },
    ];
    mockRpc.mockResolvedValueOnce({ data: rows, error: null });

    const first = await fetchMyUpcomingRoster({ userId: 'u-1' });
    const second = await fetchMyUpcomingRoster({ userId: 'u-1' });

    expect(first).toEqual(rows);
    expect(second).toEqual(rows);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith('rpc_get_my_upcoming_roster', { p_days: 7 });
  });

  it('fetchMyUpcomingRoster fails soft to empty array on RPC error', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'RPC unavailable' } });
    const result = await fetchMyUpcomingRoster({ userId: 'u-2', days: 3 });
    expect(result).toEqual([]);
  });

  it('does not cache empty upcoming roster results so newly published rosters appear immediately', async () => {
    mockRpc
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({
        data: [{ shift_date: '2026-12-29', attendance_status: 'present', shift_type: 'day' }],
        error: null,
      });

    const first = await fetchMyUpcomingRoster({ userId: 'u-empty', days: 3 });
    const second = await fetchMyUpcomingRoster({ userId: 'u-empty', days: 3 });

    expect(first).toEqual([]);
    expect(second).toHaveLength(1);
    expect(mockRpc).toHaveBeenCalledTimes(2);
  });

  it('publishRosterPlan calls rpc_publish_roster_plan with sanitized payload and busts local cache', async () => {
    writeCachedUpcomingRoster('u-1', [{ shift_date: '2026-12-29' }]);
    mockRpc.mockResolvedValueOnce({
      data: { plan_id: 'plan-1', entries_saved: 2, ghosts_cleared: 0, premarked_count: 1 },
      error: null,
    });

    const res = await publishRosterPlan({
      dateFrom: '2026-12-29',
      dateTo: '2026-12-30',
      reviewNote: 'Week 1',
      entries: [
        {
          employee_id: 'e-1',
          shift_date: '2026-12-29',
          attendance_status: 'present',
          shift_type: 'day',
          hub_id: 'h-2',
          shift_meta: { slot: 'D 10-20', start: '10:00', end: '20:00' },
          code: 'D 10-20',
        },
        { employee_id: 'e-1', shift_date: '2026-12-30', attendance_status: 'week-off', shift_type: null, hub_id: 'h-1', code: 'WO' },
      ],
    });

    expect(res.entries_saved).toBe(2);
    expect(mockRpc).toHaveBeenCalledWith('rpc_publish_roster_plan', {
      p_date_from: '2026-12-29',
      p_date_to: '2026-12-30',
      p_review_note: 'Week 1',
      p_entries: [
        {
          employee_id: 'e-1',
          shift_date: '2026-12-29',
          attendance_status: 'present',
          shift_type: 'day',
          hub_id: 'h-2',
          shift_meta: { slot: 'D 10-20', start: '10:00', end: '20:00' },
        },
        { employee_id: 'e-1', shift_date: '2026-12-30', attendance_status: 'week-off', shift_type: null, hub_id: 'h-1', shift_meta: {} },
      ],
    });
    expect(readCachedUpcomingRoster('u-1')).toBeNull();
  });

  it('fetchApprovedRosterMap builds employee_date keyed map and fails soft on error', async () => {
    mockLte.mockResolvedValueOnce({
      data: [{ employee_id: 'e-1', shift_date: '2026-12-29', attendance_status: 'present', shift_type: 'night', hub_id: 'h-1' }],
      error: null,
    });
    const map = await fetchApprovedRosterMap('2026-12-29', '2026-12-31');
    expect(map.get('e-1_2026-12-29')).toMatchObject({ shift_type: 'night' });

    mockLte.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    const fallback = await fetchApprovedRosterMap('2026-12-29', '2026-12-31');
    expect(fallback.size).toBe(0);
  });

  it('clearCachedUpcomingRoster removes v3 and legacy v1/v2 keys without touching unrelated storage', () => {
    localStorage.setItem('unrelated_key', 'keep');
    localStorage.setItem('power_project_cache_upcoming_roster_v1_u-1', JSON.stringify({ data: [] }));
    localStorage.setItem('power_project_cache_upcoming_roster_v2_u-1_7', JSON.stringify({ data: [] }));
    writeCachedUpcomingRoster('u-1', []);
    clearCachedUpcomingRoster();
    expect(localStorage.getItem('unrelated_key')).toBe('keep');
    expect(localStorage.getItem('power_project_cache_upcoming_roster_v1_u-1')).toBeNull();
    expect(localStorage.getItem('power_project_cache_upcoming_roster_v2_u-1_7')).toBeNull();
    expect(readCachedUpcomingRoster('u-1')).toBeNull();
  });
});
