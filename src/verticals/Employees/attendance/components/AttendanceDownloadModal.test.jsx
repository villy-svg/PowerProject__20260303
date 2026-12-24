import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AttendanceDownloadModal from './AttendanceDownloadModal';

describe('AttendanceDownloadModal', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('displays date range, employee scope, filename preview, and all 3 worksheet tab details', () => {
    render(
      <AttendanceDownloadModal
        startDate="2026-12-01"
        endDate="2026-12-31"
        dayCount={31}
        employeeCount={142}
        hubLabel="BLR-01"
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/01 Dec 2026 to 31 Dec 2026 \(31 days\)/i)).toBeInTheDocument();
    expect(screen.getByText(/142 employees · Hub: BLR-01/i)).toBeInTheDocument();
    expect(screen.getByText('attendance_BLR-01_2026-12-01_to_2026-12-31.xlsx')).toBeInTheDocument();
    expect(screen.getByText('1. Attendance Matrix')).toBeInTheDocument();
    expect(screen.getByText('2. Detailed Log')).toBeInTheDocument();
    expect(screen.getByText('3. Large Distance (>1000m)')).toBeInTheDocument();
    expect(screen.getByText(/runs in the background/i)).toBeInTheDocument();
  });

  it('invokes onConfirm and onClose when user clicks actions', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(
      <AttendanceDownloadModal
        startDate="2026-12-01"
        endDate="2026-12-07"
        dayCount={7}
        employeeCount={1}
        employeeName="Asha Rao"
        onConfirm={onConfirm}
        onClose={onClose}
      />
    );

    expect(screen.getByText('Asha Rao (Single employee)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Start Download' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('disables confirm button when an export is already running', () => {
    render(
      <AttendanceDownloadModal
        startDate="2026-12-01"
        endDate="2026-12-07"
        dayCount={7}
        employeeCount={10}
        isExportRunning={true}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const confirmBtn = screen.getByRole('button', { name: /Export Already Running/i });
    expect(confirmBtn).toBeDisabled();
  });
});
