import { describe, it, expect } from 'vitest';
import { resolveAttendanceEmployeeFilters } from './useAttendanceBoard';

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
