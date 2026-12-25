import { useState, useEffect, useCallback } from 'react';
import { STAGE_LIST } from '../../../constants/stages';
import { createInitialTask } from '../../../constants/taskSchema';
import { taskUtils } from '../../../utils/taskUtils';
import { cloneUtils } from '../../../utils/cloneUtils';
import { supabase } from '../../../services/core/supabaseClient';

// Sub-hooks
import { useTaskFilters } from './useTaskFilters';
import { useTaskSelection } from './useTaskSelection';
import { useTaskPermissions } from './useTaskPermissions';
import { Capacitor } from '@capacitor/core';
import { submitProofOfWork } from '../../../services/tasks/submissionService';

/**
 * useTaskController Hook (Orchestrator)
 * Coordinates sub-hooks for filtering, selection, and permissions.
 * Manages UI-specific state and action handlers.
 */
export const useTaskController = (props) => {
  const {
    activeVertical,
    tasks = [],
    setTasks,
    actualSetTasks,
    refreshTasks,        // B2 FIX: was missing — used in handleMoveToParent for board reconciliation
    addTask,
    bulkUpdateTasks,
    deleteTask,
    updateTaskStage,
    updateTask,
    user = {},
    permissions = {},
    rootVerticalId,
    viewMode: initialViewMode
  } = props;

  // 1. UI-Specific State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  const [saving, setSaving] = useState(false);
  const [viewMode, setViewMode] = useState(() => {
    if (Capacitor.isNativePlatform()) {
      const sessionView = sessionStorage.getItem(`session_task_view_${activeVertical}`);
      if (sessionView) return sessionView;
      return 'kanban';
    }
    return localStorage.getItem(`powerpod_task_view_${activeVertical}`) ||
      localStorage.getItem('powerpod_task_view') ||
      initialViewMode || 'list';
  });
  const [showDeprioritized, setShowDeprioritized] = useState(false);
  const [showReworkOnly, setShowReworkOnly] = useState(false);
  const [showMyTasksOnly, setShowMyTasksOnly] = useState(() =>
    localStorage.getItem(`powerpod_task_my_tasks_${activeVertical}`) === 'true'
  );
  const [drillDownId, setDrillDownId] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState({ isOpen: false, title: '', message: '', onConfirm: null });
  const [mergeTaskCluster, setMergeTaskCluster] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Reset live search when switching boards/verticals
  useEffect(() => {
    setSearchQuery('');
  }, [activeVertical]);

  // 2. Integration of Sub-Hooks
  const filtersInfo = useTaskFilters({ ...props, viewMode, drillDownId, showReworkOnly, showMyTasksOnly, searchQuery });
  const { filteredTasks, hierarchyFilteredTasks } = filtersInfo;

  const selectionInfo = useTaskSelection(tasks);
  const { selectedTaskIds, clearSelection, toggleTaskSelection, selectedTasks, sameStage, commonStageId, toggleStageSelection } = selectionInfo;

  const permissionsInfo = useTaskPermissions({ ...props });
  const {
    canUserCreate,
    canUserUpdate,
    canUserDelete,
    canManageHierarchy,
    canEditTask,
    canAddSubtask,
    canCloneTask
  } = permissionsInfo;


  // 3. Persistence & Derived State
  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      sessionStorage.setItem(`session_task_view_${activeVertical}`, viewMode);
    }
    localStorage.setItem(`powerpod_task_view_${activeVertical}`, viewMode);
  }, [viewMode, activeVertical]);

  useEffect(() => {
    localStorage.setItem(`powerpod_task_my_tasks_${activeVertical}`, showMyTasksOnly);
  }, [showMyTasksOnly, activeVertical]);

  const drillPath = useCallback(() => {
    if (!drillDownId) return [];
    const path = [];
    let curr = (tasks || []).find(t => t.id === drillDownId);
    while (curr) {
      path.unshift(curr);
      curr = (tasks || []).find(t => t.id === curr.parentTask);
    }
    return path;
  }, [drillDownId, tasks])();

  // 4. Action Handlers
  const handleBulkAction = async (action) => {
    if (selectedTaskIds.length === 0) return;

    // Exclude virtual context nodes and assigned remarks locked for non-admin assignees
    const actionableTasks = selectedTasks.filter(
      t => !t.isContextOnly && !taskUtils.isAssignedRemarkLocked(t, permissions, user)
    );
    const actionableIds = actionableTasks.map(t => t.id);

    if (actionableIds.length === 0) {
      alert('Only an Admin can modify or delete remarks assigned to you.');
      clearSelection();
      return;
    }

    if (action === 'delete') {
      setConfirmDialog({
        isOpen: true,
        title: 'Confirm Bulk Delete',
        message: `Are you sure you want to permanently delete these ${actionableIds.length} tasks?`,
        onConfirm: async () => {
          setSaving(true);
          try {
            for (const id of actionableIds) await deleteTask(id);
            actualSetTasks(prev => prev.filter(t => !actionableIds.includes(t.id)));
            clearSelection();
          } catch (err) {
            alert("Some tasks could not be deleted.");
          } finally {
            setSaving(false);
            setConfirmDialog(p => ({ ...p, isOpen: false }));
          }
        }
      });
    } else if (['deprio', 'restore', 'forward', 'backward'].includes(action)) {
      if (action === 'deprio') await bulkUpdateTasks(actionableIds, { stage_id: 'DEPRIORITIZED' });
      else if (action === 'restore') await bulkUpdateTasks(actionableIds, { stage_id: 'BACKLOG' });
      else if (action === 'forward' || action === 'backward') {
        if (!sameStage) return;
        const currentIndex = STAGE_LIST.findIndex(s => s.id === commonStageId);
        let newIndex = currentIndex;
        if (action === 'forward' && currentIndex < STAGE_LIST.length - 1) newIndex++;
        if (action === 'backward' && currentIndex > 0) newIndex--;
        if (newIndex !== currentIndex) await bulkUpdateTasks(actionableIds, { stage_id: STAGE_LIST[newIndex].id });
      }
      clearSelection();
    }
  };

  const handleUIMoveTask = (taskId, newStageId) => {
    const task = tasks.find(t => t.id === taskId);
    if (!task || task.isContextOnly) return;
    if (taskUtils.isAssignedRemarkLocked(task, permissions, user)) {
      alert('Only an Admin can change a remark assigned to you.');
      return;
    }
    if (!taskUtils.canUserMoveTask(task, newStageId, permissions, user)) {
      alert("Manual movement restricted. Please use 'Upload Proof' to submit your work for review.");
      return;
    }
    updateTaskStage(taskId, newStageId);
  };

  const handleInternalDelete = (taskId) => {
    const task = tasks.find(t => t.id === taskId);
    if (!task || task.isContextOnly || taskUtils.isAssignedRemarkLocked(task, permissions, user)) return;
    setConfirmDialog({
      isOpen: true,
      title: 'Confirm Delete',
      message: 'Delete this task permanently?',
      onConfirm: async () => {
        setSaving(true);
        try {
          await deleteTask(taskId);
          // B6 FIX: use actualSetTasks (global store) not setTasks (view-scoped),
          // consistent with handleBulkAction's delete path.
          actualSetTasks(prev => prev.filter(t => t.id !== taskId));
        } catch (err) { alert("Delete failed."); }
        finally { setSaving(false); setConfirmDialog(p => ({ ...p, isOpen: false })); }
      }
    });
  };

  const handleMoveToParent = async (childId, parentId) => {
    // Guard: cannot promote a task to itself
    if (childId === parentId) return;
    const task = tasks.find(t => t.id === childId);
    if (!task || task.isContextOnly || taskUtils.isAssignedRemarkLocked(task, permissions, user)) return;

    // Guard: no-op if already at the requested level
    if (task.parentTask === (parentId ?? null)) return;

    setSaving(true);
    try {
      // Use the dedicated SECURITY DEFINER RPC so contributors and assignees
      // can promote without needing DELETE rights on task_context_links.
      const { error } = await supabase.rpc('rpc_promote_task', {
        p_task_id: childId,
        p_parent_id: parentId ?? null,
      });
      if (error) throw error;

      // Optimistic local update so the UI responds immediately
      setTasks(prev => prev.map(t =>
        t.id === childId ? { ...t, parentTask: parentId ?? null, isSubTask: !!parentId } : t
      ));

      // Background reconciliation to ensure triggers and computed fields are synced
      if (refreshTasks) refreshTasks(false);
    } catch (err) {
      alert(`Failed to promote task: ${err.message || 'Unknown error'}`);
    } finally {
      setSaving(false);
    }
  };

  // Shared helper so both full-form save and Magic Task quick-create resolve vertical context identically
  const buildNewTask = (taskPayload) => {
    const contextVid = (activeVertical && typeof activeVertical === 'string' && (activeVertical.includes('_') || activeVertical.includes('tasks')))
      ? activeVertical
      : (rootVerticalId || activeVertical);
    return { ...createInitialTask(taskPayload.text, contextVid), ...taskPayload };
  };

  const handleSaveTask = async (formData) => {
    const isEditing = !!(editingTask && editingTask.id);
    if (!formData || (!isEditing && !formData.text)) {
      console.warn('[TaskController] Blocked invalid handleSaveTask call:', { isEditing, formData });
      return false;
    }
    if (isEditing && (editingTask.isContextOnly || !canUserUpdate || taskUtils.isAssignedRemarkLocked(editingTask, permissions, user))) return false;
    if (!isEditing && !canUserCreate) return false;

    setSaving(true);
    try {
      if (isEditing) {
        const { files, ...taskPayload } = formData;
        await updateTask({ ...editingTask, ...taskPayload });
        
        if (files && files.length > 0) {
          await submitProofOfWork({
            taskId: editingTask.id,
            userId: user?.id,
            comment: taskPayload.description || `Attached photos during task edit.`,
            files,
            moveToReview: false
          });
        }
      } else {
        // Destructure files to prevent attempting to save the files array directly to tasks table columns
        const { files, ...taskPayload } = formData;
        const newTask = buildNewTask(taskPayload);
        
        let createdTask;
        if (addTask) {
          createdTask = await addTask(newTask);
        } else {
          setTasks(prev => {
            const temp = [...prev, newTask];
            createdTask = newTask;
            return temp;
          });
        }

        // Chaining Phase 2: If files are provided and the task exists, run the sequential upload
        const primaryTask = Array.isArray(createdTask) ? createdTask[0] : createdTask;
        const targetTaskId = primaryTask?.id;

        if (files && files.length > 0 && targetTaskId) {
          await submitProofOfWork({
            taskId: targetTaskId,
            userId: user?.id,
            comment: taskPayload.description || `Attached photos during task creation.`,
            files,
            moveToReview: false
          });
        }
      }
      setIsModalOpen(false); setEditingTask(null);
      return true;
    } catch (err) {
      const msg = err.message || 'Unknown error';
      if (msg.includes('ORPHAN_DETECTED')) {
        setConfirmDialog({
          isOpen: true,
          title: 'Removal Blocked',
          message: msg.split('ORPHAN_DETECTED: ')[1] || msg,
          confirmText: 'Understood',
          onConfirm: () => setConfirmDialog(p => ({ ...p, isOpen: false })),
          onCancel: null // Single button alert mode
        });
      } else {
        alert(`Failed to save: ${msg}`);
      }
      return false;
    }
    finally { setSaving(false); }
  };

  /**
   * Direct creation path for Magic Task Creator.
   * Always inserts a new task (never hijacked by stale editingTask) and rethrows
   * errors so the caller can preserve the user's draft text and display inline feedback.
   */
  const handleQuickCreateTask = async (formData) => {
    if (!canUserCreate) {
      throw new Error('You do not have permission to create tasks on this board.');
    }
    if (!formData?.text || !formData.text.trim()) {
      throw new Error('Task summary is required.');
    }

    setSaving(true);
    try {
      const { files: _ignoredFiles, ...taskPayload } = formData;
      const newTask = buildNewTask(taskPayload);

      if (addTask) {
        return await addTask(newTask);
      }

      setTasks(prev => [...prev, newTask]);
      return newTask;
    } finally {
      setSaving(false);
    }
  };

  const executeMerge = async (primaryTaskId) => {
    const primaryTask = tasks.find(t => t.id === primaryTaskId);
    if (!primaryTask) return;
    const duplicates = tasks.filter(t =>
      t.id !== primaryTaskId &&
      t.text === primaryTask.text &&
      t.verticalId === primaryTask.verticalId &&
      t.parentTask === primaryTask.parentTask && // DUP safety: Only merge within the same hierarchy
      t.assigned_to === primaryTask.assigned_to // DUP safety: Only merge if assigned to the same person
    );
    try {
      await bulkUpdateTasks(duplicates.map(t => t.id), { stage_id: 'DEPRIORITIZED' });
      setMergeTaskCluster(null);
    } catch (err) { alert('Merge failed.'); }
  };

  const handleClearBoard = async () => {
    const verticalTasks = (tasks || []).filter(t => t.verticalId === (rootVerticalId || activeVertical) && t.stageId !== 'DEPRIORITIZED');
    if (verticalTasks.length === 0) return;
    setConfirmDialog({
      isOpen: true,
      title: 'Clear Board',
      message: `Move ${verticalTasks.length} active tasks to Deferred?`,
      onConfirm: async () => {
        setSaving(true);
        try { await bulkUpdateTasks(verticalTasks.map(t => t.id), { stage_id: 'DEPRIORITIZED' }); }
        catch (err) { alert("Failed to clear board."); }
        finally { setSaving(false); setConfirmDialog(p => ({ ...p, isOpen: false })); }
      }
    });
  };

  const openAddModal = () => { setEditingTask(null); setIsModalOpen(true); };
  const openEditModal = (task) => { setEditingTask(task); setIsModalOpen(true); };
  const handleAddSubtask = (parentId) => {
    // Step 1: Resolve the parent task node safely
    const parentTask = tasks.find(t => t.id === parentId);

    // Step 2: Null safety guard — parent must exist in the current task list
    if (!parentTask) {
      alert("Error: Parent task node not found. The task list may be stale. Please refresh.");
      return;
    }

    // Step 3: Capability gate — use canAddSubtask instead of canManageHierarchy.
    // canAddSubtask grants access to managers, task creators, AND assigned field staff.
    // canManageHierarchy (the old gate) only allowed managers and creators.
    if (!canAddSubtask(parentTask)) {
      alert("Permission Denied: You do not have rights to add subtasks under this task.");
      return;
    }

    // Step 4: Cascade parent context fields to the child.
    // Sanitize metadata to prevent recursive fan-out (remove fan_out config if present)
    const sanitizedMetadata = { ...(parentTask.metadata || {}) };
    delete sanitizedMetadata.fan_out;
    delete sanitizedMetadata.is_fan_out_parent;

    setEditingTask({
      parentTask: parentId,                                                // Link to parent
      city: parentTask.city || '',                                         // Geographic context
      hub_ids: parentTask.hub_ids || (parentTask.hub_id ? [parentTask.hub_id] : []), // Hub context
      hub_id: parentTask.hub_id || null,                                  // Legacy field
      function: parentTask.function || '',                                 // Task domain
      assigned_to: [],                                                    // Subtasks start unassigned
      priority: parentTask.priority || 'Medium',                          // Inherit priority
      assigned_client_id: parentTask.assigned_client_id || '',            // Client context
      metadata: sanitizedMetadata                                          // Cleaned metadata
    });

    // Step 5: Open the task creation modal
    setIsModalOpen(true);
  };

  const handleCloneTask = (task) => {
    if (!task || task.isContextOnly) return;
    
    // Use modular clone utility to strip IDs and timestamps
    const cloneData = cloneUtils.prepareClone(task, { titleField: 'text' });

    setEditingTask(cloneData);
    setIsModalOpen(true);
  };

  return {
    ...filtersInfo,
    ...selectionInfo,
    ...permissionsInfo,
    isModalOpen, setIsModalOpen,
    editingTask, setEditingTask,
    saving,
    viewMode, setViewMode,
    showDeprioritized, setShowDeprioritized,
    showReworkOnly, setShowReworkOnly,
    showMyTasksOnly, setShowMyTasksOnly,
    searchQuery, setSearchQuery,
    drillDownId, setDrillDownId,
    drillPath,
    confirmDialog, setConfirmDialog,
    mergeTaskCluster, setMergeTaskCluster,
    handleBulkAction,
    handleUIMoveTask,
    updateTaskStage,
    handleInternalDelete,
    handleMoveToParent,
    handleSaveTask,
    handleQuickCreateTask,
    executeMerge,
    handleClearBoard,
    openAddModal, openEditModal, handleAddSubtask, handleCloneTask,
    canEditTask, canCloneTask
  };
};
