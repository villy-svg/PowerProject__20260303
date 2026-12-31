import { describe, it, expect, vi } from 'vitest';

vi.mock('../core/supabaseClient', () => ({
  supabase: { rpc: vi.fn() },
}));

import {
  ATTENDANCE_TASK_TYPES,
  isAttendanceClosureTask,
  getAttendanceStatusBadgeTone,
  getSubjectAttendanceWarningText,
  isSubjectEmployeeOfAttendanceTask,
  canMarkAttendanceTask,
  canReviewAttendanceTask,
  isAttendanceClosureVisibleToUser,
  toAttendanceOptionValue,
} from './unmarkedAttendanceTaskService';

const makeLeaveTask = (overrides = {}) => ({
  id: 'task-leave-1',
  stageId: 'BACKLOG',
  assigned_to: 'mgr-1',
  metadata: {
    type: ATTENDANCE_TASK_TYPES.LEAVE_APPLICATION,
    employee_id: 'emp-1',
    employee_name: 'Rahul Sharma',
    shift_date: '2027-01-12',
    suggested_status: 'leave',
    leave_type: 'PL',
    leave_reason: 'Family wedding out of town',
    ...(overrides.metadata || {}),
  },
  ...overrides,
});

describe('unmarkedAttendanceTaskService — LEAVE_APPLICATION support', () => {
  it('recognizes LEAVE_APPLICATION as an attendance closure task', () => {
    expect(isAttendanceClosureTask(makeLeaveTask())).toBe(true);
    expect(isAttendanceClosureTask({ metadata: { type: ATTENDANCE_TASK_TYPES.UNMARKED } })).toBe(true);
    expect(isAttendanceClosureTask({ metadata: { type: ATTENDANCE_TASK_TYPES.CONSECUTIVE_WEEKOFF } })).toBe(true);
    expect(isAttendanceClosureTask({ metadata: { type: 'OTHER' } })).toBe(false);
    expect(isAttendanceClosureTask(null)).toBe(false);
  });

  it('maps attendance statuses to unified 4-color semantic tones (§7)', () => {
    expect(getAttendanceStatusBadgeTone('present')).toBe('success');
    expect(getAttendanceStatusBadgeTone('present-day')).toBe('success');
    expect(getAttendanceStatusBadgeTone('present-night')).toBe('success');
    expect(getAttendanceStatusBadgeTone('leave')).toBe('warning');
    expect(getAttendanceStatusBadgeTone('week-off')).toBe('neutral');
    expect(getAttendanceStatusBadgeTone('absent')).toBe('danger');
    expect(getAttendanceStatusBadgeTone('no-show')).toBe('danger');
    expect(getAttendanceStatusBadgeTone(null)).toBe('neutral');
  });

  it('pre-selects leave option when suggested_status is leave', () => {
    expect(toAttendanceOptionValue('leave')).toBe('leave');
    expect(toAttendanceOptionValue(null)).toBe('absent');
  });

  it('returns tailored subject awareness text for LEAVE_APPLICATION', () => {
    const text = getSubjectAttendanceWarningText(makeLeaveTask());
    expect(text).toMatch(/Leave request for .*12 Jan,? 2027.*sent to your manager for review/i);
    expect(text).not.toMatch(/unmarked/i);
  });

  it('enforces RBAC & self-action blocks on Maker (canMarkAttendanceTask)', () => {
    const task = makeLeaveTask();
    // Subject employee cannot self-mark even with contributor access
    const subjectUser = {
      id: 'u-emp-1',
      employeeId: 'emp-1',
      roleId: 'custom',
      verticalPermissions: { EMPLOYEES: { level: 'contributor', features: {} } },
    };
    expect(isSubjectEmployeeOfAttendanceTask(task, subjectUser)).toBe(true);
    expect(canMarkAttendanceTask(task, subjectUser)).toBe(false);
    expect(isAttendanceClosureVisibleToUser(task, subjectUser)).toBe(true);

    // Assigned manager with Viewer on Attendance Board is blocked
    const viewerMgr = {
      id: 'u-mgr-1',
      employeeId: 'mgr-1',
      roleId: 'custom',
      verticalPermissions: {
        EMPLOYEES: { level: 'contributor', features: { canAccessEmployeeAttendanceBoard: 'viewer' } },
      },
    };
    expect(canMarkAttendanceTask(task, viewerMgr)).toBe(false);

    // Assigned manager with Contributor on Attendance Board can mark
    const contribMgr = {
      id: 'u-mgr-1',
      employeeId: 'mgr-1',
      roleId: 'custom',
      verticalPermissions: {
        EMPLOYEES: { level: 'contributor', features: { canAccessEmployeeAttendanceBoard: 'contributor' } },
      },
    };
    expect(canMarkAttendanceTask(task, contribMgr)).toBe(true);

    // Upward reporting manager with Editor on Attendance Board can mark
    const upwardEditor = {
      id: 'u-dir-1',
      employeeId: 'dir-1',
      roleId: 'custom',
      reporteeEmployeeIds: ['dir-1', 'mgr-1', 'emp-1'],
      verticalPermissions: {
        EMPLOYEES: { level: 'editor', features: {} },
      },
    };
    expect(canMarkAttendanceTask(task, upwardEditor)).toBe(true);

    // Master Admin can always mark in BACKLOG
    expect(canMarkAttendanceTask(task, { id: 'u-ma', roleId: 'master_admin' })).toBe(true);
  });

  it('enforces Maker-Checker separation & Editor+ gate on Checker (canReviewAttendanceTask)', () => {
    const reviewTask = makeLeaveTask({
      stageId: 'REVIEW',
      metadata: {
        type: ATTENDANCE_TASK_TYPES.LEAVE_APPLICATION,
        employee_id: 'emp-1',
        maker_user_id: 'u-mgr-1',
        suggested_status: 'leave',
      },
    });

    // Maker cannot self-approve
    expect(
      canReviewAttendanceTask(reviewTask, {
        id: 'u-mgr-1',
        employeeId: 'mgr-1',
        roleId: 'master_editor',
      })
    ).toBe(false);

    // Subject employee cannot self-approve even if Editor
    expect(
      canReviewAttendanceTask(reviewTask, {
        id: 'u-emp-1',
        employeeId: 'emp-1',
        roleId: 'master_editor',
      })
    ).toBe(false);

    // Independent Editor can review
    expect(
      canReviewAttendanceTask(reviewTask, {
        id: 'u-checker-1',
        employeeId: 'chk-1',
        roleId: 'custom',
        verticalPermissions: { EMPLOYEES: { level: 'editor', features: {} } },
      })
    ).toBe(true);

    // Downgraded Attendance Board feature blocks review
    expect(
      canReviewAttendanceTask(reviewTask, {
        id: 'u-checker-2',
        employeeId: 'chk-2',
        roleId: 'custom',
        verticalPermissions: {
          EMPLOYEES: { level: 'editor', features: { canAccessEmployeeAttendanceBoard: 'contributor' } },
        },
      })
    ).toBe(false);
  });
});
