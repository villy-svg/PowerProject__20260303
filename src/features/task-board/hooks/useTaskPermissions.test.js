import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useTaskPermissions } from './useTaskPermissions';

describe('useTaskPermissions — assigned Remarks Manager lock', () => {
  const user = {
    id: 'u-1',
    employeeId: 'emp-1',
    seniority: 8,
    assignedVerticals: ['EMPLOYEES'],
  };

  const assignedRemark = {
    id: 'rem-1',
    verticalId: 'EMPLOYEES',
    task_board: ['Employees'],
    createdBy: 'u-1',
    assigned_to: ['emp-1'],
  };

  const otherRemark = {
    ...assignedRemark,
    id: 'rem-2',
    assigned_to: ['emp-2'],
  };

  it('blocks edit, hierarchy, and subtask actions for non-admin assignees (including editors)', () => {
    const permissions = {
      scope: 'vertical',
      level: 'editor',
      canCreate: true,
      canUpdate: true,
      canDelete: false,
      canCreateEmployeeTasks: true,
      canUpdateEmployeeTasks: true,
      canDeleteEmployeeTasks: false,
    };

    const { result } = renderHook(() =>
      useTaskPermissions({
        user,
        permissions,
        activeVertical: 'employee_tasks',
        rootVerticalId: 'EMPLOYEES',
      })
    );

    expect(result.current.canEditTask(assignedRemark)).toBe(false);
    expect(result.current.canManageHierarchy(assignedRemark)).toBe(false);
    expect(result.current.canAddSubtask(assignedRemark)).toBe(false);

    // Same editor retains full access on remarks assigned to other employees
    expect(result.current.canEditTask(otherRemark)).toBe(true);
    expect(result.current.canManageHierarchy(otherRemark)).toBe(true);
    expect(result.current.canAddSubtask(otherRemark)).toBe(true);
  });

  it('permits Remarks Manager Admin and Master Admin to modify remarks assigned to themselves', () => {
    const adminPermissions = {
      scope: 'vertical',
      level: 'admin',
      canCreate: true,
      canUpdate: true,
      canDelete: true,
      canCreateEmployeeTasks: true,
      canUpdateEmployeeTasks: true,
      canDeleteEmployeeTasks: true,
    };

    const { result } = renderHook(() =>
      useTaskPermissions({
        user,
        permissions: adminPermissions,
        activeVertical: 'employee_tasks',
        rootVerticalId: 'EMPLOYEES',
      })
    );

    expect(result.current.canEditTask(assignedRemark)).toBe(true);
    expect(result.current.canManageHierarchy(assignedRemark)).toBe(true);
    expect(result.current.canAddSubtask(assignedRemark)).toBe(true);
  });
});
