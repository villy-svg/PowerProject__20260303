import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const {
  mockFetchMyTodayAttendance,
  mockGetUnmarkedPreviousShiftDay,
  mockChannel,
  mockRemoveChannel,
} = vi.hoisted(() => ({
  mockFetchMyTodayAttendance: vi.fn(),
  mockGetUnmarkedPreviousShiftDay: vi.fn(),
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
}));

vi.mock('../services/employees/attendanceService', () => ({
  fetchMyTodayAttendance: (...args) => mockFetchMyTodayAttendance(...args),
  employeeCheckIn: vi.fn(),
  employeeCheckOut: vi.fn(),
  getUnmarkedPreviousShiftDay: (...args) => mockGetUnmarkedPreviousShiftDay(...args),
  claimYesterdayWeekOff: vi.fn(),
}));

vi.mock('../services/core/supabaseClient', () => ({
  supabase: {
    channel: (...args) => mockChannel(...args),
    removeChannel: (...args) => mockRemoveChannel(...args),
    from: vi.fn(),
  },
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
}));

import { useAttendanceSelfService } from './useAttendanceSelfService';

describe('useAttendanceSelfService foreground refresh & zero Realtime channels', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-28T09:00:00.000Z'));
    vi.clearAllMocks();
    mockFetchMyTodayAttendance.mockResolvedValue({
      data: { id: 'att-1', employee_id: 'emp-1', shift_type: 'day', session_logs_data: [] },
      error: null,
    });
    mockGetUnmarkedPreviousShiftDay.mockResolvedValue({
      data: { is_unmarked: false },
      error: null,
    });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not open a Supabase Realtime channel and refreshes via visibilitychange after cooldown', async () => {
    await act(async () => {
      renderHook(() => useAttendanceSelfService('user-1'));
    });

    expect(mockFetchMyTodayAttendance).toHaveBeenCalledTimes(1);
    expect(mockChannel).not.toHaveBeenCalled();

    // Within 60s cooldown -> throttled
    vi.advanceTimersByTime(30000);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(mockFetchMyTodayAttendance).toHaveBeenCalledTimes(1);

    // After 60s cooldown -> refreshes cleanly without any Realtime channel
    vi.advanceTimersByTime(31000);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(mockFetchMyTodayAttendance).toHaveBeenCalledTimes(2);
    expect(mockChannel).not.toHaveBeenCalled();
  });
});
