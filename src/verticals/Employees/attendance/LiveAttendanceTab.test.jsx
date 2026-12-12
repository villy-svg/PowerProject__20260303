import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { render, fireEvent, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import LiveAttendanceTab from './LiveAttendanceTab';
import { IconPhone, IconBan, IconBuilding } from '../../../components/ui/Icons';

// Deterministic mock for useLiveAttendance hook
const mockUseLiveAttendance = vi.fn();
vi.mock('../../../hooks/useLiveAttendance', () => ({
  useLiveAttendance: () => mockUseLiveAttendance(),
}));

// Deterministic mock for attendanceService (no live Supabase calls)
vi.mock('../../../services/employees/attendanceService', () => ({
  adminForceCheckout: vi.fn(),
}));

const FORBIDDEN_EMOJIS_AND_GLYPHS = ['☀', '🌙', '🚫', '🏢', '⚠', '↺', '✓', '✕'];

const baseHookReturn = {
  hubGroups: [
    {
      hub: { id: 'hub-1', hub_code: 'BLR-H1', name: 'Koramangala' },
      sessions: [
        {
          employeeId: 'emp-1',
          recordId: 'rec-1',
          fullName: 'Rahul Sharma',
          empCode: 'EMP042',
          phone: '9876543210',
          shiftType: 'day',
          loginTime: '2026-12-02T04:00:00.000Z',
          sessions: [],
        },
        {
          employeeId: 'emp-2',
          recordId: 'rec-2',
          fullName: 'Priya Nair',
          empCode: 'EMP089',
          phone: null,
          shiftType: 'night',
          loginTime: '2026-12-01T16:00:00.000Z',
          sessions: [],
        },
      ],
    },
  ],
  totalActive: 2,
  isLoading: false,
  error: null,
  lastRefresh: new Date('2026-12-02T10:30:00+05:30'),
  refresh: vi.fn(),
  STANDARD_SHIFT_HOURS: 12,
};

describe('LiveAttendanceTab standardized SVG icons & RBAC', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T10:30:00+05:30'));
    mockUseLiveAttendance.mockReturnValue(baseHookReturn);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('renders standardized SF-style SVG icons with zero legacy emojis/glyphs for Master Admin', () => {
    const html = renderToStaticMarkup(
      <LiveAttendanceTab user={{ roleId: 'master_admin' }} />
    );

    // Must not contain any legacy emojis or raw Unicode icon glyphs
    for (const forbidden of FORBIDDEN_EMOJIS_AND_GLYPHS) {
      expect(html).not.toContain(forbidden);
    }

    // Must not use legacy raw inline SVG stroke-width="2"
    expect(html).not.toContain('stroke-width="2"');

    // Refresh + 2 phone icons + 2 shift icons (day/night) + 2 force-end icons = 7 standard-icon SVGs
    const standardIconMatches = html.match(/class="standard-icon\s*"/g) || [];
    expect(standardIconMatches).toHaveLength(7);

    // Accessible labels for shift badges, phone link, refresh, and force-end
    expect(html).toContain('aria-label="Day Shift"');
    expect(html).toContain('aria-label="Night Shift"');
    expect(html).toContain('aria-label="Call Rahul Sharma"');
    expect(html).toContain('aria-label="Refresh live data"');
    expect(html).toContain('aria-label="Force End Shift"');
  });

  it('hides Force End Shift button for non-master_admin users', () => {
    const html = renderToStaticMarkup(
      <LiveAttendanceTab user={{ roleId: 'editor' }} />
    );

    expect(html).not.toContain('live-attendance__force-end-btn');
    expect(html).not.toContain('Force End Shift');

    // Refresh + 2 phone icons + 2 shift icons = 5 standard-icon SVGs
    const standardIconMatches = html.match(/class="standard-icon\s*"/g) || [];
    expect(standardIconMatches).toHaveLength(5);
  });

  it('renders standardized IconBuilding SVG in empty state with no building emoji', () => {
    mockUseLiveAttendance.mockReturnValue({
      ...baseHookReturn,
      hubGroups: [],
      totalActive: 0,
    });

    const html = renderToStaticMarkup(
      <LiveAttendanceTab user={{ roleId: 'master_admin' }} />
    );

    expect(html).not.toContain('🏢');
    expect(html).toContain('No active sessions right now.');
    expect(html).toContain('width="36"');
    // Refresh + empty-state building icon = 2 standard-icon SVGs
    const standardIconMatches = html.match(/class="standard-icon\s*"/g) || [];
    expect(standardIconMatches).toHaveLength(2);
  });

  it('renders standardized IconWarning SVG in error state with no warning emoji', () => {
    mockUseLiveAttendance.mockReturnValue({
      ...baseHookReturn,
      error: 'Network timeout',
    });

    const html = renderToStaticMarkup(
      <LiveAttendanceTab user={{ roleId: 'master_admin' }} />
    );

    expect(html).not.toContain('⚠');
    expect(html).toContain('Network timeout');
    expect(html).toContain('live-attendance__error-icon');
  });

  it('exports IconPhone, IconBan, and IconBuilding with standard SF-style SVG attributes', () => {
    const iconsHtml = renderToStaticMarkup(
      <>
        <IconPhone size={13} />
        <IconBan size={14} />
        <IconBuilding size={36} />
      </>
    );

    expect(iconsHtml).toContain('width="13"');
    expect(iconsHtml).toContain('width="14"');
    expect(iconsHtml).toContain('width="36"');
    expect(iconsHtml).toContain('stroke="currentColor"');
    expect(iconsHtml).toContain('stroke-width="1.6"');
    expect(iconsHtml).toContain('standard-icon');
  });

  it('stacks employee code on the second line and uses borderless icon buttons without halo-button', () => {
    const html = renderToStaticMarkup(
      <LiveAttendanceTab user={{ roleId: 'master_admin' }} />
    );

    // Two-line row structure: Line 1 name row, Line 2 subline (empCode + shift + hours), right-aligned actions
    expect(html).toContain('live-attendance__user-name-row');
    expect(html).toContain('live-attendance__user-subline');
    expect(html).toContain('live-attendance__actions');

    // Refresh and Force End buttons must use borderless icon-btn, never halo-button
    expect(html).toContain('class="live-attendance__icon-btn live-attendance__refresh-btn"');
    expect(html).toContain('class="live-attendance__icon-btn live-attendance__force-end-btn"');
    expect(html).not.toContain('live-attendance__refresh-btn halo-button');
    expect(html).not.toContain('halo-button live-attendance__force-end-btn');
  });

  it('shows borderless Tick & Cross confirm icons when Force End Shift is clicked', () => {
    render(<LiveAttendanceTab user={{ roleId: 'master_admin' }} />);

    const forceEndButtons = screen.getAllByRole('button', { name: 'Force End Shift' });
    fireEvent.click(forceEndButtons[0]);

    const confirmBtn = screen.getByRole('button', { name: 'Confirm end shift' });
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });

    expect(confirmBtn.className).toContain('live-attendance__icon-btn');
    expect(confirmBtn.className).toContain('live-attendance__force-confirm-btn');
    expect(confirmBtn.className).not.toContain('halo-button');

    expect(cancelBtn.className).toContain('live-attendance__icon-btn');
    expect(cancelBtn.className).toContain('live-attendance__force-cancel-btn');
    expect(cancelBtn.className).not.toContain('halo-button');

    // Clicking Cancel dismisses inline confirm icons
    fireEvent.click(cancelBtn);
    expect(screen.queryByRole('button', { name: 'Confirm end shift' })).toBeNull();
  });
});
