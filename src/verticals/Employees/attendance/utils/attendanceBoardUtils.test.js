import { describe, it, expect } from 'vitest';
import {
  buildHubOptions,
  buildAttendanceSearchRecords,
  filterAndSortBoardEmployees,
} from './attendanceBoardUtils';

const SAMPLE_EMPLOYEES = [
  { id: 'e1', full_name: 'Zara', emp_code: 'EMP-1', hub_id: 'h2', hubs: { id: 'h2', name: 'Beta Hub', hub_code: 'BET' }, departments: { dept_code: 'OPS' } },
  { id: 'e2', full_name: 'Amit', emp_code: 'EMP-2', hub_id: 'h1', hubs: { id: 'h1', name: 'Alpha Hub', hub_code: 'ALP' }, departments: { dept_code: 'HR' } },
  { id: 'e3', full_name: 'Neha', emp_code: 'EMP-3', hub_id: null, hubs: null, departments: null },
  { id: 'e4', full_name: 'Bala', emp_code: 'EMP-4', hub_id: 'h1', hubs: { id: 'h1', name: 'Alpha Hub', hub_code: 'ALP' }, departments: { dept_code: 'OPS' } },
];

describe('attendanceBoardUtils', () => {
  it('buildHubOptions deduplicates, sorts by label, and prepends All Hubs', () => {
    expect(buildHubOptions(SAMPLE_EMPLOYEES)).toEqual([
      { value: '', label: 'All Hubs' },
      { value: 'h1', label: 'ALP' },
      { value: 'h2', label: 'BET' },
    ]);
    expect(buildHubOptions([])).toEqual([{ value: '', label: 'All Hubs' }]);
  });

  it('buildAttendanceSearchRecords summarizes statuses, pending edits, unmarked counts, and omits raw emp_code', () => {
    const map = {
      'e1_2026-12-01': { attendance_status: 'present', shift_type: 'day', has_pending_edit: true },
      'e1_2026-12-02': { attendance_status: 'week-off' },
      'e1_2026-12-03': { attendance_status: 'leave' },
      'e1_2026-12-04': { attendance_status: 'no-show' },
    };
    const getCellData = (empId, date) => map[`${empId}_${date}`] || { attendance_status: 'null' };
    const dates = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];

    const [zara, amit] = buildAttendanceSearchRecords([SAMPLE_EMPLOYEES[0], SAMPLE_EMPLOYEES[1]], dates, getCellData);

    expect(zara.emp_code).toBeUndefined();
    expect(zara.description).toBe('EMP-1 · 1P · 1WO · 1L · 1A · 1 Pending');
    expect(zara.search_text).toContain('present');
    expect(zara.search_text).toContain('day');
    expect(zara.search_text).toContain('wo');
    expect(zara.search_text).toContain('no-show');
    expect(zara.search_text).toContain('pending');

    expect(amit.description).toBe('EMP-2 · 4 Unmarked');
    expect(amit.search_text).toContain('unmarked');
  });

  it('filterAndSortBoardEmployees filters by hub and sorts unassigned last when grouped', () => {
    expect(filterAndSortBoardEmployees(SAMPLE_EMPLOYEES, 'h1', false).map((e) => e.id)).toEqual(['e2', 'e4']);
    expect(filterAndSortBoardEmployees(SAMPLE_EMPLOYEES, '', false).map((e) => e.id)).toEqual(['e1', 'e2', 'e3', 'e4']);
    expect(filterAndSortBoardEmployees(SAMPLE_EMPLOYEES, '', true).map((e) => e.id)).toEqual(['e2', 'e4', 'e1', 'e3']);
  });
});
