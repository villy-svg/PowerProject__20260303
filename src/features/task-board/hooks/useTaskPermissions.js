import { useMemo, useCallback } from 'react';
import { MANAGER_SENIORITY_THRESHOLD } from '../../../constants/roles';
import { taskUtils } from '../../../utils/taskUtils';
import { canReviewEmployeeRequests, isEmployeeApprovalTask } from '../../../services/employees/employeeRequestService';

/**
 * useTaskPermissions Hook
 * Centralizes all security and permission logic for task management.
 */
export const useTaskPermissions = ({
  user,
  permissions,
  activeVertical,
  rootVerticalId
}) => {
  // 1. Feature-specific CRUD flags
  const featureBaseName = useMemo(() => 
    activeVertical.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(''),
    [activeVertical]
  );

  const fCanCreate = useMemo(() => permissions[`canCreate${featureBaseName}`] ?? permissions.canCreate, [permissions, featureBaseName]);
  const fCanUpdate = useMemo(() => permissions[`canUpdate${featureBaseName}`] ?? permissions.canUpdate, [permissions, featureBaseName]);
  const fCanDelete = useMemo(() => permissions[`canDelete${featureBaseName}`] ?? permissions.canDelete, [permissions, featureBaseName]);

  // 2. Vertical Access Check
  const hasVerticalAccess = useMemo(() => {
    if (permissions.scope === 'global') return true;
    const assigned = user?.assignedVerticals || [];
    return (
      assigned.includes(rootVerticalId) ||
      assigned.includes(activeVertical) ||
      assigned.includes(activeVertical.toUpperCase())
    );
  }, [user, permissions.scope, rootVerticalId, activeVertical]);

  // 3. Final CRUD Permission Flags
  const canUserCreate = fCanCreate && hasVerticalAccess;
  const canUserUpdate = fCanUpdate && hasVerticalAccess;
  const canUserDelete = fCanDelete && hasVerticalAccess;

  // 4. Hierarchy Management Permission
  // Replaces generic canUserUpdate for hierarchy-mutating actions (DND, add subtask).
  const canManageHierarchy = useCallback((task) => {
    if (!task) return false;
    if (task.isContextOnly) return false;
    // Assigned remarks can only be modified by Remarks/Master Admin
    if (taskUtils.isAssignedRemarkLocked(task, permissions, user)) return false;
    
    // Managers/Seniors can manage anything
    if (user.seniority > MANAGER_SENIORITY_THRESHOLD) return true;

    // Others can only manage tasks they created
    const isCreator = (task.createdBy || task.created_by) === user.id;
    return isCreator;
  }, [user, permissions]);

  // 5. Task Editing Guard
  // Determines if the user can even *open* the Edit Modal (the ✎ button).
  // taskUtils.canUserEditField will further lock down specific fields inside the modal.
  const canEditTask = useCallback((task) => {
    if (!task) return false;
    if (task.isContextOnly) return false;
    // Assigned remarks are read-only for non-admin assignees
    if (taskUtils.isAssignedRemarkLocked(task, permissions, user)) return false;

    if (isEmployeeApprovalTask(task) && canReviewEmployeeRequests(user)) {
      return true;
    }

    // Admin / Editor
    if (canUserUpdate) return true;

    // Contributor or lower
    const isCreator = (task.createdBy || task.created_by) === user.id;
    const assignedTo = task.assigned_to || [];
    const isAssignee = (user.employeeId && assignedTo.includes(user.employeeId)) || (user.id && assignedTo.includes(user.id));

    // If the board caps them at contributor, they can still open the modal 
    // IF they created the task OR if they are assigned.
    if (['contributor', 'viewer'].includes(permissions.level) && (isCreator || isAssignee)) {
      return true;
    }

    return false;
  }, [canUserUpdate, user, permissions]);

  // 6. Subtask Creation Capability
  // Context-aware delegation: allows assignees (not just managers) to add child tasks.
  // Unlike canManageHierarchy which is reserved for managers/creators only,
  // canAddSubtask also grants permission to any assigned user.
  const canAddSubtask = useCallback((task) => {
    // Defensive Guard: Prevent runtime crashes on empty task evaluation
    if (!task) return false;

    // Virtual Node Guard: Context nodes are grouping nodes (view-only), not actionable records.
    // isContextOnly is set by useTaskFilters when it creates synthetic grouping rows.
    if (task.isContextOnly) return false;

    // Assigned remarks can only be modified by Remarks/Master Admin
    if (taskUtils.isAssignedRemarkLocked(task, permissions, user)) return false;

    // RBAC Guard: User must possess baseline creation permissions for this vertical.
    // This is the featurized canCreate flag that accounts for vertical-specific access.
    if (!canUserCreate) return false;

    // Escalation 1: Managerial Authority — managers can always add subtasks
    if (taskUtils.isManager(user)) return true;

    // Escalation 2: Ownership Authority — task creators can always add subtasks
    if (taskUtils.isCreator(task, user)) return true;

    // Escalation 3: Delegated Assignee Authority — assignees can add subtasks
    return taskUtils.isAssignee(task, user);
  }, [canUserCreate, user, permissions]);

  // 7. Cloning Capability
  // Clones are essentially pre-filled creations. 
  // Restricted to those who have create rights AND have authority over the source task.
  const canCloneTask = useCallback((task) => {
    if (!task || task.isContextOnly) return false;
    if (!canUserCreate) return false;

    // Managers can clone anything they see
    if (taskUtils.isManager(user)) return true;

    // Contributors can only clone tasks they can edit (creator or assignee)
    return canEditTask(task);
  }, [canUserCreate, user, canEditTask]);

  return {
    canUserCreate,
    canUserUpdate,
    canUserDelete,
    canManageHierarchy,
    canEditTask,
    canAddSubtask,
    canCloneTask
  };
};
