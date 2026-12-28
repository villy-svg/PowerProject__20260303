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

  it('opens on Roster View by default, highlights JM1 rows, and restricts tabs by role', async () => {
    const employeesWithRoles = [
      ...EMPLOYEES,
      { id: 'e-3', emp_code: 'PP-103', full_name: 'JM1 Lead', hub_id: 'h-1', hubs: { id: 'h-1', hub_code: 'BLR-01', name: 'Indiranagar' }, employee_roles: { role_code: 'JM1' } },
      { id: 'e-4', emp_code: 'PP-104', full_name: 'Senior Manager', hub_id: 'h-multi', hubs: { id: 'h-multi', hub_code: 'MULTI-BLR', name: 'Multi BLR' }, employee_roles: { role_code: 'JM2' } },
      { id: 'e-5', emp_code: 'PP-105', full_name: 'Multi Staff', hub_id: 'h-multi', hubs: { id: 'h-multi', hub_code: 'MULTI-BLR', name: 'Multi BLR' }, employee_roles: { role_code: 'OP' } },
    ];
    mockFetchApprovedRosterMap.mockResolvedValueOnce(
      new Map([['e-3_2026-12-29', { attendance_status: 'present', shift_type: 'day' }]])
    );

    render(
      <RosterManagerModal
        employees={employeesWithRoles}
        initialStartDate="2026-12-29"
        initialEndDate="2026-12-31"
        canDownload={true}
        canUpload={false}
        onClose={vi.fn()}
        onPublishComplete={vi.fn()}
      />
    );

    // Editor sees Roster View + Download Template, but NOT Upload Roster
    expect(screen.getByRole('tab', { name: 'Roster View' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Download Template' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Upload Roster' })).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('JM1 Lead')).toBeInTheDocument();
      expect(screen.getByText('Senior Manager')).toBeInTheDocument();
    });
    // Non-JM2/JM3 staff on virtual hub MULTI-BLR are excluded from hub roster
    expect(screen.queryByText('Multi Staff')).not.toBeInTheDocument();
    // JM1 row gets subtle highlight class
    expect(screen.getByText('JM1 Lead').closest('tr')).toHaveClass('roster-matrix__row--jm1');
    // Separate JM2/JM3 section does not expose "JM2" or "JM3" label text
    expect(screen.queryByText(/JM2|JM3/i)).not.toBeInTheDocument();
  });

  it('shows all-hubs summary and triggers template download', async () => {
    render(<RosterManagerModal employees={EMPLOYEES} onClose={vi.fn()} onPublishComplete={vi.fn()} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Download Template' }));
    expect(screen.getByText(/All Hubs \(2 hubs · 2 employees\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Download Template/i }));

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
        { employee_id: 'e-1', shift_date: '2026-12-29', attendance_status: 'present', shift_type: 'day', hub_id: 'h-1', code: 'D' },
        { employee_id: 'e-2', shift_date: '2026-12-30', attendance_status: 'week-off', shift_type: null, hub_id: 'h-2', code: 'WO' },
      ],
      counts: { total: 2, day: 1, night: 0, weekOff: 1, leave: 0, employeesCovered: 2, hubsCovered: 2 },
      errors: [],
      warnings: [],
    });
    mockPublishRosterPlan.mockResolvedValueOnce({
      plan_id: 'plan-99',
      entries_saved: 2,
      ghosts_cleared: 0,
      premarked_count: 1,
    });

    render(
      <RosterManagerModal employees={EMPLOYEES} onClose={vi.fn()} onPublishComplete={onPublishComplete} />
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Upload Roster' }));

    const fileInput = screen.getByLabelText(/Upload roster Excel file/i);
    const fakeFile = new File(['dummy'], 'roster.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fakeFile.arrayBuffer = vi.fn().mockResolvedValue(new ArrayBuffer(8));

    fireEvent.change(fileInput, { target: { files: [fakeFile] } });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Publish Roster \(2\)/i })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole('button', { name: /Publish Roster \(2\)/i }));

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

    fireEvent.click(screen.getByRole('tab', { name: 'Upload Roster' }));
    const fileInput = screen.getByLabelText(/Upload roster Excel file/i);
    const fakeFile = new File(['dummy'], 'bad.xlsx');
    fakeFile.arrayBuffer = vi.fn().mockResolvedValue(new ArrayBuffer(8));
    fireEvent.change(fileInput, { target: { files: [fakeFile] } });

    await waitFor(() => {
      expect(screen.getByText(/1 blocking issue/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Publish Roster/i })).toBeDisabled();
    });
  });
});
