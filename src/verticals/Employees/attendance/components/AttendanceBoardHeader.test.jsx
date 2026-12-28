import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AttendanceBoardHeader from './AttendanceBoardHeader';

vi.mock('../../../../components/layout/MasterPageHeader', () => ({
  default: ({ leftActions, rightActions }) => (
    <div data-testid="mock-master-header">
      <div data-testid="header-left">{leftActions}</div>
      <div data-testid="header-right">{rightActions}</div>
    </div>
  ),
}));

vi.mock('../../../../components/ui/RBACManageButton', () => ({
  default: () => <button type="button">RBAC</button>,
}));

vi.mock('react-datepicker', () => ({
  default: () => <input aria-label="Mock DatePicker" readOnly />,
}));

describe('AttendanceBoardHeader — Desktop Download Button', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const baseProps = {
    user: { id: 'u1', roleId: 'viewer' },
    permissions: { canAccessEmployeeAttendanceBoard: true },
    viewMode: 'attendance',
    setViewMode: vi.fn(),
    isMenuOpen: false,
    setIsMenuOpen: vi.fn(),
    onOpenBulkUpdate: vi.fn(),
    parsedStart: new Date('2026-12-01T00:00:00'),
    parsedEnd: new Date('2026-12-07T00:00:00'),
    handleRangeChange: vi.fn(),
    handleApplyDates: vi.fn(),
    onApplyPreset: vi.fn(),
    page: 1,
    setPage: vi.fn(),
    hasMore: false,
    isBoardLoading: false,
    refreshBoard: vi.fn(),
    onDownload: vi.fn(),
    isDownloading: false,
    canDownload: true,
    exportCount: 12,
    shellType: 'desktop',
    canApprove: false,
    canSuggestEdit: false,
  };

  it('renders the Download button on Desktop for all roles (including Viewer) and triggers onDownload', async () => {
    const user = userEvent.setup();
    render(<AttendanceBoardHeader {...baseProps} />);

    const downloadBtn = screen.getByRole('button', { name: /download attendance/i });
    expect(downloadBtn).toBeEnabled();
    expect(downloadBtn).toHaveAttribute('title', 'Download attendance for 12 employees (.xlsx)');

    await user.click(downloadBtn);
    expect(baseProps.onDownload).toHaveBeenCalledTimes(1);
  });

  it('hides the Download button on Mobile shell', () => {
    render(<AttendanceBoardHeader {...baseProps} shellType="mobile" />);
    expect(screen.queryByRole('button', { name: /download attendance/i })).not.toBeInTheDocument();
  });

  it('hides the Download button when viewing pending-requests queue', () => {
    render(<AttendanceBoardHeader {...baseProps} viewMode="pending-requests" />);
    expect(screen.queryByRole('button', { name: /download attendance/i })).not.toBeInTheDocument();
  });

  it('disables the Download button when board is loading, exporting, or empty', () => {
    const { rerender } = render(<AttendanceBoardHeader {...baseProps} isBoardLoading={true} />);
    expect(screen.getByRole('button', { name: /download attendance/i })).toBeDisabled();

    rerender(<AttendanceBoardHeader {...baseProps} isDownloading={true} />);
    const exportingBtn = screen.getByRole('button', { name: /download attendance/i });
    expect(exportingBtn).toBeDisabled();
    expect(exportingBtn).toHaveAttribute('title', 'Preparing attendance export…');

    rerender(<AttendanceBoardHeader {...baseProps} canDownload={false} exportCount={0} />);
    expect(screen.getByRole('button', { name: /download attendance/i })).toBeDisabled();
  });

  it('renders Roster Manager button on Desktop only when canManageRoster is true', async () => {
    const user = userEvent.setup();
    const onOpenRosterModal = vi.fn();

    const { rerender } = render(
      <AttendanceBoardHeader {...baseProps} canManageRoster={false} onOpenRosterModal={onOpenRosterModal} />
    );
    expect(screen.queryByRole('button', { name: /roster/i })).not.toBeInTheDocument();

    rerender(
      <AttendanceBoardHeader {...baseProps} canManageRoster={true} onOpenRosterModal={onOpenRosterModal} />
    );
    const rosterBtn = screen.getByRole('button', { name: /roster/i });
    await user.click(rosterBtn);
    expect(onOpenRosterModal).toHaveBeenCalledTimes(1);

    rerender(
      <AttendanceBoardHeader {...baseProps} shellType="mobile" canManageRoster={true} onOpenRosterModal={onOpenRosterModal} />
    );
    expect(screen.queryByRole('button', { name: /roster/i })).not.toBeInTheDocument();
  });
});
