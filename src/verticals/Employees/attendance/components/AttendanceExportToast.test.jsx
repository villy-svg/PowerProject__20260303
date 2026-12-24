import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AttendanceExportToast from './AttendanceExportToast';
import {
  startAttendanceExport,
  _resetAttendanceExportManager,
} from '../utils/attendanceExportManager';

vi.mock('../../../../services/employees/attendanceService', () => ({
  fetchAttendanceGeoForDateRange: vi.fn(),
}));

vi.mock('../utils/attendanceExportUtils', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    exportAttendanceBoardToXlsx: vi.fn(),
    triggerXlsxBlobDownload: vi.fn(),
  };
});

import { fetchAttendanceGeoForDateRange } from '../../../../services/employees/attendanceService';
import {
  exportAttendanceBoardToXlsx,
  triggerXlsxBlobDownload,
} from '../utils/attendanceExportUtils';

describe('AttendanceExportToast & attendanceExportManager', () => {
  beforeEach(() => {
    _resetAttendanceExportManager();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    _resetAttendanceExportManager();
  });

  it('renders nothing when idle', () => {
    const { container } = render(<AttendanceExportToast />);
    expect(container.firstChild).toBeNull();
  });

  it('shows running progress, transitions to ready with redownload & dismiss controls', async () => {
    const user = userEvent.setup();
    let resolveGeo;
    fetchAttendanceGeoForDateRange.mockReturnValue(
      new Promise((resolve) => {
        resolveGeo = resolve;
      })
    );
    const mockBuffer = new Uint8Array([1, 2, 3]);
    exportAttendanceBoardToXlsx.mockResolvedValue({
      filename: 'attendance_2026-12-01_to_2026-12-07.xlsx',
      buffer: mockBuffer,
      largeDistanceCount: 4,
    });

    render(<AttendanceExportToast />);

    // Start background export
    const exportPromise = startAttendanceExport({
      employees: [{ id: 'e1', full_name: 'Asha' }],
      dateRange: ['2026-12-01'],
      getCellData: () => ({ attendance_status: 'present' }),
      hubMap: new Map(),
      startDate: '2026-12-01',
      endDate: '2026-12-07',
    });

    await waitFor(() => {
      expect(screen.getByText('Preparing Attendance Export')).toBeInTheDocument();
    });
    expect(screen.getByText(/Fetching location & distance data/i)).toBeInTheDocument();

    // Finish geo fetch
    resolveGeo({ data: new Map(), error: null });
    await exportPromise;

    await waitFor(() => {
      expect(screen.getByText('Attendance Export Ready')).toBeInTheDocument();
    });
    expect(
      screen.getByText(/attendance_2026-12-01_to_2026-12-07\.xlsx · 4 large-distance events \(>1000m\)/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(triggerXlsxBlobDownload).toHaveBeenCalledWith(
      mockBuffer,
      'attendance_2026-12-01_to_2026-12-07.xlsx'
    );

    await user.click(screen.getByRole('button', { name: 'Dismiss export notification' }));
    expect(screen.queryByText('Attendance Export Ready')).not.toBeInTheDocument();
  });

  it('shows error state when geolocation fetch fails', async () => {
    fetchAttendanceGeoForDateRange.mockResolvedValue({
      data: null,
      error: { message: 'Network timeout' },
    });

    render(<AttendanceExportToast />);

    await startAttendanceExport({
      employees: [{ id: 'e1', full_name: 'Asha' }],
      dateRange: ['2026-12-01'],
      getCellData: () => ({ attendance_status: 'present' }),
      hubMap: new Map(),
      startDate: '2026-12-01',
      endDate: '2026-12-07',
    });

    await waitFor(() => {
      expect(screen.getByText('Attendance Export Failed')).toBeInTheDocument();
    });
    expect(screen.getByText('Network timeout')).toBeInTheDocument();
  });
});
