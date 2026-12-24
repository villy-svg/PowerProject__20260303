import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFrom = vi.fn();
vi.mock('../core/supabaseClient', () => ({
  supabase: {
    from: (...args) => mockFrom(...args),
    rpc: vi.fn(),
    auth: { getUser: vi.fn() },
  },
}));

const mockFetchStatusDefs = vi.fn();
vi.mock('./employeeStatusService', () => ({
  fetchEmployeeStatusDefinitions: (...args) => mockFetchStatusDefs(...args),
}));

import {
  isOpenSessionEntry,
  fetchAttendanceForDateRange,
  fetchAttendanceGeoForDateRange,
  fetchAllEmployeesForAttendanceSearch,
  fetchLiveAttendance,
} from './attendanceService';

function makeChain(result) {
  const chain = {
    select: vi.fn(() => chain),
    gte: vi.fn(() => chain),
    lte: vi.fn(() => chain),
    in: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    order: vi.fn(() => chain),
    range: vi.fn(async () => result),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  return chain;
}

describe('attendanceService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchStatusDefs.mockResolvedValue([
      { code: 'Active', tracks_attendance: true },
      { code: 'Inactive', tracks_attendance: false },
    ]);
  });

  it('isOpenSessionEntry detects null and string "null" logout_time', () => {
    expect(isOpenSessionEntry({ logout_time: null })).toBe(true);
    expect(isOpenSessionEntry({ logout_time: 'null' })).toBe(true);
    expect(isOpenSessionEntry({ logout_time: '2026-12-01T10:00:00Z' })).toBe(false);
    expect(isOpenSessionEntry(null)).toBe(false);
  });

  it('fetchAttendanceForDateRange deduplicates worked_hub_ids, flags pending edits, and strips session_logs_data', async () => {
    mockFrom.mockReturnValueOnce(
      makeChain({
        data: [
          {
            id: 'r1',
            employee_id: 'e1',
            shift_date: '2026-12-01',
            session_logs_data: [{ hub_id: 'h1' }, { hub_id: 'h1' }, { hub_id: 'h2' }],
            attendance_edit_requests: [{ id: 'q1', request_status: 'pending' }],
          },
        ],
        error: null,
      })
    );

    const { data, error } = await fetchAttendanceForDateRange('2026-12-01', '2026-12-07');
    expect(error).toBeNull();
    expect(data[0].worked_hub_ids).toEqual(['h1', 'h2']);
    expect(data[0].has_pending_edit).toBe(true);
    expect(data[0].session_logs_data).toBeUndefined();
  });

  it('fetchAttendanceForDateRange returns error cleanly on failure', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const err = { message: 'boom' };
    mockFrom.mockReturnValueOnce(makeChain({ data: null, error: err }));

    const result = await fetchAttendanceForDateRange('2026-12-01', '2026-12-07');
    expect(result).toEqual({ data: null, error: err });
    consoleSpy.mockRestore();
  });

  it('fetchAttendanceGeoForDateRange applies .in filter only when <= 150 IDs and indexes by employee_date', async () => {
    const smallChain = makeChain({
      data: [{ id: 'g1', employee_id: 'e1', shift_date: '2026-12-01' }],
      error: null,
    });
    mockFrom.mockReturnValueOnce(smallChain);
    const smallRes = await fetchAttendanceGeoForDateRange('2026-12-01', '2026-12-02', ['e1', 'e2']);
    expect(smallChain.in).toHaveBeenCalledWith('employee_id', ['e1', 'e2']);
    expect(smallRes.data.get('e1_2026-12-01')).toEqual({ id: 'g1', employee_id: 'e1', shift_date: '2026-12-01' });

    const largeIds = Array.from({ length: 151 }, (_, i) => `e${i}`);
    const largeChain = makeChain({ data: [], error: null });
    mockFrom.mockReturnValueOnce(largeChain);
    await fetchAttendanceGeoForDateRange('2026-12-01', '2026-12-02', largeIds);
    expect(largeChain.in).not.toHaveBeenCalled();
  });

  it('fetchAllEmployeesForAttendanceSearch filters tracked statuses and supports employeeIds/employeeId scoping', async () => {
    const chainIds = makeChain({ data: [{ id: 'e1' }], error: null });
    mockFrom.mockReturnValueOnce(chainIds);
    const res1 = await fetchAllEmployeesForAttendanceSearch({ employeeIds: ['e1', 'e2'] });
    expect(chainIds.in).toHaveBeenCalledWith('status', ['Active']);
    expect(chainIds.in).toHaveBeenCalledWith('id', ['e1', 'e2']);
    expect(res1.data).toEqual([{ id: 'e1' }]);

    const chainSingle = makeChain({ data: [{ id: 'e3' }], error: null });
    mockFrom.mockReturnValueOnce(chainSingle);
    await fetchAllEmployeesForAttendanceSearch({ employeeId: 'e3' });
    expect(chainSingle.eq).toHaveBeenCalledWith('id', 'e3');
  });

  it('fetchLiveAttendance keeps only rows with an open session', async () => {
    mockFrom.mockReturnValueOnce(
      makeChain({
        data: [
          { id: '1', session_logs_data: [{ logout_time: null }] },
          { id: '2', session_logs_data: [{ logout_time: '2026-12-01T12:00:00Z' }] },
          { id: '3', session_logs_data: [{ logout_time: 'null' }] },
        ],
        error: null,
      })
    );

    const { data, error } = await fetchLiveAttendance();
    expect(error).toBeNull();
    expect(data.map((r) => r.id)).toEqual(['1', '3']);
  });
});
