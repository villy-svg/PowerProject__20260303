import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import AttendanceMobileList from './AttendanceMobileList';

vi.mock('../../../components/ui/BaseDropdown', () => ({
  default: ({ value, placeholder }) => <div data-testid="mock-dropdown">{value || placeholder}</div>,
}));

const EMPLOYEES = [
  {
    id: 'e1',
    full_name: 'Aarav Sharma',
    emp_code: 'EMP001',
    hubs: { id: 'h1', hub_code: 'BLR1', name: 'Koramangala' },
    hire_date: '2026-01-01',
  },
  {
    id: 'e2',
    full_name: 'Meera Nair',
    emp_code: 'EMP002',
    hubs: { id: 'h2', hub_code: 'BLR2', name: 'Indiranagar' },
    hire_date: '2026-01-01',
  },
];

const DATE_RANGE = ['2026-12-20', '2026-12-21'];

describe('AttendanceMobileList — sleek tiles', () => {
  it('renders sleek single-line metadata, compact status labels, and history chevron', () => {
    const onCellClick = vi.fn();
    const onSelectEmployee = vi.fn();
    const getCellData = (empId) => {
      if (empId === 'e1') {
        return {
          attendance_status: 'present',
          shift_type: 'day',
          has_pending_edit: true,
        };
      }
      return {
        attendance_status: 'no-call-no-show',
        has_pending_edit: false,
      };
    };

    render(
      <AttendanceMobileList
        employees={EMPLOYEES}
        dateRange={DATE_RANGE}
        getCellData={getCellData}
        hubMap={new Map()}
        isLoading={false}
        onCellClick={onCellClick}
        onSelectEmployee={onSelectEmployee}
      />
    );

    expect(screen.getByText('Aarav Sharma')).toBeTruthy();
    expect(screen.getByText('EMP001 · BLR1')).toBeTruthy();
    expect(screen.getByText('Present')).toBeTruthy();
    expect(screen.getByText('NCNS')).toBeTruthy();
    expect(screen.getByLabelText('Pending approval')).toBeTruthy();

    // Tapping history chevron switches to employee timeline without opening edit modal
    fireEvent.click(screen.getByRole('button', { name: /view aarav sharma history/i }));
    expect(onSelectEmployee).toHaveBeenCalledWith('e1');
    expect(onCellClick).not.toHaveBeenCalled();
  });

  it('triggers onCellClick when tapping an unlocked employee row', () => {
    const onCellClick = vi.fn();
    render(
      <AttendanceMobileList
        employees={EMPLOYEES}
        dateRange={DATE_RANGE}
        getCellData={() => ({ attendance_status: 'week-off' })}
        hubMap={new Map()}
        isLoading={false}
        onCellClick={onCellClick}
      />
    );

    fireEvent.click(screen.getByText('Aarav Sharma'));
    expect(onCellClick).toHaveBeenCalledWith('e1', '2026-12-20');
  });

  it('renders calm By-Employee summary stats with zero-count metrics muted', () => {
    render(
      <AttendanceMobileList
        employees={EMPLOYEES}
        dateRange={DATE_RANGE}
        getCellData={(_empId, date) => (
          date === '2026-12-20' ? { attendance_status: 'present' } : { attendance_status: 'null' }
        )}
        hubMap={new Map()}
        isLoading={false}
        onCellClick={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('tab', { name: /by employee/i }));
    expect(screen.getByText('2d')).toBeTruthy();
    expect(screen.getByText('1 P').className).not.toContain('attendance-emp-stat--zero');
    expect(screen.getByText('0 WO').className).toContain('attendance-emp-stat--zero');
    expect(screen.getByText('0 L').className).toContain('attendance-emp-stat--zero');
    expect(screen.getByText('0 A').className).toContain('attendance-emp-stat--zero');
  });

  it('separates shift time from identity metadata and mutes zero-count filter chips', () => {
    render(
      <AttendanceMobileList
        employees={EMPLOYEES}
        dateRange={DATE_RANGE}
        getCellData={(empId) => (
          empId === 'e1'
            ? {
                attendance_status: 'present',
                shift_type: 'day',
                first_login_time: '2026-12-20T04:39:00.000Z', // 10:09 IST
                logout_time: '2026-12-20T14:35:00.000Z',      // 20:05 IST
              }
            : { attendance_status: 'null' }
        )}
        hubMap={new Map()}
        isLoading={false}
        onCellClick={vi.fn()}
      />
    );

    // Identity metadata stays clean on the left without shift times concatenated
    expect(screen.getByText('EMP001 · BLR1')).toBeTruthy();
    // Shift time is paired with status in the right column
    expect(screen.getByText('10:09–20:05').className).toContain('attendance-list-item__time-range');
    // Unmarked status stays visually quiet
    expect(screen.getByText('—').closest('.attendance-list-item__status-label').className)
      .toContain('attendance-list-item__status-label--unmarked');
    // Zero-count status filter chips are muted while populated chips stay crisp
    expect(screen.getByRole('button', { name: 'Present 1' }).className)
      .not.toContain('attendance-summary-pill--zero');
    expect(screen.getByRole('button', { name: 'Leave 0' }).className)
      .toContain('attendance-summary-pill--zero');
  });

  it('renders faded Planned rows without inflating actual Present counts', () => {
    render(
      <AttendanceMobileList
        employees={EMPLOYEES}
        dateRange={DATE_RANGE}
        getCellData={(empId) => (
          empId === 'e1'
            ? { attendance_status: 'present', shift_type: 'night', is_planned_shift: true, is_scheduled_only: true }
            : { attendance_status: 'week-off', is_scheduled_only: true }
        )}
        hubMap={new Map()}
        isLoading={false}
        onCellClick={vi.fn()}
      />
    );

    // Actual Present count stays 0 while conditional Planned 1 chip appears
    expect(screen.getByRole('button', { name: 'Present 0' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Planned 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'WO 1' })).toBeTruthy();

    const plannedRow = screen.getByText('Aarav Sharma').closest('.attendance-list-item');
    expect(plannedRow.className).toContain('attendance-list-item--planned');
    expect(screen.getByText('Planned')).toBeTruthy();

    const woRow = screen.getByText('Meera Nair').closest('.attendance-list-item');
    expect(woRow.className).toContain('attendance-list-item--week-off');
    expect(woRow.className).not.toContain('attendance-list-item--planned');
  });
});
