import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const {
  mockGetTasks,
  mockGetCachedTasks,
  mockSaveCachedTasks,
  mockUpdateTask,
  mockUpdateTaskStage,
  mockBulkUpdateTasks,
} = vi.hoisted(() => ({
  mockGetTasks: vi.fn(),
  mockGetCachedTasks: vi.fn(),
  mockSaveCachedTasks: vi.fn(),
  mockUpdateTask: vi.fn(),
  mockUpdateTaskStage: vi.fn(),
  mockBulkUpdateTasks: vi.fn(),
}));

vi.mock('../services/tasks/taskService', () => ({
  taskService: {
    getTasks: mockGetTasks,
    getCachedTasks: mockGetCachedTasks,
    saveCachedTasks: mockSaveCachedTasks,
    updateTask: mockUpdateTask,
    updateTaskStage: mockUpdateTaskStage,
    bulkUpdateTasks: mockBulkUpdateTasks,
  },
}));

vi.mock('../services/core/masterErrorHandler', () => ({
  masterErrorHandler: {
    handleDatabaseError: vi.fn(),
  },
}));

import { useTasks } from './useTasks';

describe('useTasks — cache-first boot & zero post-mutation full-table refetches', () => {
  const user = { id: 'user-1', roleId: 'vertical_editor' };
  const sampleTasks = [{ id: 'task-1', text: 'Check charger', stageId: 'BACKLOG' }];

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCachedTasks.mockReturnValue(null);
  });

  it('skips DB fetch on boot (force: false) when fresh user-scoped cache exists', async () => {
    mockGetCachedTasks.mockReturnValue({ tasks: sampleTasks, isFresh: true });

    const { result } = renderHook(() => useTasks(user));

    await act(async () => {
      await result.current.fetchTasks(true, { force: false });
    });

    expect(mockGetTasks).not.toHaveBeenCalled();
    expect(result.current.tasks).toEqual(sampleTasks);
    expect(result.current.loading).toBe(false);
  });

  it('fetches from DB when cache is stale or force is true', async () => {
    mockGetCachedTasks.mockReturnValue({ tasks: sampleTasks, isFresh: false });
    const freshTasks = [{ id: 'task-1', text: 'Updated', stageId: 'IN_PROGRESS' }];
    mockGetTasks.mockResolvedValueOnce(freshTasks);

    const { result } = renderHook(() => useTasks(user));

    await act(async () => {
      await result.current.fetchTasks(true, { force: false });
    });

    expect(mockGetTasks).toHaveBeenCalledWith('user-1');
    expect(result.current.tasks).toEqual(freshTasks);
  });

  it('does NOT trigger full-table getTasks() after successful updateTask or updateTaskStage', async () => {
    mockGetCachedTasks.mockReturnValue({ tasks: sampleTasks, isFresh: true });
    mockUpdateTask.mockResolvedValueOnce([{ id: 'task-1', text: 'Edited', stageId: 'BACKLOG' }]);
    mockUpdateTaskStage.mockResolvedValueOnce({ id: 'task-1', text: 'Edited', stageId: 'COMPLETED' });

    const { result } = renderHook(() => useTasks(user));

    await act(async () => {
      await result.current.updateTask({ id: 'task-1', text: 'Edited' });
      await result.current.updateTaskStage('task-1', 'COMPLETED');
    });

    expect(mockGetTasks).not.toHaveBeenCalled();
    expect(result.current.tasks[0].stageId).toBe('COMPLETED');
    expect(mockSaveCachedTasks).toHaveBeenCalled();
  });

  it('reconciles with DB when updateTaskStage fails', async () => {
    mockGetCachedTasks.mockReturnValue({ tasks: sampleTasks, isFresh: true });
    mockUpdateTaskStage.mockRejectedValueOnce(new Error('RLS error'));
    mockGetTasks.mockResolvedValueOnce(sampleTasks);

    const { result } = renderHook(() => useTasks(user));

    await expect(
      act(async () => {
        await result.current.updateTaskStage('task-1', 'COMPLETED');
      })
    ).rejects.toThrow('RLS error');

    expect(mockGetTasks).toHaveBeenCalledWith('user-1');
  });
});
