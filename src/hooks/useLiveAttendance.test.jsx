import React from 'react';
import { render, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockFetchLiveAttendance, mockHubsSelect, mockFrom } = vi.hoisted(() => {
  const mockFetchLiveAttendance = vi.fn();
  const mockHubsSelect = vi.fn();
  const mockFrom = vi.fn(() => ({ select: mockHubsSelect }));
  return { mockFetchLiveAttendance, mockHubsSelect, mockFrom };
});

vi.mock('../services/employees/attendanceService', () => ({
  fetchLiveAttendance: () => mockFetchLiveAttendance(),
  isOpenSessionEntry: (s) => !s?.logout_time || s?.logout_time === 'null',
}));

vi.mock('../services/core/supabaseClient', () => ({
  supabase: {
    from: mockFrom,
  },
}));

import { useLiveAttendance } from './useLiveAttendance';

function LiveAttendanceHarness() {
  const { totalActive } = useLiveAttendance();
  return <div data-testid="active-count">{totalActive}</div>;
}

describe('useLiveAttendance 10-minute polling & hubs cache', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mockFetchLiveAttendance.mockResolvedValue({ data: [], error: null });
    mockHubsSelect.mockResolvedValue({
      data: [{ id: 'hub-1', name: 'Koramangala', hub_code: 'BLR-H1' }],
      error: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('polls every 10 minutes (not every 60s) and fetches hubs only once across polls', async () => {
    await act(async () => {
      render(<LiveAttendanceHarness />);
    });

    expect(mockFetchLiveAttendance).toHaveBeenCalledTimes(1);
    expect(mockFrom).toHaveBeenCalledTimes(1);
    expect(mockFrom).toHaveBeenCalledWith('hubs');

    // Advancing 9 minutes should NOT trigger a second poll
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9 * 60 * 1000);
    });
    expect(mockFetchLiveAttendance).toHaveBeenCalledTimes(1);

    // Advancing 1 more minute (total 10 minutes) triggers the second poll, reusing cached hubs
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 1000);
    });
    expect(mockFetchLiveAttendance).toHaveBeenCalledTimes(2);
    expect(mockFrom).toHaveBeenCalledTimes(1);
  });
});
