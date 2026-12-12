import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AttendanceSelfServiceContent } from './AttendanceSelfService';

const mockUseAttendanceSelfService = vi.fn();
vi.mock('../../../hooks/useAttendanceSelfService', () => ({
  useAttendanceSelfService: (...args) => mockUseAttendanceSelfService(...args),
}));

vi.mock('../../../services/core/supabaseClient', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          not: () => ({
            order: () => Promise.resolve({ data: [{ id: 'hub-1', name: 'Koramangala', hub_code: 'BLR-H1' }] }),
          }),
          single: () => Promise.resolve({ data: { name: 'Koramangala' } }),
        }),
      }),
    }),
  },
}));

vi.mock('./LiveAttendanceTab', () => ({
  default: () => <div data-testid="live-attendance-tab">Live Tab</div>,
}));

vi.mock('./AttendanceReceiptScreen', () => ({
  default: () => <div data-testid="receipt-screen">Receipt</div>,
}));

vi.mock('./WeekOffPromptCard', () => ({
  default: () => null,
}));

vi.mock('../../../features/tutorials/TutorialSlideshowViewer', () => ({
  default: () => null,
}));

vi.mock('../../../components/ui/CustomSelect', () => ({
  default: ({ id, value, onChange, options = [] }) => (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>{opt.label}</option>
      ))}
    </select>
  ),
}));

const FORBIDDEN_EMOJIS = ['✅', '☀', '🌙', '📍', '💬', '⏰', '👋', '⚠', '✕'];

const baseHookState = {
  todayRecord: null,
  hasActiveSession: false,
  successData: null,
  isLoading: false,
  isActing: false,
  error: null,
  alarmFired: false,
  dismissAlarm: vi.fn(),
  selectedShiftType: 'day',
  selectedHubId: 'hub-1',
  setSelectedHubId: vi.fn(),
  handleCheckIn: vi.fn(),
  handleCheckOut: vi.fn(),
  clearSuccessData: vi.fn(),
  openActiveSessionReceipt: vi.fn(),
  loadTodayRecord: vi.fn(),
  weekOffPrompt: null,
  isClaimingWeekOff: false,
  weekOffFeedback: null,
  handleClaimWeekOff: vi.fn(),
  handleDismissWeekOff: vi.fn(),
  clearWeekOffFeedback: vi.fn(),
};

describe('AttendanceSelfServiceContent UI & SVG icons', () => {
  beforeEach(() => {
    mockUseAttendanceSelfService.mockReturnValue(baseHookState);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders check-in form with standardized SVG icons and zero legacy emojis', () => {
    const { container } = render(
      <AttendanceSelfServiceContent
        user={{ id: 'emp-1', roleId: 'viewer' }}
        permissions={{ canCreate: false }}
      />
    );

    const html = container.innerHTML;
    for (const emoji of FORBIDDEN_EMOJIS) {
      expect(html).not.toContain(emoji);
    }

    expect(screen.getByText('Day Shift')).toBeTruthy();
    expect(screen.getByText('Start Shift')).toBeTruthy();
    // Viewer should not see the Live tab switcher
    expect(screen.queryByRole('tab', { name: /Live/i })).toBeNull();
  });

  it('renders active session card, alarm banner, and error with SVG icons for Contributor+', () => {
    mockUseAttendanceSelfService.mockReturnValue({
      ...baseHookState,
      hasActiveSession: true,
      alarmFired: true,
      error: 'Sync warning',
      todayRecord: {
        shift_type: 'night',
        session_logs_data: [
          { hub_id: 'hub-1', login_time: '2026-12-09T02:00:00.000Z', logout_time: null },
        ],
      },
    });

    const { container } = render(
      <AttendanceSelfServiceContent
        user={{ id: 'emp-1', roleId: 'contributor' }}
        permissions={{ canCreate: true }}
      />
    );

    const html = container.innerHTML;
    for (const emoji of FORBIDDEN_EMOJIS) {
      expect(html).not.toContain(emoji);
    }

    expect(screen.getByRole('tab', { name: /My Shift/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Live/i })).toBeTruthy();
    expect(screen.getByText('Shift In Progress')).toBeTruthy();
    expect(screen.getByText('End Shift')).toBeTruthy();
    expect(screen.getByText('11-Hour Shift Alert')).toBeTruthy();
    expect(screen.getByText('Sync warning')).toBeTruthy();
  });
});
