import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockFetchApprovedRosterMap = vi.fn();
const mockPublishRosterPlan = vi.fn();
const mockDownloadRosterTemplate = vi.fn();
const mockParseRosterWorkbook = vi.fn();

vi.mock('../../../../services/employees/rosterService', () => ({
  fetchApprovedRosterMap: (...args) => mockFetchApprovedRosterMap(...args),
  publishRosterPlan: (...args) => mockPublishRosterPlan(...args),
}));

vi.mock('../utils/rosterWorkbookUtils', async () => {
  const actual = await vi.importActual('../utils/rosterWorkbookUtils');
  return {
    ...actual,
    downloadRosterTemplate: (...args) => mockDownloadRosterTemplate(...args),
    parseRosterWorkbook: (...args) => mockParseRosterWorkbook(...args),
  };
});

import RosterManagerModal from './RosterManagerModal';

const EMPLOYEES = [
  { id: 'e-1', emp_code: 'PP-101', full_name: 'Rahul Sharma', hub_id: 'h-1', hubs: { id: 'h-1', hub_code: 'BLR-01', name: 'Indiranagar' } },
  { id: 'e-2', emp_code: 'PP-102', full_name: 'Anil Verma', hub_id: 'h-2', hubs: { id: 'h-2', hub_code: 'HYD-01', name: 'Madhapur' } },
];

describe('RosterManagerModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchApprovedRosterMap.mockResolvedValue(new Map());
    mockDownloadRosterTemplate.mockResolvedValue({
      filename: 'Roster_Template_AllHubs_2026-12-29_to_2027-01-04.xlsx',
      hubCount: 2,
      dayCount: 7,
    });
  });

  it('omits Roster View completely and restricts Upload tab for download-only roles (Contributors / Editors / Vertical Admins)', async () => {
    const teamOnlyEmployees = [EMPLOYEES[0]];
    mockDownloadRosterTemplate.mockResolvedValueOnce({
      filename: 'Roster_Template_BLR-01_2026-12-29_to_2027-01-04.xlsx',
      hubCount: 1,
      dayCount: 7,
    });

    render(
      <RosterManagerModal
        employees={teamOnlyEmployees}
        canDownload={true}
        canUpload={false}
        isTeamScoped={true}
        onClose={vi.fn()}
        onPublishComplete={vi.fn()}
      />
    );

    // No Roster View tab, no Upload tab, no tablist when only Download template is available
    expect(screen.queryByRole('tab', { name: /roster view/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /upload roster/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByText(/Your team · 1 hub · 1 employee/i)).toBeInTheDocument();
    expect(screen.getByText(/7 of 15 days max/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Download template/i }));
    await waitFor(() => {
      expect(mockDownloadRosterTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ scopeTag: 'BLR-01' })
      );
    });
  });

  it('opens on Download template by default for Master Admin with Download & Upload tabs and supports presets', async () => {
    render(
      <RosterManagerModal
        employees={EMPLOYEES}
        canDownload={true}
        canUpload={true}
        onClose={vi.fn()}
        onPublishComplete={vi.fn()}
      />
    );

    expect(screen.queryByRole('tab', { name: /roster view/i })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Download template' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Upload roster' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByText(/All hubs · 2 hubs · 2 employees/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next 14 days' }));
    expect(screen.getByText(/14 of 15 days max/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Download template/i }));

    await waitFor(() => {
      expect(mockFetchApprovedRosterMap).toHaveBeenCalled();
      expect(mockDownloadRosterTemplate).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Downloaded Roster_Template_AllHubs/i)).toBeInTheDocument();
    });
  });

  it('parses uploaded file, shows dry-run preview, and publishes when valid', async () => {
    const onPublishComplete = vi.fn();
    mockParseRosterWorkbook.mockResolvedValueOnce({
      dateFrom: '2026-12-29',
      dateTo: '2026-12-30',
      dates: ['2026-12-29', '2026-12-30'],
      entries: [
        { employee_id: 'e-1', shift_date: '2026-12-29', attendance_status: 'present', shift_type: 'day', hub_id: 'h-2', shift_meta: { slot: 'D 10-20', start: '10:00', end: '20:00' }, code: 'D 10-20' },
        { employee_id: 'e-2', shift_date: '2026-12-30', attendance_status: 'week-off', shift_type: null, hub_id: 'h-2', shift_meta: {}, code: 'WO' },
      ],
      crossHubShifts: [
        { employeeId: 'e-1', employeeName: 'Rahul Sharma', date: '2026-12-29', slot: 'D 10-20', fromHubCode: 'BLR-01', toHubCode: 'HYD-01' },
      ],
      counts: { total: 2, day: 1, night: 0, weekOff: 1, leave: 0, crossHub: 1, employeesCovered: 2, hubsCovered: 2 },
      errors: [],
      warnings: [],
    });
    mockPublishRosterPlan.mockResolvedValueOnce({
      plan_id: 'plan-99',
      entries_saved: 2,
      ghosts_cleared: 0,
      premarked_count: 1,
    });

    const hubMap = new Map([
      ['h-1', { id: 'h-1', hub_code: 'BLR-01', name: 'Indiranagar' }],
      ['h-2', { id: 'h-2', hub_code: 'HYD-01', name: 'Madhapur' }],
    ]);

    render(
      <RosterManagerModal employees={EMPLOYEES} hubMap={hubMap} onClose={vi.fn()} onPublishComplete={onPublishComplete} />
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Upload roster' }));

    const fileInput = screen.getByLabelText(/Upload roster Excel file/i);
    const fakeFile = new File(['dummy'], 'roster.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fakeFile.arrayBuffer = vi.fn().mockResolvedValue(new ArrayBuffer(8));

    fireEvent.change(fileInput, { target: { files: [fakeFile] } });

    await waitFor(() => {
      expect(mockParseRosterWorkbook).toHaveBeenCalledWith(expect.objectContaining({ hubMap }));
      expect(screen.getByText(/1 cross-hub shift detected/i)).toBeInTheDocument();
      expect(screen.getByText(/Rahul Sharma \(BLR-01 → HYD-01\)/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Publish roster \(2\)/i })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole('button', { name: /Publish roster \(2\)/i }));

    await waitFor(() => {
      expect(mockPublishRosterPlan).toHaveBeenCalledTimes(1);
      expect(onPublishComplete).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Roster published successfully/i)).toBeInTheDocument();
    });
  });

  it('blocks publishing when dry-run preview reports validation errors', async () => {
    mockParseRosterWorkbook.mockResolvedValueOnce({
      dateFrom: '2026-12-29',
      dateTo: '2026-12-30',
      dates: ['2026-12-29', '2026-12-30'],
      entries: [],
      counts: { total: 0, day: 0, night: 0, weekOff: 0, leave: 0, employeesCovered: 0, hubsCovered: 0 },
      errors: [{ rowNumber: 6, reason: 'Row 6: Invalid value "BAD". Allowed: D, N, WO, L.' }],
      warnings: [],
    });

    render(
      <RosterManagerModal employees={EMPLOYEES} onClose={vi.fn()} onPublishComplete={vi.fn()} />
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Upload roster' }));
    const fileInput = screen.getByLabelText(/Upload roster Excel file/i);
    const fakeFile = new File(['dummy'], 'bad.xlsx');
    fakeFile.arrayBuffer = vi.fn().mockResolvedValue(new ArrayBuffer(8));
    fireEvent.change(fileInput, { target: { files: [fakeFile] } });

    await waitFor(() => {
      expect(screen.getByText(/1 blocking issue/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Publish roster/i })).toBeDisabled();
    });
  });
});
