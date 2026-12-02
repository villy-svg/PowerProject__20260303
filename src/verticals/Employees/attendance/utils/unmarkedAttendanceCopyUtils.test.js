import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  isDateEligibleForUnmarkedCopy,
  isCellUnmarked,
  getUnmarkedEmployeesForDate,
  formatCopyHeaderDate,
  formatUnmarkedAttendanceClipboardText,
  copyTextToClipboard,
} from './unmarkedAttendanceCopyUtils';
import { hasAttendanceBoardEditorAccess } from '../../../../services/employees/unmarkedAttendanceTaskService';

describe('unmarkedAttendanceCopyUtils', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('isDateEligibleForUnmarkedCopy', () => {
    const today = '2026-12-02';

    it('returns true for dates 2 or more days old', () => {
      expect(isDateEligibleForUnmarkedCopy('2026-11-30', today)).toBe(true);
      expect(isDateEligibleForUnmarkedCopy('2026-11-25', today)).toBe(true);
    });

    it('returns false for today, yesterday, and future dates', () => {
      expect(isDateEligibleForUnmarkedCopy('2026-12-01', today)).toBe(false);
      expect(isDateEligibleForUnmarkedCopy('2026-12-02', today)).toBe(false);
      expect(isDateEligibleForUnmarkedCopy('2026-12-05', today)).toBe(false);
    });

    it('returns false for missing inputs', () => {
      expect(isDateEligibleForUnmarkedCopy('', today)).toBe(false);
      expect(isDateEligibleForUnmarkedCopy('2026-11-30', '')).toBe(false);
    });
  });

  describe('isCellUnmarked & getUnmarkedEmployeesForDate', () => {
    it('identifies missing or null status as unmarked', () => {
      expect(isCellUnmarked(null)).toBe(true);
      expect(isCellUnmarked({})).toBe(true);
      expect(isCellUnmarked({ attendance_status: 'null' })).toBe(true);
      expect(isCellUnmarked({ attendance_status: 'present' })).toBe(false);
      expect(isCellUnmarked({ attendance_status: 'absent' })).toBe(false);
      expect(isCellUnmarked({ attendance_status: 'week-off' })).toBe(false);
    });

    it('filters only unmarked employees for a given date', () => {
      const employees = [
        { id: 'e1', full_name: 'Asha' },
        { id: 'e2', full_name: 'Bala' },
        { id: 'e3', full_name: 'Chitra' },
      ];
      const getCellData = (empId) => ({
        attendance_status: empId === 'e2' ? 'present' : 'null',
      });

      const unmarked = getUnmarkedEmployeesForDate(employees, '2026-11-30', getCellData);
      expect(unmarked.map((e) => e.id)).toEqual(['e1', 'e3']);
    });

    it('excludes employees whose joining date is strictly after the target date', () => {
      const employees = [
        { id: 'e1', full_name: 'Joined Earlier', hire_date: '2026-11-01' },
        { id: 'e2', full_name: 'Joined Same Day', hire_date: '2026-11-30' },
        { id: 'e3', full_name: 'Joined Later', hire_date: '2026-12-01' },
        { id: 'e4', full_name: 'No Hire Date', hire_date: null, doj: null },
      ];
      const getCellData = () => ({ attendance_status: 'null' });

      const unmarked = getUnmarkedEmployeesForDate(employees, '2026-11-30', getCellData);
      expect(unmarked.map((e) => e.id)).toEqual(['e1', 'e2', 'e4']);
    });
  });

  describe('formatUnmarkedAttendanceClipboardText', () => {
    const sampleEmployees = [
      { id: 'e1', full_name: 'Rahul Sharma', emp_code: 'EMP042', hubs: { name: 'Koramangala', hub_code: 'BLR-H1' } },
      { id: 'e2', full_name: 'Amit Verma', emp_code: 'EMP105', hubs: null },
      { id: 'e3', full_name: 'Priya Nair', emp_code: 'EMP089', hubs: { name: 'Andheri', hub_code: 'MUM-H1' } },
      { id: 'e4', full_name: 'Ananya Rao', emp_code: 'EMP011', hubs: { name: 'Koramangala', hub_code: 'BLR-H1' } },
    ];

    it('groups by hub code (Unassigned last), lists hub code first then employee name, and omits employee codes', () => {
      const text = formatUnmarkedAttendanceClipboardText('2026-11-30', sampleEmployees);
      const expectedDate = formatCopyHeaderDate('2026-11-30');
      expect(text).toContain(`Unmarked Attendance — ${expectedDate} (4)`);

      const blrIdx = text.indexOf('BLR-H1 (2)');
      const mumIdx = text.indexOf('MUM-H1 (1)');
      const unassignedIdx = text.indexOf('Unassigned (1)');

      expect(blrIdx).toBeGreaterThan(-1);
      expect(mumIdx).toBeGreaterThan(blrIdx);
      expect(unassignedIdx).toBeGreaterThan(mumIdx);

      // Hub code first, then employee name (sorted alphabetically within hub)
      expect(text).toContain('1. BLR-H1 — Ananya Rao');
      expect(text).toContain('2. BLR-H1 — Rahul Sharma');
      expect(text).toContain('1. MUM-H1 — Priya Nair');
      expect(text).toContain('1. Unassigned — Amit Verma');

      // Employee codes must never appear
      expect(text).not.toContain('EMP042');
      expect(text).not.toContain('EMP105');
      expect(text).not.toContain('EMP089');
      expect(text).not.toContain('EMP011');
    });

    it('handles empty unmarked list gracefully', () => {
      const text = formatUnmarkedAttendanceClipboardText('2026-11-30', []);
      const expectedDate = formatCopyHeaderDate('2026-11-30');
      expect(text).toBe(`Unmarked Attendance — ${expectedDate} (0)\nNone`);
    });
  });

  describe('copyTextToClipboard', () => {
    it('writes to navigator.clipboard when available', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      });

      const ok = await copyTextToClipboard('hello');
      expect(ok).toBe(true);
      expect(writeText).toHaveBeenCalledWith('hello');
    });
  });

  describe('RBAC guard: hasAttendanceBoardEditorAccess (vertical & feature intersection)', () => {
    it('allows master_admin and master_editor, blocks master_contributor and master_viewer', () => {
      expect(hasAttendanceBoardEditorAccess({ roleId: 'master_admin' })).toBe(true);
      expect(hasAttendanceBoardEditorAccess({ roleId: 'master_editor' })).toBe(true);
      expect(hasAttendanceBoardEditorAccess({ roleId: 'master_contributor' })).toBe(false);
      expect(hasAttendanceBoardEditorAccess({ roleId: 'master_viewer' })).toBe(false);
    });

    it('requires Editor+ on BOTH Employees vertical and Attendance Board feature', () => {
      expect(
        hasAttendanceBoardEditorAccess({
          roleId: 'vertical_editor',
          verticalPermissions: {
            EMPLOYEES: { level: 'editor', features: { canAccessEmployeeAttendanceBoard: 'editor' } },
          },
        })
      ).toBe(true);

      expect(
        hasAttendanceBoardEditorAccess({
          roleId: 'vertical_admin',
          verticalPermissions: {
            EMPLOYEES: { level: 'admin', features: {} },
          },
        })
      ).toBe(true);

      // Vertical is editor, but feature downgraded to contributor -> blocked
      expect(
        hasAttendanceBoardEditorAccess({
          roleId: 'vertical_editor',
          verticalPermissions: {
            EMPLOYEES: { level: 'editor', features: { canAccessEmployeeAttendanceBoard: 'contributor' } },
          },
        })
      ).toBe(false);

      // Feature is editor, but vertical is contributor -> blocked by intersection
      expect(
        hasAttendanceBoardEditorAccess({
          roleId: 'vertical_contributor',
          verticalPermissions: {
            EMPLOYEES: { level: 'contributor', features: { canAccessEmployeeAttendanceBoard: 'editor' } },
          },
        })
      ).toBe(false);

      // Explicit feature 'none' override on admin vertical -> blocked
      expect(
        hasAttendanceBoardEditorAccess({
          roleId: 'vertical_admin',
          verticalPermissions: {
            EMPLOYEES: { level: 'admin', features: { canAccessEmployeeAttendanceBoard: 'none' } },
          },
        })
      ).toBe(false);
    });
  });
});
