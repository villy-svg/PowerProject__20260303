// @prod-critical
import { useState, useCallback, useMemo } from 'react';
import { taskService } from '../services/tasks/taskService';
import { masterErrorHandler } from '../services/core/masterErrorHandler';

const getAllChildIds = (parentId, allTasks) => {
  let childIds = [];
  const directChildren = allTasks.filter(t => t.parentTask === parentId);
  for (const child of directChildren) {
    childIds.push(child.id);
    childIds = childIds.concat(getAllChildIds(child.id, allTasks));
  }
  return childIds;
};

/**
 * useTasks Hook
 * Manages all task state and delegates DB operations to taskService.
 * Replaces the scattered task CRUD logic that was previously in App.jsx.
 *
 * Usage in App.jsx:
 *   const { tasks, setTasks, loading, fetchTasks, addTask, updateTask,
 *           updateTaskStage, deleteTask, bulkUpdateTasks } = useTasks();
 */
export const useTasks = (user) => {
  const userId = user?.id ?? null;

  const [tasks, setTasks] = useState(() => {
    if (import.meta.env.DEV && import.meta.env.VITE_OFFLINE_BYPASS === 'true') {
      const cached = localStorage.getItem('powerpod_tasks_v5');
      if (cached) {
        try {
          return JSON.parse(cached);
        } catch (e) {
          console.error('UseTasks Cache Parse Error:', e);
          return [];
        }
      }
    }
    // Hydrate user-scoped task cache immediately on warm boot / OTA restart
    const cachedEntry = userId ? taskService.getCachedTasks(userId) : null;
    return cachedEntry?.tasks || [];
  });
  const [loading, setLoading] = useState(() => {
    const cachedEntry = userId ? taskService.getCachedTasks(userId) : null;
    return !(cachedEntry?.isFresh);
  });

  // ---------------------------------------------------------------------------
  // READ
  // ---------------------------------------------------------------------------

  const fetchTasks = useCallback(async (showLoading = true, options = {}) => {
    const force = options?.force !== false;
    // When force is false (initial boot), skip the heavy 6-join DB fetch if
    // a fresh (< 5 min) user-scoped cache already hydrated state.
    if (!force && userId) {
      const cachedEntry = taskService.getCachedTasks(userId);
      if (cachedEntry?.isFresh) {
        setTasks(cachedEntry.tasks);
        setLoading(false);
        return;
      }
    }

    if (showLoading) setLoading(true);
    try {
      const data = await taskService.getTasks(userId);
      setTasks(data);
    } catch (err) {
      masterErrorHandler.handleDatabaseError(err, 'useTasks.fetchTasks');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [userId]);

  // ---------------------------------------------------------------------------
  // CREATE
  // ---------------------------------------------------------------------------

  const addTask = async (taskData) => {
    // FIX Bug9: Multi-hub fan-out can take 2-4s (serial DB inserts + link syncs).
    // Show an optimistic placeholder immediately so the board doesn't appear frozen.
    // On success, replace the placeholder with real server data.
    // On failure, remove the placeholder and surface an error toast.
    const tempId = `optimistic-${Date.now()}`;
    const optimisticTask = {
      ...taskData,
      id: tempId,
      createdAt: new Date().toISOString(),
      isOptimistic: true,
    };
    setTasks(prev => [optimisticTask, ...prev]);

    try {
      const result = await taskService.addTask(taskData, user?.id);
      const newTasks = Array.isArray(result) ? result : [result];

      // Replace the optimistic placeholder with real server data; append any children
      setTasks(prev => {
        const withoutOptimistic = prev.filter(t => t.id !== tempId);
        const next = [...newTasks, ...withoutOptimistic];
        taskService.saveCachedTasks(next, userId);
        return next;
      });
      return newTasks[0]; // Return the primary/parent task for callers
    } catch (err) {
      // Rollback: remove the optimistic placeholder
      setTasks(prev => prev.filter(t => t.id !== tempId));
      masterErrorHandler.handleDatabaseError(err, 'useTasks.addTask');
      throw err;
    }
  };

  // ---------------------------------------------------------------------------
  // UPDATE
  // ---------------------------------------------------------------------------

  const updateTask = async (taskData) => {
    try {
      const result = await taskService.updateTask(taskData, user?.id);
      const updatedTasks = Array.isArray(result) ? result : [result];

      setTasks(prev => {
        const affectedIds = new Set(updatedTasks.map(t => t.id));
        const filtered = prev.filter(t => !affectedIds.has(t.id));
        const next = [...updatedTasks, ...filtered];
        taskService.saveCachedTasks(next, userId);
        return next;
      });

      // Return the primary task (the one with the original ID) for callers
      return updatedTasks.find(t => t.id === taskData.id) || updatedTasks[0];
    } catch (err) {
      masterErrorHandler.handleDatabaseError(err, 'useTasks.updateTask');
      throw err;
    }
  };

  const updateTaskStage = async (taskId, newStageId) => {
    let childIdsToUpdate = [];
    if (user?.roleId === 'master_admin' && newStageId === 'COMPLETED') {
      childIdsToUpdate = getAllChildIds(taskId, tasks);
    }
    const idsToUpdate = [taskId, ...childIdsToUpdate];

    // Optimistic UI update
    setTasks(prev => prev.map(t => idsToUpdate.includes(t.id) ? { ...t, stageId: newStageId } : t));
    try {
      let updatedRows = [];
      if (childIdsToUpdate.length > 0) {
        updatedRows = await taskService.bulkUpdateTasks(idsToUpdate, { stage_id: newStageId }, user?.id);
      } else {
        const updated = await taskService.updateTaskStage(taskId, newStageId, user?.id);
        if (updated) updatedRows = [updated];
      }
      // Merge server-returned row(s) directly instead of re-fetching the entire tasks table
      setTasks(prev => {
        const byId = new Map((updatedRows || []).map(r => [r.id, r]));
        const next = prev.map(t => byId.get(t.id) || t);
        taskService.saveCachedTasks(next, userId);
        return next;
      });
    } catch (err) {
      masterErrorHandler.handleDatabaseError(err, 'useTasks.updateTaskStage');
      // Revert on failure via full server reconciliation
      await fetchTasks(false, { force: true });
      throw err;
    }
  };

  const bulkUpdateTasks = async (taskIds, updates) => {
    try {
      const updatedTasks = await taskService.bulkUpdateTasks(taskIds, updates, user?.id);
      setTasks(prev => {
        const next = prev.map(t => {
          const updated = updatedTasks.find(u => u.id === t.id);
          return updated || t;
        });
        taskService.saveCachedTasks(next, userId);
        return next;
      });
    } catch (err) {
      masterErrorHandler.handleDatabaseError(err, 'useTasks.bulkUpdateTasks');
      throw err;
    }
  };

  // ---------------------------------------------------------------------------
  // DELETE
  // ---------------------------------------------------------------------------

  const deleteTask = async (taskId) => {
    try {
      await taskService.deleteTask(taskId);
      setTasks(prev => {
        const next = prev.filter(t => t.id !== taskId);
        taskService.saveCachedTasks(next, userId);
        return next;
      });
    } catch (err) {
      masterErrorHandler.handleDatabaseError(err, 'useTasks.deleteTask');
      throw err;
    }
  };

  // ---------------------------------------------------------------------------
  // HIERARCHY COMPUTATIONS
  // ---------------------------------------------------------------------------

  const parentTasks = useMemo(() =>
    tasks.filter(t => !t.isSubTask),
    [tasks]
  );

  const subTasksByParent = useMemo(() => {
    const map = {};
    tasks.forEach(t => {
      if (t.parentTask) {
        if (!map[t.parentTask]) map[t.parentTask] = [];
        map[t.parentTask].push(t);
      }
    });
    return map;
  }, [tasks]);

  const getSubTasks = useCallback((parentId) =>
    subTasksByParent[parentId] || [],
    [subTasksByParent]
  );

  // ---------------------------------------------------------------------------

  return {
    tasks,
    setTasks,    // exposed for optimistic updates (e.g. TaskController bulk delete)
    loading,
    fetchTasks,
    addTask,
    updateTask,
    updateTaskStage,
    bulkUpdateTasks,
    deleteTask,
    // Hierarchy
    parentTasks,
    subTasksByParent,
    getSubTasks,
  };
};
