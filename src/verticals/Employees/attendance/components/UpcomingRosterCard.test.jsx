import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { getTodayISTString, shiftDateString } from '../utils/attendanceDateUtils';

const mockFetchMyUpcomingRoster = vi.fn();

vi.mock('../../../../services/employees/rosterService', () => ({
  fetchMyUpcomingRoster: (...args) => mockFetchMyUpcomingRoster(...args),
}));

import UpcomingRosterCard from './UpcomingRosterCard';

describe('UpcomingRosterCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders today badge and next 3 days planned shifts from rosterService', async () => {
    const today = getTodayISTString();
    const d1 = shiftDateString(today, 1);
    const d2 = shiftDateString(today, 2);
    const d3 = shiftDateString(today, 3);

    mockFetchMyUpcomingRoster.mockResolvedValueOnce([
      { shift_date: today, attendance_status: 'present', shift_type: 'day' },
      { shift_date: d1, attendance_status: 'present', shift_type: 'night' },
      { shift_date: d2, attendance_status: 'week-off', shift_type: null },
      { shift_date: d3, attendance_status: 'leave', shift_type: null },
    ]);

    render(<UpcomingRosterCard userId="user-42" />);

    await waitFor(() => {
      expect(screen.getByText(/Today: Day/i)).toBeInTheDocument();
      expect(screen.getByText('Tomorrow')).toBeInTheDocument();
      expect(screen.getByText('Night')).toBeInTheDocument();
      expect(screen.getByText('Week-Off')).toBeInTheDocument();
      expect(screen.getByText('Leave')).toBeInTheDocument();
    });
    expect(mockFetchMyUpcomingRoster).toHaveBeenCalledWith({ userId: 'user-42', days: 3 });
  });

  it('renders Not Set placeholders by default when no roster entries exist', async () => {
    mockFetchMyUpcomingRoster.mockResolvedValueOnce([]);
    render(<UpcomingRosterCard userId="user-99" />);

    await waitFor(() => {
      expect(screen.getAllByText('Not Set')).toHaveLength(3);
    });
    expect(screen.getByText(/Planned schedule only/i)).toBeInTheDocument();
  });

  it('renders nothing when userId is missing', () => {
    const { container } = render(<UpcomingRosterCard userId={null} />);
    expect(container.firstChild).toBeNull();
  });
});
