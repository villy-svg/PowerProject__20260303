import { describe, it, expect } from 'vitest';
import { taskUtils } from './taskUtils';

describe('taskUtils', () => {
  describe('isAssignee, isManager, isCreator', () => {
    it('matches assignees by employeeId or auth user id and handles empty inputs', () => {
      const task = { assigned_to: ['emp-1', 'user-2'] };
      expect(taskUtils.isAssignee(task, { employeeId: 'emp-1', id: 'user-99' })).toBe(true);
      expect(taskUtils.isAssignee(task, { employeeId: 'emp-99', id: 'user-2' })).toBe(true);
      expect(taskUtils.isAssignee(task, { employeeId: 'emp-99', id: 'user-99' })).toBe(false);
      expect(taskUtils.isAssignee({ assigned_to: [] }, { id: 'user-2' })).toBe(false);
      expect(taskUtils.isAssignee(null, { id: 'user-2' })).toBe(false);
    });

    it('identifies managers strictly above seniority level 6', () => {
      expect(taskUtils.isManager({ seniority: 7 })).toBe(true);
      expect(taskUtils.isManager({ seniority: 10 })).toBe(true);
      expect(taskUtils.isManager({ seniority: 6 })).toBe(false);
      expect(taskUtils.isManager({ seniority: 1 })).toBe(false);
      expect(taskUtils.isManager(null)).toBe(false);
    });

    it('checks creator ownership across camelCase and snake_case fields', () => {
      expect(taskUtils.isCreator({ createdBy: 'u-1' }, { id: 'u-1' })).toBe(true);
      expect(taskUtils.isCreator({ created_by: 'u-1' }, { id: 'u-1' })).toBe(true);
      expect(taskUtils.isCreator({ createdBy: 'u-2' }, { id: 'u-1' })).toBe(false);
      expect(taskUtils.isCreator(null, { id: 'u-1' })).toBe(false);
    });
  });

  describe('getAssigneeLabel & formatAssigneeForList', () => {
    it('returns "YOU" when current user is assigned, otherwise senior-most badge_id', () => {
      const task = {
        assigned_to: ['emp-2', 'emp-1'],
        assigneeMeta: [
          { id: 'emp-2', full_name: 'Rohan Verma', badge_id: '0020', seniority_level: 5 },
          { id: 'emp-1', full_name: 'Ananya Rao', badge_id: '0005', seniority_level: 8 },
        ],
      };

      expect(taskUtils.getAssigneeLabel(task, { employeeId: 'emp-2' })).toBe('YOU');
      expect(taskUtils.getAssigneeLabel(task, { employeeId: 'emp-99' })).toBe('ANA');
    });

    it('falls back cleanly to assigneeName, TEAM, or None', () => {
      expect(taskUtils.getAssigneeLabel({ assigned_to: [] }, null)).toBe('None');
      expect(
        taskUtils.getAssigneeLabel({ assigned_to: ['emp-1'], assigneeName: 'Vikram Singh, Neha' }, null)
      ).toBe('VIK');
      expect(taskUtils.getAssigneeLabel({ assigned_to: ['emp-1'] }, null)).toBe('TEAM');
    });

    it('formats assignee list labels for single and array IDs', () => {
      const user = { id: 'u-1', employeeId: 'emp-1' };
      expect(taskUtils.formatAssigneeForList(null, '', user)).toBe('Unassigned');
      expect(taskUtils.formatAssigneeForList('emp-1', 'Priya', user)).toBe('You (Priya)');
      expect(taskUtils.formatAssigneeForList(['u-1', 'u-2'], 'Priya', user)).toBe('You (Priya)');
      expect(taskUtils.formatAssigneeForList(['emp-2'], 'Amit', user)).toBe('Amit');
    });
  });

  describe('formatTaskText', () => {
    it('prepends "Hire : " for Hiring function without duplicating prefix', () => {
      expect(taskUtils.formatTaskText('Senior Driver', { functionName: 'Hiring' })).toBe('Hire : Senior Driver');
      expect(taskUtils.formatTaskText('Hire : Senior Driver', { functionName: 'hiring' })).toBe('Hire : Senior Driver');
    });

    it('applies or replaces asset code prefix for Facility and ignores "ALL"', () => {
      expect(
        taskUtils.formatTaskText('Fix charger', { functionName: 'Facility', assetCode: 'HUB-01' })
      ).toBe('HUB-01 : Fix charger');
      expect(
        taskUtils.formatTaskText('OLD-02 : Fix charger', { functionName: 'Facility', assetCode: 'HUB-01' })
      ).toBe('HUB-01 : Fix charger');
      expect(
        taskUtils.formatTaskText('Fix charger', { functionName: 'Facility', assetCode: 'ALL' })
      ).toBe('Fix charger');
      expect(
        taskUtils.formatTaskText('Inspect bay', { functionName: 'Operations', assetCode: 'BLR-3', forcePrefix: true })
      ).toBe('BLR-3 : Inspect bay');
    });
  });

  describe('RBAC helpers (canUserMoveTask & canUserEditField)', () => {
    const user = { id: 'u-1', employeeId: 'emp-1' };

    it('enforces stage movement permissions for editors, contributors, and viewers', () => {
      const baseTask = { stageId: 'BACKLOG', createdBy: 'u-2', assigned_to: ['emp-1'] };

      expect(taskUtils.canUserMoveTask(null, 'IN_PROGRESS', { canUpdate: true }, user)).toBe(false);
      expect(taskUtils.canUserMoveTask({ ...baseTask, isContextOnly: true }, 'IN_PROGRESS', { canUpdate: true }, user)).toBe(false);
      expect(taskUtils.canUserMoveTask(baseTask, 'DEPRIORITIZED', { canUpdate: true }, user)).toBe(true);

      // Contributor (non-creator)
      const contrib = { level: 'contributor', canUpdate: false };
      expect(taskUtils.canUserMoveTask(baseTask, 'IN_PROGRESS', contrib, user)).toBe(true);
      expect(taskUtils.canUserMoveTask(baseTask, 'REVIEW', contrib, user)).toBe(false);
      expect(taskUtils.canUserMoveTask(baseTask, 'DEPRIORITIZED', contrib, user)).toBe(false);
      expect(taskUtils.canUserMoveTask({ ...baseTask, stageId: 'REVIEW' }, 'IN_PROGRESS', contrib, user)).toBe(false);

      // Contributor (creator) can move to REVIEW but not DEPRIORITIZED
      const ownTask = { ...baseTask, createdBy: 'u-1' };
      expect(taskUtils.canUserMoveTask(ownTask, 'REVIEW', contrib, user)).toBe(true);
      expect(taskUtils.canUserMoveTask(ownTask, 'DEPRIORITIZED', contrib, user)).toBe(false);

      // Viewer cannot move even if assigned
      expect(taskUtils.canUserMoveTask(baseTask, 'IN_PROGRESS', { level: 'viewer', canUpdate: false }, user)).toBe(false);
    });

    it('restricts field editing to description for assigned viewers/contributors', () => {
      const task = { createdBy: 'u-2', assigned_to: ['emp-1'] };
      const viewer = { level: 'viewer', canUpdate: false };
      const contrib = { level: 'contributor', canUpdate: false };

      expect(taskUtils.canUserEditField(null, 'text', viewer, user)).toBe(true);
      expect(taskUtils.canUserEditField({ ...task, isContextOnly: true }, 'description', { canUpdate: true }, user)).toBe(false);
      expect(taskUtils.canUserEditField(task, 'description', viewer, user)).toBe(true);
      expect(taskUtils.canUserEditField(task, 'text', viewer, user)).toBe(false);
      expect(taskUtils.canUserEditField(task, 'priority', contrib, user)).toBe(false);
      expect(taskUtils.canUserEditField({ ...task, createdBy: 'u-1' }, 'priority', contrib, user)).toBe(true);
      expect(taskUtils.canUserEditField({ ...task, assigned_to: ['emp-9'] }, 'description', viewer, user)).toBe(false);
    });

    it('locks assigned Remarks Manager items to Remarks/Master Admin only', () => {
      const remark = {
        id: 'rem-1',
        verticalId: 'EMPLOYEES',
        task_board: ['Employees'],
        stageId: 'BACKLOG',
        priority: 'High',
        createdBy: 'u-1',
        assigned_to: ['emp-1'],
      };
      const otherRemark = { ...remark, id: 'rem-2', assigned_to: ['emp-99'] };
      const hubTask = {
        id: 'hub-1',
        verticalId: 'CHARGING_HUBS',
        task_board: ['Hubs'],
        stageId: 'BACKLOG',
        createdBy: 'u-2',
        assigned_to: ['emp-1'],
      };

      const viewer = { level: 'viewer', canUpdate: false, canDeleteEmployeeTasks: false };
      const contrib = { level: 'contributor', canUpdate: false, canDeleteEmployeeTasks: false };
      const editor = { level: 'editor', canUpdate: true, canDeleteEmployeeTasks: false };
      const downgradedAdmin = { level: 'admin', canUpdate: true, canDeleteEmployeeTasks: false };
      const remarksAdmin = { level: 'admin', canUpdate: true, canDeleteEmployeeTasks: true };
      const masterAdminUser = { ...user, roleId: 'master_admin' };

      // Identification
      expect(taskUtils.isRemarkTask(remark)).toBe(true);
      expect(taskUtils.isRemarkTask({ vertical_id: 'employee_tasks' })).toBe(true);
      expect(taskUtils.isRemarkTask({ task_board: ['Employees'] })).toBe(true);
      expect(taskUtils.isRemarkTask(hubTask)).toBe(false);

      // Non-admin assignees are locked out of editing and moving their own remark
      for (const perms of [viewer, contrib, editor, downgradedAdmin]) {
        expect(taskUtils.isAssignedRemarkLocked(remark, perms, user)).toBe(true);
        expect(taskUtils.canUserEditField(remark, 'description', perms, user)).toBe(false);
        expect(taskUtils.canUserEditField(remark, 'priority', perms, user)).toBe(false);
        expect(taskUtils.canUserMoveTask(remark, 'Low', perms, user)).toBe(false);
      }

      // Remarks Admin and Master Admin CAN modify remarks assigned to themselves
      expect(taskUtils.isAssignedRemarkLocked(remark, remarksAdmin, user)).toBe(false);
      expect(taskUtils.canUserEditField(remark, 'priority', remarksAdmin, user)).toBe(true);
      expect(taskUtils.canUserMoveTask(remark, 'Low', remarksAdmin, user)).toBe(true);

      expect(taskUtils.isAssignedRemarkLocked(remark, editor, masterAdminUser)).toBe(false);
      expect(taskUtils.canUserEditField(remark, 'priority', editor, masterAdminUser)).toBe(true);

      // Editor CAN still modify remarks assigned to OTHER employees
      expect(taskUtils.isAssignedRemarkLocked(otherRemark, editor, user)).toBe(false);
      expect(taskUtils.canUserEditField(otherRemark, 'priority', editor, user)).toBe(true);
      expect(taskUtils.canUserMoveTask(otherRemark, 'Low', editor, user)).toBe(true);

      // Non-remark tasks remain unaffected
      expect(taskUtils.isAssignedRemarkLocked(hubTask, viewer, user)).toBe(false);
      expect(taskUtils.canUserEditField(hubTask, 'description', viewer, user)).toBe(true);
    });
  });

  describe('getTaskHub', () => {
    it('inherits root parent hub for subtasks and handles MULTI/single/legacy/unassigned', () => {
      const root = { id: 't-1', isSubTask: false, hubCodes: ['BLR-1'] };
      const child = { id: 't-2', isSubTask: true, parentTask: 't-1', hubCodes: [] };
      const grandChild = { id: 't-3', isSubTask: true, parentTask: 't-2', hubCodes: [] };
      const allTasks = [root, child, grandChild];

      expect(taskUtils.getTaskHub(grandChild, allTasks)).toBe('BLR-1');
      expect(taskUtils.getTaskHub({ id: 't-4', hubCodes: ['BLR-1', 'BLR-2'] }, allTasks)).toBe('MULTI');
      expect(taskUtils.getTaskHub({ id: 't-5', hub_id: 'legacy-hub' }, allTasks)).toBe('Hub');
      expect(taskUtils.getTaskHub({ id: 't-6' }, allTasks)).toBe('Unassigned');
    });
  });

  describe('attendance alert detection & manager visibility', () => {
    it('detects attendance alerts by metadata type or legacy title prefix', () => {
      expect(taskUtils.isAttendanceAlertTask({ metadata: { type: 'forced_checkout' } })).toBe(true);
      expect(taskUtils.isAttendanceAlertTask({ metadata: { type: 'overtime_alert' } })).toBe(true);
      expect(taskUtils.isAttendanceAlertTask({ text: 'Forced Checkout: Ravi' })).toBe(true);
      expect(taskUtils.isAttendanceAlertTask({ text: 'Overtime Alert: Ravi' })).toBe(true);
      expect(taskUtils.isAttendanceAlertTask({ text: 'Regular task' })).toBe(false);
      expect(taskUtils.isAttendanceAlertTask(null)).toBe(false);
    });

    it('grants visibility to Master Admin and upward managers of assignees/creators', () => {
      const alertTask = {
        metadata: { type: 'forced_checkout' },
        assigned_to: ['emp-5'],
        created_by: 'user-5',
      };

      expect(taskUtils.isAttendanceAlertVisibleToManager(alertTask, { roleId: 'master_admin' })).toBe(true);
      expect(
        taskUtils.isAttendanceAlertVisibleToManager(alertTask, {
          roleId: 'manager',
          reporteeEmployeeIds: ['emp-5'],
          reporteeUserIds: [],
        })
      ).toBe(true);
      expect(
        taskUtils.isAttendanceAlertVisibleToManager(alertTask, {
          roleId: 'manager',
          reporteeEmployeeIds: [],
          reporteeUserIds: ['user-5'],
        })
      ).toBe(true);
      expect(
        taskUtils.isAttendanceAlertVisibleToManager(alertTask, {
          roleId: 'manager',
          reporteeEmployeeIds: ['emp-9'],
          reporteeUserIds: ['user-9'],
        })
      ).toBe(false);
      expect(taskUtils.isAttendanceAlertVisibleToManager({ text: 'Normal task' }, { roleId: 'master_admin' })).toBe(false);
    });
  });
});
