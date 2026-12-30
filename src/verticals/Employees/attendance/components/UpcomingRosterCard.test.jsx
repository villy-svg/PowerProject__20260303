import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { getTodayISTString, shiftDateString } from '../utils/attendanceDateUtils';

const mockFetchMyUpcomingRoster = vi.fn();

vi.mock('../../../../services/employees/rosterService', () => ({
  DEFAULT_UPCOMING_ROSTER_DAYS: 7,
  fetchMyUpcomingRoster: (...args) => mockFetchMyUpcomingRoster(...args),
}));

import UpcomingRosterCard from './UpcomingRosterCard';

describe('UpcomingRosterCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders full-width Next Shift row for Today without duplicating Today header badge, plus 7-day strip', async () => {
    const today = getTodayISTString();
    const dates = [1, 2, 3, 4, 5, 6, 7].map((offset) => shiftDateString(today, offset));

    mockFetchMyUpcomingRoster.mockResolvedValueOnce([
      { shift_date: today, attendance_status: 'present', shift_type: 'day', hub_id: 'h-kb', home_hub_id: 'h-hdi', hub_code: 'KB', shift_meta: { slot: 'D 10-20' } },
      { shift_date: dates[0], attendance_status: 'present', shift_type: 'day', hub_id: 'h-hdi', home_hub_id: 'h-hdi', hub_code: 'HDI', shift_meta: { slot: 'D 8-18' } },
      { shift_date: dates[1], attendance_status: 'present', shift_type: 'night', hub_id: 'h-kb', home_hub_id: 'h-hdi', hub_code: 'KB', shift_meta: { slot: 'N 21-7M' } },
      { shift_date: dates[2], attendance_status: 'week-off', shift_type: null },
      { shift_date: dates[3], attendance_status: 'leave', shift_type: null },
      { shift_date: dates[4], attendance_status: 'present', shift_type: 'day' },
      { shift_date: dates[5], attendance_status: 'present', shift_type: 'night' },
    ]);

    render(<UpcomingRosterCard userId="user-42" />);

    await waitFor(() => {
      expect(screen.getByText('Next 7 Days')).toBeInTheDocument();
      expect(screen.getByText('Next shift')).toBeInTheDocument();
      expect(screen.getByText(/Today, .* · Day 10-20/i)).toBeInTheDocument();
      // Header does not duplicate Today when Next Shift already shows Today
      expect(screen.queryByText(/^Today:/i)).not.toBeInTheDocument();
      const items = screen.getAllByRole('listitem');
      expect(items).toHaveLength(7);
      expect(items[0]).toHaveAttribute('aria-label', expect.stringContaining('Tomorrow'));
      expect(items[0]).toHaveAttribute('aria-label', expect.stringContaining('Day Shift (8-18)'));
      expect(items[0].textContent).toContain('8-18');
      expect(items[0].textContent).not.toContain('HDI'); // native hub not shown as cross-hub badge
      expect(items[1]).toHaveAttribute('aria-label', expect.stringContaining('Night Shift (21-7M) at KB'));
      expect(items[1].textContent).toContain('21-7M');
      expect(items[1].textContent).toContain('KB');
      expect(items[2]).toHaveAttribute('aria-label', expect.stringContaining('Week-Off'));
      expect(items[3]).toHaveAttribute('aria-label', expect.stringContaining('Leave'));
      expect(items[6]).toHaveAttribute('aria-label', expect.stringContaining('Not Set'));
    });
    expect(mockFetchMyUpcomingRoster).toHaveBeenCalledWith({ userId: 'user-42', days: 7 });
  });

  it('advances Next Shift to Tomorrow when today shift has already started', async () => {
    const today = getTodayISTString();
    const tomorrow = shiftDateString(today, 1);

    mockFetchMyUpcomingRoster.mockResolvedValueOnce([
      { shift_date: today, attendance_status: 'present', shift_type: 'day', shift_meta: { slot: 'D 8-18' } },
      { shift_date: tomorrow, attendance_status: 'present', shift_type: 'night', hub_id: 'h-hsr', home_hub_id: 'h-hdi', hub_code: 'HSR', shift_meta: { slot: 'N 21-7M' } },
    ]);

    render(
      <UpcomingRosterCard
        userId="user-42"
        todayRecord={{ shift_date: today, session_logs_data: [{ login_time: '2026-12-30T02:30:00Z', logout_time: null }] }}
        hasActiveSession={true}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/Tomorrow, .* · Night 21-7M/i)).toBeInTheDocument();
      expect(screen.queryByText(/^Today:/i)).not.toBeInTheDocument();
    });
  });

  it('keeps Today as Next Shift when an open overnight session belongs to yesterday', async () => {
    const today = getTodayISTString();
    const yesterday = shiftDateString(today, -1);
    const tomorrow = shiftDateString(today, 1);

    mockFetchMyUpcomingRoster.mockResolvedValueOnce([
      { shift_date: today, attendance_status: 'present', shift_type: 'night', shift_meta: { slot: 'N 21-7M' } },
      { shift_date: tomorrow, attendance_status: 'present', shift_type: 'night', shift_meta: { slot: 'N 21-7M' } },
    ]);

    render(
      <UpcomingRosterCard
        userId="user-42"
        todayRecord={{ shift_date: yesterday, session_logs_data: [{ login_time: '2026-12-29T15:30:00Z', logout_time: null }] }}
        hasActiveSession={true}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/Today, .* · Night 21-7M/i)).toBeInTheDocument();
    });
  });

  it('shows quiet Today: WO header tag and skips to next working shift when today is Week-Off', async () => {
    const today = getTodayISTString();
    const tomorrow = shiftDateString(today, 1);
    const dayAfter = shiftDateString(today, 2);

    mockFetchMyUpcomingRoster.mockResolvedValueOnce([
      { shift_date: today, attendance_status: 'week-off', shift_type: null },
      { shift_date: tomorrow, attendance_status: 'week-off', shift_type: null },
      { shift_date: dayAfter, attendance_status: 'present', shift_type: 'day' },
    ]);

    render(<UpcomingRosterCard userId="user-42" />);

    await waitFor(() => {
      expect(screen.getByText('Today: WO')).toBeInTheDocument();
      expect(screen.getByText(/· Day Shift$/i)).toBeInTheDocument();
    });
  });

  it('renders 7 Not Set tiles and omits Next Shift row when no roster entries exist', async () => {
    mockFetchMyUpcomingRoster.mockResolvedValueOnce([]);
    render(<UpcomingRosterCard userId="user-99" />);

    await waitFor(() => {
      expect(screen.getAllByText('—')).toHaveLength(7);
    });
    expect(screen.queryByText('Next shift')).not.toBeInTheDocument();
    expect(screen.getByText(/Planned schedule only/i)).toBeInTheDocument();
  });

  it('renders nothing when userId is missing', () => {
    const { container } = render(<UpcomingRosterCard userId={null} />);
    expect(container.firstChild).toBeNull();
  });
});
