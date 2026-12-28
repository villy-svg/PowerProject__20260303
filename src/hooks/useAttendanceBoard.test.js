import { describe, it, expect } from 'vitest';
import { resolveAttendanceEmployeeFilters, resolveBoardCellData } from './useAttendanceBoard';

describe('resolveAttendanceEmployeeFilters', () => {
  it('skips when user is null/missing', () => {
    expect(resolveAttendanceEmployeeFilters(null)).toEqual({ skip: true, filters: {} });
  });

  it('grants org-wide scope to master non-viewer roles and vertical editors/admins', () => {
    for (const roleId of ['master_contributor', 'master_editor', 'master_admin']) {
      expect(resolveAttendanceEmployeeFilters({ roleId })).toEqual({ skip: false, filters: {} });
    }
    for (const level of ['editor', 'admin']) {
      expect(
        resolveAttendanceEmployeeFilters({
          roleId: 'vertical_user',
          verticalPermissions: { EMPLOYEES: { level } },
        })
      ).toEqual({ skip: false, filters: {} });
    }
  });

  it('restricts master_viewer and vertical viewer/none to self-only (skips if unlinked)', () => {
    expect(resolveAttendanceEmployeeFilters({ roleId: 'master_viewer', employeeId: 'e1' })).toEqual({
      skip: false,
      filters: { employeeId: 'e1' },
    });
    expect(resolveAttendanceEmployeeFilters({ roleId: 'master_viewer', employeeId: null })).toEqual({
      skip: true,
      filters: {},
    });
    expect(
      resolveAttendanceEmployeeFilters({
        roleId: 'vertical_viewer',
        employeeId: 'e2',
        verticalPermissions: { EMPLOYEES: { level: 'viewer' } },
      })
    ).toEqual({ skip: false, filters: { employeeId: 'e2' } });
    expect(
      resolveAttendanceEmployeeFilters({
        roleId: 'vertical_user',
        verticalPermissions: { EMPLOYEES: { level: 'none' } },
      })
    ).toEqual({ skip: true, filters: {} });
  });

  it('scopes vertical contributors to reporteeEmployeeIds, falling back to employeeId or skip', () => {
    const base = { roleId: 'vertical_contributor', verticalPermissions: { EMPLOYEES: { level: 'contributor' } } };

    expect(resolveAttendanceEmployeeFilters({ ...base, reporteeEmployeeIds: ['e1', 'e2', null] })).toEqual({
      skip: false,
      filters: { employeeIds: ['e1', 'e2'] },
    });
    expect(resolveAttendanceEmployeeFilters({ ...base, reporteeEmployeeIds: [], employeeId: 'e1' })).toEqual({
      skip: false,
      filters: { employeeId: 'e1' },
    });
    expect(resolveAttendanceEmployeeFilters({ ...base, reporteeEmployeeIds: [] })).toEqual({
      skip: true,
      filters: {},
    });
  });

  it('respects explicit feature-level downgrades on canAccessEmployeeAttendanceBoard', () => {
    expect(
      resolveAttendanceEmployeeFilters({
        roleId: 'vertical_editor',
        employeeId: 'e5',
        verticalPermissions: {
          EMPLOYEES: {
            level: 'editor',
            features: { canAccessEmployeeAttendanceBoard: 'viewer' },
          },
        },
      })
    ).toEqual({ skip: false, filters: { employeeId: 'e5' } });

    expect(
      resolveAttendanceEmployeeFilters({
        roleId: 'vertical_admin',
        employeeId: 'e6',
        reporteeEmployeeIds: ['e6', 'e7'],
        verticalPermissions: {
          EMPLOYEES: {
            level: 'admin',
            features: { canAccessEmployeeAttendanceBoard: 'contributor' },
          },
        },
      })
    ).toEqual({ skip: false, filters: { employeeIds: ['e6', 'e7'] } });
  });
});

describe('resolveBoardCellData (faded today/future planned shifts + normal WO/L + live precedence)', () => {
  it('returns faded planned Day/Night (is_planned_shift: true) for today and future dates only', () => {
    const todayCell = resolveBoardCellData({
      employeeId: 'e1',
      date: '2026-12-28',
      todayStr: '2026-12-28',
      live: null,
      scheduled: { attendance_status: 'present', shift_type: 'night', hub_id: 'h1' },
    });
    expect(todayCell).toMatchObject({
      attendance_status: 'present',
      shift_type: 'night',
      is_scheduled_only: true,
      is_planned_shift: true,
    });

    const futureCell = resolveBoardCellData({
      employeeId: 'e1',
      date: '2026-12-29',
      todayStr: '2026-12-28',
      live: null,
      scheduled: {
        attendance_status: 'present',
        shift_type: 'day',
        hub_id: 'h2',
        shift_meta: { slot: 'D 10-20', start: '10:00', end: '20:00' },
      },
    });
    expect(futureCell).toMatchObject({
      attendance_status: 'present',
      shift_type: 'day',
      hub_id: 'h2',
      shift_meta: { slot: 'D 10-20', start: '10:00', end: '20:00' },
      is_scheduled_only: true,
      is_planned_shift: true,
    });
  });

  it('never shows planned Day/Night on past dates so missed attendance stays unmarked (null)', () => {
    const pastCell = resolveBoardCellData({
      employeeId: 'e1',
      date: '2026-12-27',
      todayStr: '2026-12-28',
      live: null,
      scheduled: { attendance_status: 'present', shift_type: 'day', hub_id: 'h1' },
    });
    expect(pastCell.attendance_status).toBe('null');
    expect(pastCell.is_planned_shift).toBeUndefined();
  });

  it('keeps week-off and leave schedule fallbacks in normal UI (not is_planned_shift)', () => {
    const wo = resolveBoardCellData({
      employeeId: 'e1',
      date: '2026-12-30',
      todayStr: '2026-12-28',
      live: null,
      scheduled: { attendance_status: 'week-off', hub_id: 'h1' },
    });
    expect(wo).toMatchObject({ attendance_status: 'week-off', is_scheduled_only: true });
    expect(wo.is_planned_shift).toBeUndefined();

    const leave = resolveBoardCellData({
      employeeId: 'e1',
      date: '2026-12-31',
      todayStr: '2026-12-28',
      live: null,
      scheduled: { attendance_status: 'leave', hub_id: 'h1' },
    });
    expect(leave).toMatchObject({ attendance_status: 'leave', is_scheduled_only: true });
    expect(leave.is_planned_shift).toBeUndefined();
  });

  it('always lets actual punch-in override planned Day/Night, week-off, or leave', () => {
    const cell = resolveBoardCellData({
      employeeId: 'e1',
      date: '2026-12-30',
      todayStr: '2026-12-28',
      live: {
        employee_id: 'e1',
        shift_date: '2026-12-30',
        attendance_status: 'present',
        shift_type: 'day',
        first_login_time: '2026-12-30T04:30:00Z',
        marked_source: 'self_checkin',
      },
      scheduled: { attendance_status: 'present', shift_type: 'night', hub_id: 'h1' },
    });
    expect(cell.attendance_status).toBe('present');
    expect(cell.shift_type).toBe('day');
    expect(cell.is_scheduled_only).toBeUndefined();
    expect(cell.is_planned_shift).toBeUndefined();
  });
});
