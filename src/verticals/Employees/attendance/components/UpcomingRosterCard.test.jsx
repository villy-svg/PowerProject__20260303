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

  it('renders today badge and compact 7-day planned week strip from rosterService', async () => {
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
      expect(screen.getByText(/Today: D 10-20 · KB/i)).toBeInTheDocument();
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

  it('renders 7 Not Set tiles when no roster entries exist', async () => {
    mockFetchMyUpcomingRoster.mockResolvedValueOnce([]);
    render(<UpcomingRosterCard userId="user-99" />);

    await waitFor(() => {
      expect(screen.getAllByText('—')).toHaveLength(7);
    });
    expect(screen.getByText(/Planned schedule only/i)).toBeInTheDocument();
  });

  it('renders nothing when userId is missing', () => {
    const { container } = render(<UpcomingRosterCard userId={null} />);
    expect(container.firstChild).toBeNull();
  });
});
