import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import AttendanceGrid from './AttendanceGrid';
import { formatCopyHeaderDate } from './utils/unmarkedAttendanceCopyUtils';

describe('AttendanceGrid Copy Unmarked Button (Desktop)', () => {
  const employees = [
    { id: 'emp-1', full_name: 'Rahul Sharma', emp_code: 'EMP042', hubs: { id: 'h1', name: 'Koramangala', hub_code: 'BLR-H1' } },
    { id: 'emp-2', full_name: 'Priya Nair', emp_code: 'EMP089', hubs: { id: 'h2', name: 'Andheri', hub_code: 'MUM-H1' } },
  ];

  // Today = 2026-12-02 (IST):
  //   2026-11-29 (3 days old) -> eligible
  //   2026-11-30 (2 days old) -> eligible
  //   2026-12-01 (yesterday)  -> NOT eligible
  //   2026-12-02 (today)      -> NOT eligible
  const dateRange = ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'];

  const getCellData = (empId, date) => ({
    employee_id: empId,
    shift_date: date,
    attendance_status: date === '2026-11-29' ? 'present' : 'null',
    has_pending_edit: false,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T10:00:00+05:30'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('hides Copy buttons when canCopyUnmarked is false (Contributor / Viewer)', () => {
    const html = renderToStaticMarkup(
      <AttendanceGrid
        employees={employees}
        dateRange={dateRange}
        getCellData={getCellData}
        hubMap={new Map()}
        isLoading={false}
        onCellClick={vi.fn()}
        canCopyUnmarked={false}
        unmarkedCountsByDate={{ '2026-11-29': 0, '2026-11-30': 2 }}
        onCopyUnmarked={vi.fn()}
      />
    );

    expect(html).not.toContain('attendance-grid__copy-btn');
  });

  it('shows Copy buttons ONLY on 2+ days old dates for Editor+ users', () => {
    const html = renderToStaticMarkup(
      <AttendanceGrid
        employees={employees}
        dateRange={dateRange}
        getCellData={getCellData}
        hubMap={new Map()}
        isLoading={false}
        onCellClick={vi.fn()}
        canCopyUnmarked={true}
        unmarkedCountsByDate={{ '2026-11-29': 0, '2026-11-30': 2 }}
        onCopyUnmarked={vi.fn()}
      />
    );

    const copyBtnMatches = html.match(/attendance-grid__copy-btn/g) || [];
    expect(copyBtnMatches).toHaveLength(2);

    const nov29Label = formatCopyHeaderDate('2026-11-29');
    const nov30Label = formatCopyHeaderDate('2026-11-30');
    const dec01Label = formatCopyHeaderDate('2026-12-01');
    const dec02Label = formatCopyHeaderDate('2026-12-02');

    // 2026-11-29 has 0 unmarked -> disabled
    expect(html).toContain(`No unmarked attendances for ${nov29Label}`);
    expect(html).toContain('disabled=""');

    // 2026-11-30 has 2 unmarked -> enabled
    expect(html).toContain(`Copy 2 unmarked attendances for ${nov30Label}`);

    // Yesterday & Today must NOT have copy buttons
    expect(html).not.toContain(dec01Label);
    expect(html).not.toContain(dec02Label);
  });

  it('shows copied feedback state when copiedDate matches a column', () => {
    const html = renderToStaticMarkup(
      <AttendanceGrid
        employees={employees}
        dateRange={dateRange}
        getCellData={getCellData}
        hubMap={new Map()}
        isLoading={false}
        onCellClick={vi.fn()}
        canCopyUnmarked={true}
        unmarkedCountsByDate={{ '2026-11-29': 0, '2026-11-30': 2 }}
        copiedDate="2026-11-30"
        onCopyUnmarked={vi.fn()}
      />
    );

    expect(html).toContain('attendance-grid__copy-btn--copied');
    expect(html).toContain('Copied 2 unmarked attendances');
  });

  it('hides Copy buttons while loading', () => {
    const html = renderToStaticMarkup(
      <AttendanceGrid
        employees={employees}
        dateRange={dateRange}
        getCellData={getCellData}
        hubMap={new Map()}
        isLoading={true}
        onCellClick={vi.fn()}
        canCopyUnmarked={true}
        unmarkedCountsByDate={{ '2026-11-30': 2 }}
        onCopyUnmarked={vi.fn()}
      />
    );

    expect(html).not.toContain('attendance-grid__copy-btn');
  });

  it('locks pre-joining cells as non-interactive while allowing cells on/after joining date', () => {
    const joinedMidWeekEmployees = [
      {
        id: 'emp-new',
        full_name: 'New Joinee',
        emp_code: 'EMP999',
        hire_date: '2026-12-01',
        hubs: { id: 'h1', name: 'Koramangala', hub_code: 'BLR-H1' },
      },
    ];
    const unmarkedGetCellData = (empId, date) => ({
      employee_id: empId,
      shift_date: date,
      attendance_status: 'null',
      has_pending_edit: false,
    });

    const html = renderToStaticMarkup(
      <AttendanceGrid
        employees={joinedMidWeekEmployees}
        dateRange={['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']}
        getCellData={unmarkedGetCellData}
        hubMap={new Map()}
        isLoading={false}
        onCellClick={vi.fn()}
      />
    );

    // 2 pre-joining cells (Nov 29, Nov 30) locked with attendance-cell--pre-join & aria-disabled="true"
    const preJoinMatches = html.match(/attendance-cell--pre-join/g) || [];
    expect(preJoinMatches).toHaveLength(2);
    const disabledMatches = html.match(/aria-disabled="true"/g) || [];
    expect(disabledMatches).toHaveLength(2);
    expect(html).toContain('attendance cannot be marked before joining date');

    // 2 post/on-joining cells (Dec 1, Dec 2) remain interactive role="button"
    const interactiveCellMatches = html.match(/role="button"/g) || [];
    expect(interactiveCellMatches).toHaveLength(2);
  });

  it('renders faded attendance-cell--planned for planned Day/Night shifts and normal UI for Week-Off/Leave', () => {
    const plannedGetCellData = (_empId, date) => {
      if (date === '2026-12-01') {
        return { attendance_status: 'present', shift_type: 'day', is_planned_shift: true, is_scheduled_only: true };
      }
      if (date === '2026-12-02') {
        return { attendance_status: 'week-off', is_scheduled_only: true };
      }
      return { attendance_status: 'present', shift_type: 'day', first_login_time: '2026-11-29T04:30:00Z' };
    };

    const html = renderToStaticMarkup(
      <AttendanceGrid
        employees={[employees[0]]}
        dateRange={['2026-11-29', '2026-12-01', '2026-12-02']}
        getCellData={plannedGetCellData}
        hubMap={new Map()}
        isLoading={false}
        onCellClick={vi.fn()}
      />
    );

    expect(html).toContain('attendance-cell--planned');
    expect(html).toContain('Planned: Day Shift (Roster — Not Checked In)');
    expect(html).toContain('attendance-cell--week-off');
    expect(html).toContain('attendance-cell--present');
  });
});
