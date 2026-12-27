// @prod-critical
import { useEffect, useState } from 'react';
import { hierarchyService } from '../../../services/rules/hierarchyService';
import { taskUtils } from '../../../utils/taskUtils';
import { hierarchyUtils } from '../../../utils/hierarchyUtils';
import { canReviewEmployeeRequests, isEmployeeApprovalTask } from '../../../services/employees/employeeRequestService';
import {
  isAttendanceClosureVisibleToUser,
  isSubjectEmployeeOfAttendanceTask,
} from '../../../services/employees/unmarkedAttendanceTaskService';
import { updateSubmissionStatus, submitProofOfWork } from '../../../services/tasks/submissionService';
import { taskService } from '../../../services/tasks/taskService';
import { cloneUtils } from '../../../utils/cloneUtils';
import { useTaskBoard } from '../../../app/contexts/TaskBoardContext';
import { MANAGER_SENIORITY_THRESHOLD } from '../../../constants/roles';
import { useRBAC } from '../../../hooks/useRBAC';
import { MASTER_ADMIN_MOBILE_LIVE_ATTENDANCE_HOME } from '../../../constants/homeFeatureFlags';

/**
 * Pure helper: identifies tasks belonging to the Escalations board
 * (legacy `escalation_tasks` or canonical `CHARGING_HUBS` high/urgent/Escalations board).
 */
export function isEscalationTaskRecord(task, hubId = 'CHARGING_HUBS') {
  return !!task && (
    task.verticalId === 'escalation_tasks' ||
    ((task.verticalId === hubId || task.verticalId === 'CHARGING_HUBS') &&
      (task.priority === 'High' ||
        task.priority === 'Urgent' ||
        (Array.isArray(task.task_board) && task.task_board.includes('Escalations'))))
  );
}

/**
 * Controller hook for ExecutiveSummary.
 * Owns view state, per-vertical RBAC resolution, visibility filtering, modal states,
 * and task/submission/escalation handlers while keeping the view layer pure.
 */
export function useExecutiveSummaryActions({
  tasks = [],
  user,
  permissions = {},
  verticals = {},
  isMobile,
  updateTaskStage,
}) {
  const showCentralisedTasks =
    (user?.seniority && user.seniority > MANAGER_SENIORITY_THRESHOLD) ||
    user?.roleId === 'master_admin';

  // Single switch (see constants/homeFeatureFlags.js): Master Admin on phone gets
  // the trimmed tray (Track Requests, Request Support, Live Attendance).
  const isMasterAdminMobileHome =
    MASTER_ADMIN_MOBILE_LIVE_ATTENDANCE_HOME && isMobile && user?.roleId === 'master_admin';

  const [activeView, setActiveView] = useState(
    user?.roleId === 'master_admin'
      ? (isMasterAdminMobileHome ? 'live_attendance' : 'centralised_task_view')
      : 'attendance_self_service'
  );
  const [isSandboxOpen, setIsSandboxOpen] = useState(false);

  const escalationPermissions = useRBAC(user, 'escalation_tasks', verticals);
  const attendancePermissions = useRBAC(user, 'attendance_self_service', verticals);
  // Per-vertical RBAC for Home -> Centralised Task View (Home's base permissions resolve to 'none' for vertical roles)
  const hubTaskPermissions = useRBAC(user, 'hub_tasks', verticals);
  const employeeTaskPermissions = useRBAC(user, 'employee_tasks', verticals);
  const clientTaskPermissions = useRBAC(user, 'client_tasks', verticals);

  const isSMRole =
    user?.employeeRole === 'SM' ||
    user?.employeeRole === 'site_manager' ||
    user?.roleId === 'master_admin' ||
    (user?.seniority && user?.seniority > MANAGER_SENIORITY_THRESHOLD);

  const {
    addTask,
    updateTask,
    deleteTask: rawDeleteTask,
    fetchTasks,
    ensureTasksLoaded,
    bulkUpdateTasks,
  } = useTaskBoard();

  // Lazy-load global tasks only when a task-backed Home view is active.
  // Field employees landing on attendance_self_service (and Master Admin mobile
  // landing on live_attendance) skip the heavy 6-join tasks query on boot.
  useEffect(() => {
    if (['centralised_task_view', 'escalations', 'executive_summary'].includes(activeView)) {
      ensureTasksLoaded?.();
    }
  }, [activeView, ensureTasksLoaded]);

  // Modal and interaction states
  const [editingTask, setEditingTask] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [submissionTask, setSubmissionTask] = useState(null);
  const [rejectionModalState, setRejectionModalState] = useState({
    isOpen: false,
    taskId: null,
    submissionId: null,
    taskText: '',
  });
  const [saving, setSaving] = useState(false);
  const [expandedTaskId, setExpandedTaskId] = useState(null);
  const [mergeTaskCluster, setMergeTaskCluster] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: null,
  });

  const hubId = verticals?.CHARGING_HUBS?.id || 'CHARGING_HUBS';
  const isEscalationTask = (t) => isEscalationTaskRecord(t, hubId);

  const openAddEscalationModal = () => {
    setEditingTask({ verticalId: 'escalation_tasks', priority: 'High' });
    setIsModalOpen(true);
  };

  // Resolves the real vertical RBAC permissions object for any task shown on Home
  const resolveTaskPermissions = (task) => {
    if (!task) return permissions;
    if (isEscalationTask(task)) return escalationPermissions;
    const vid = task.verticalId;
    if (vid === hubId || vid === 'CHARGING_HUBS') return hubTaskPermissions;
    if (vid === verticals?.EMPLOYEES?.id || vid === 'EMPLOYEES') return employeeTaskPermissions;
    if (vid === verticals?.CLIENTS?.id || vid === 'CLIENTS') return clientTaskPermissions;
    return permissions;
  };

  // Dynamic CRUD permission resolver per vertical
  const getTaskCRUD = (task) => {
    if (!task) return { canUserCreate: false, canUserUpdate: false, canUserDelete: false, hasVerticalAccess: false };
    // Normalize legacy 'escalation_tasks' to its parent vertical ('CHARGING_HUBS')
    // and evaluate per-task vertical permissions instead of Home's 'none' fallback.
    const isEsc = isEscalationTask(task);
    const effectivePerms = resolveTaskPermissions(task);
    const rootVerticalId = task.verticalId === 'escalation_tasks' ? hubId : task.verticalId;
    const hasVerticalAccess =
      effectivePerms.scope === 'global' ||
      user?.assignedVerticals?.includes(rootVerticalId) ||
      (task.verticalId === 'escalation_tasks' && user?.assignedVerticals?.includes('escalation_tasks'));

    let featureBaseName = '';
    if (isEsc) featureBaseName = 'EscalationTasks';
    else if (rootVerticalId === 'CHARGING_HUBS' || rootVerticalId === hubId) featureBaseName = 'HubTasks';
    else if (rootVerticalId === 'EMPLOYEES' || rootVerticalId === verticals?.EMPLOYEES?.id) featureBaseName = 'EmployeeTasks';
    else if (rootVerticalId === 'CLIENTS' || rootVerticalId === verticals?.CLIENTS?.id) featureBaseName = 'ClientTasks';

    const fCanCreate = (featureBaseName && effectivePerms[`canCreate${featureBaseName}`] !== undefined)
      ? effectivePerms[`canCreate${featureBaseName}`]
      : effectivePerms.canCreate;

    const fCanUpdate = (featureBaseName && effectivePerms[`canUpdate${featureBaseName}`] !== undefined)
      ? effectivePerms[`canUpdate${featureBaseName}`]
      : effectivePerms.canUpdate;

    const fCanDelete = (featureBaseName && effectivePerms[`canDelete${featureBaseName}`] !== undefined)
      ? effectivePerms[`canDelete${featureBaseName}`]
      : effectivePerms.canDelete;

    return {
      canUserCreate: fCanCreate && hasVerticalAccess,
      canUserUpdate: fCanUpdate && hasVerticalAccess,
      canUserDelete: fCanDelete && hasVerticalAccess,
      hasVerticalAccess,
    };
  };

  // Capability checks matching useTaskPermissions
  const canEditTask = (task) => {
    if (!task) return false;
    if (task.isContextOnly) return false;

    // Subject employees have strictly read-only awareness on their own attendance closure tasks
    // (blocks the isCreator gap on Consecutive Week-Off escalations).
    if (isSubjectEmployeeOfAttendanceTask(task, user) && user?.roleId !== 'master_admin') {
      return false;
    }

    if (isEmployeeApprovalTask(task) && canReviewEmployeeRequests(user)) {
      return true;
    }

    const { canUserUpdate } = getTaskCRUD(task);
    if (canUserUpdate) return true;

    const effectiveLevel = resolveTaskPermissions(task).level;
    const isCreator = (task.createdBy || task.created_by) === user?.id;
    const assignedTo = task.assigned_to || [];
    const isAssignee = (user?.employeeId && assignedTo.includes(user.employeeId)) || (user?.id && assignedTo.includes(user.id));

    if (['contributor', 'viewer'].includes(effectiveLevel) && (isCreator || isAssignee)) {
      return true;
    }
    return false;
  };

  const canUserDelete = (task) => getTaskCRUD(task).canUserDelete;

  const canManageHierarchy = (task) => {
    if (!task) return false;
    if (task.isContextOnly) return false;
    if (user?.seniority > MANAGER_SENIORITY_THRESHOLD) return true;
    return (task.createdBy || task.created_by) === user?.id;
  };

  const canAddSubtask = (task) => {
    if (!task) return false;
    if (task.isContextOnly) return false;

    const { canUserCreate } = getTaskCRUD(task);
    if (!canUserCreate) return false;

    if (taskUtils.isManager(user)) return true;
    if (taskUtils.isCreator(task, user)) return true;
    return taskUtils.isAssignee(task, user);
  };

  const canCloneTask = (task) => {
    if (!task || task.isContextOnly) return false;
    const { canUserCreate } = getTaskCRUD(task);
    if (!canUserCreate) return false;
    if (taskUtils.isManager(user)) return true;
    return canEditTask(task);
  };

  // Local CRUD and RPC Handlers
  const handleSaveTask = async (formData) => {
    const isEditing = !!(editingTask && editingTask.id);
    if (!formData || (!isEditing && !formData.text)) {
      console.warn('[ExecutiveSummary] Blocked invalid handleSaveTask call:', { isEditing, formData });
      return;
    }

    setSaving(true);
    try {
      if (isEditing) {
        await updateTask({ ...editingTask, ...formData });
      } else {
        const parentTask = editingTask?.parentTask ? tasks.find(t => t.id === editingTask.parentTask) : null;
        const targetVerticalId = parentTask ? parentTask.verticalId : (editingTask?.verticalId || 'CHARGING_HUBS');

        const { files, ...taskPayload } = formData;
        const newTask = {
          text: taskPayload.text,
          verticalId: targetVerticalId,
          stageId: 'BACKLOG',
          parentTask: editingTask?.parentTask || null,
          isSubTask: !!editingTask?.parentTask,
          priority: taskPayload.priority || 'Medium',
          assigned_to: taskPayload.assigned_to || [],
          createdBy: user?.id,
          ...taskPayload,
        };
        const createdTask = await addTask(newTask);

        const primaryTask = Array.isArray(createdTask) ? createdTask[0] : createdTask;
        const targetTaskId = primaryTask?.id;

        if (files && files.length > 0 && targetTaskId) {
          await submitProofOfWork({
            taskId: targetTaskId,
            userId: user?.id,
            comment: taskPayload.description || 'Attached photos during task creation.',
            files,
            moveToReview: false,
          });
        }
      }
      setIsModalOpen(false);
      setEditingTask(null);
      if (fetchTasks) fetchTasks(false);
    } catch (err) {
      alert(`Failed to save: ${err.message || 'Unknown error'}`);
    } finally {
      setSaving(false);
    }
  };

  const handleInternalDelete = (taskId) => {
    if (window.confirm('Delete this task permanently?')) {
      setSaving(true);
      rawDeleteTask(taskId)
        .then(() => {
          if (fetchTasks) fetchTasks(false);
        })
        .catch((err) => alert(`Delete failed: ${err.message}`))
        .finally(() => setSaving(false));
    }
  };

  const handleMoveToParent = async (childId, parentId) => {
    if (childId === parentId) return;
    const task = tasks.find(t => t.id === childId);
    if (!task || task.isContextOnly) return;
    if (task.parentTask === (parentId ?? null)) return;

    setSaving(true);
    try {
      await taskService.promoteTask(childId, parentId ?? null);
      if (fetchTasks) fetchTasks(false);
    } catch (err) {
      alert(`Failed to promote task: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleCloneTask = (task) => {
    if (!task || task.isContextOnly) return;
    const cloneData = cloneUtils.prepareClone(task, { titleField: 'text' });
    setEditingTask(cloneData);
    setIsModalOpen(true);
  };

  const handleAddSubtask = (parentId) => {
    const parentTask = tasks.find(t => t.id === parentId);
    if (!parentTask) {
      alert('Error: Parent task node not found.');
      return;
    }

    if (!canAddSubtask(parentTask)) {
      alert('Permission Denied: You do not have rights to add subtasks under this task.');
      return;
    }

    const sanitizedMetadata = { ...(parentTask.metadata || {}) };
    delete sanitizedMetadata.fan_out;
    delete sanitizedMetadata.is_fan_out_parent;

    setEditingTask({
      parentTask: parentId,
      city: parentTask.city || '',
      hub_ids: parentTask.hub_ids || (parentTask.hub_id ? [parentTask.hub_id] : []),
      hub_id: parentTask.hub_id || null,
      function: parentTask.function || '',
      assigned_to: [],
      priority: parentTask.priority || 'Medium',
      assigned_client_id: parentTask.assigned_client_id || '',
      metadata: sanitizedMetadata,
      verticalId: parentTask.verticalId,
    });

    setIsModalOpen(true);
  };

  const handleApproveSubmission = async (taskId, submissionId) => {
    try {
      await updateSubmissionStatus(submissionId, 'approved');
      if (updateTaskStage) {
        await updateTaskStage(taskId, 'COMPLETED');
      } else if (fetchTasks) {
        await fetchTasks(false);
      }
    } catch (err) {
      alert(`Approval failed: ${err.message}`);
    }
  };

  const submitRejection = async (reason) => {
    try {
      const targetTaskId = rejectionModalState.taskId;
      await updateSubmissionStatus(rejectionModalState.submissionId, 'rejected', reason);
      setRejectionModalState({ isOpen: false, taskId: null, submissionId: null, taskText: '' });
      if (updateTaskStage && targetTaskId) {
        await updateTaskStage(targetTaskId, 'IN_PROGRESS');
      } else if (fetchTasks) {
        await fetchTasks(false);
      }
    } catch (err) {
      alert(`Rejection failed: ${err.message}`);
    }
  };

  const handleRejectClick = (taskId, submissionId, taskText) => {
    setRejectionModalState({ isOpen: true, taskId, submissionId, taskText });
  };

  const executeMerge = async (primaryTaskId) => {
    const primaryTask = tasks.find(t => t.id === primaryTaskId);
    if (!primaryTask) return;
    const duplicates = tasks.filter(t =>
      t.id !== primaryTaskId &&
      t.text === primaryTask.text &&
      t.verticalId === primaryTask.verticalId &&
      t.parentTask === primaryTask.parentTask &&
      t.assigned_to === primaryTask.assigned_to
    );
    try {
      await bulkUpdateTasks(duplicates.map(t => t.id), { stage_id: 'DEPRIORITIZED' });
      setMergeTaskCluster(null);
      if (fetchTasks) fetchTasks(false);
    } catch (err) {
      alert(`Merge failed: ${err.message}`);
    }
  };

  const openSubmissionModal = (task) => setSubmissionTask(task);
  const closeSubmissionModal = () => setSubmissionTask(null);

  const openEditModal = (task) => {
    setEditingTask(task);
    setIsModalOpen(true);
  };

  // Hierarchy organizational filtering rules
  const hierarchyFiltered = hierarchyService.filterTasksByHierarchy(user, tasks, null, verticals, permissions);
  const hasGlobalScope = permissions.scope === 'global';
  const visibleTasks = hasGlobalScope
    ? hierarchyFiltered
    : hierarchyFiltered.filter(t => user?.assignedVerticals?.includes(t.verticalId));

  const topLevelVisibleCount = visibleTasks.filter(t => !t.parentTask).length;

  // isCreator: the current user raised this task (created_by or createdBy field)
  const isCreator = (t) =>
    (t.created_by && t.created_by === user?.id) ||
    (t.createdBy && t.createdBy === user?.id);

  const isEmployeeReqReviewer = canReviewEmployeeRequests(user);

  // escalationTasks: tasks shown in Track Requests panel.
  // Includes tasks the user is ASSIGNED to, tasks the user CREATED,
  // employee approval requests (BANK_UPDATE / EMPLOYEE_DEACTIVATION) for authorized approvers,
  // and automated attendance alerts (Forced Checkout / Overtime) for upward managers & Master Admin.
  const escalationTasks = tasks.filter(t =>
    ['BACKLOG', 'IN_PROGRESS', 'REVIEW'].includes(t.stageId) &&
    isEscalationTask(t) && (
      taskUtils.isAssignee(t, user) ||
      isCreator(t) ||
      (isEmployeeReqReviewer && isEmployeeApprovalTask(t)) ||
      taskUtils.isAttendanceAlertVisibleToManager(t, user) ||
      isAttendanceClosureVisibleToUser(t, user)
    )
  );

  // Pre-filter exactly as passed to CentralisedTaskBoard
  const centralisedTasksProp = tasks.filter(t =>
    t.stageId !== 'COMPLETED' && !isEscalationTask(t)
  );

  const assignedCentralisedTasks = centralisedTasksProp.filter(t => taskUtils.isAssignee(t, user) || isCreator(t));

  // regularMyTasks matches exactly what CentralisedTaskBoard renders
  const centralisedTasksMap = new Map(centralisedTasksProp.map(pt => [pt.id, pt]));
  const regularMyTasks = assignedCentralisedTasks.filter(t => {
    if (!['BACKLOG', 'IN_PROGRESS', 'REVIEW'].includes(t.stageId)) return false;
    let hasVisibleAncestor = false;
    hierarchyUtils.walkAncestors(t, centralisedTasksMap, (parent) => {
      if (taskUtils.isAssignee(parent, user) || isCreator(parent)) {
        hasVisibleAncestor = true;
        return false;
      }
    });
    return !hasVisibleAncestor;
  });
  const hasEscalations = escalationTasks.length > 0;

  // Auto-switch away from escalations if they disappear
  useEffect(() => {
    if (!hasEscalations && activeView === 'escalations' && showCentralisedTasks) {
      setActiveView(isMasterAdminMobileHome ? 'live_attendance' : 'centralised_task_view');
    }
  }, [hasEscalations, activeView, showCentralisedTasks, isMasterAdminMobileHome]);

  // If the trimmed phone tray becomes active (e.g. viewport resize) while a hidden
  // view is selected, move to Live Attendance so the user never lands on a hidden view.
  useEffect(() => {
    if (isMasterAdminMobileHome && (activeView === 'centralised_task_view' || activeView === 'executive_summary')) {
      setActiveView('live_attendance');
    }
  }, [isMasterAdminMobileHome, activeView]);

  // Adjust active view if centralised tasks are hidden
  useEffect(() => {
    if (!showCentralisedTasks && activeView === 'centralised_task_view') {
      setActiveView(user?.roleId !== 'master_admin' ? 'attendance_self_service' : (hasEscalations ? 'escalations' : 'executive_summary'));
    }
  }, [showCentralisedTasks, activeView, hasEscalations, user?.roleId]);

  // Reset scroll position to hide stage-navigation-tray behind sticky header switcher by default
  useEffect(() => {
    const timer = setTimeout(() => {
      const scrollContainer = document.querySelector('.home-summary-view');
      if (scrollContainer) {
        if (activeView === 'escalations') {
          scrollContainer.scrollTop = 76; // Height of stage switcher tray (68px + 8px margin)
        } else if (activeView === 'centralised_task_view') {
          scrollContainer.scrollTop = 54; // Height of centralized switcher tray (46px + 8px margin)
        } else {
          scrollContainer.scrollTop = 0;
        }
      }
    }, 50);
    return () => clearTimeout(timer);
  }, [activeView]);

  // Shared handler/state props forwarded identically to HomeEscalationsBoard and CentralisedTaskBoard
  const sharedBoardProps = {
    canEditTask,
    canUserDelete,
    canManageHierarchy,
    canAddSubtask,
    canCloneTask,
    handleInternalDelete,
    openEditModal,
    handleCloneTask,
    handleAddSubtask,
    openSubmissionModal,
    handleApproveSubmission,
    handleRejectClick,
    handleMoveToParent,
    setMergeTaskCluster,
    expandedTaskId,
    setExpandedTaskId,
    canCreateEscalation: !!user,
    openAddEscalationModal,
  };

  return {
    activeView,
    setActiveView,
    isSandboxOpen,
    setIsSandboxOpen,
    showCentralisedTasks,
    isMasterAdminMobileHome,
    isSMRole,
    escalationPermissions,
    attendancePermissions,
    resolveTaskPermissions,
    visibleTasks,
    topLevelVisibleCount,
    escalationTasks,
    centralisedTasksProp,
    regularMyTasks,
    hasEscalations,
    openAddEscalationModal,
    sharedBoardProps,
    modalProps: {
      isModalOpen,
      setIsModalOpen,
      editingTask,
      setEditingTask,
      saving,
      handleSaveTask,
      fetchTasks,
      submissionTask,
      closeSubmissionModal,
      openSubmissionModal,
      rejectionModalState,
      setRejectionModalState,
      submitRejection,
      mergeTaskCluster,
      setMergeTaskCluster,
      executeMerge,
      confirmDialog,
      setConfirmDialog,
    },
  };
}
