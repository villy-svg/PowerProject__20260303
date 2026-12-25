import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';

const { mockFetchTasks, mockUseAppNavigation } = vi.hoisted(() => ({
  mockFetchTasks: vi.fn(),
  mockUseAppNavigation: vi.fn(),
}));

vi.mock('../../hooks/useTasks', () => ({
  useTasks: () => ({
    tasks: [],
    setTasks: vi.fn(),
    loading: false,
    fetchTasks: mockFetchTasks,
    addTask: vi.fn(),
    updateTask: vi.fn(),
    updateTaskStage: vi.fn(),
    bulkUpdateTasks: vi.fn(),
    deleteTask: vi.fn(),
  }),
}));

vi.mock('../../hooks/useDailyTasks', () => ({
  useDailyTasks: () => ({
    tasks: [],
    addTask: vi.fn(),
    updateTask: vi.fn(),
    updateTaskStage: vi.fn(),
    bulkUpdateTasks: vi.fn(),
    deleteTask: vi.fn(),
  }),
}));

vi.mock('./AppNavigationContext', () => ({
  useAppNavigation: () => mockUseAppNavigation(),
}));

import { TaskBoardProvider, useTaskBoard } from './TaskBoardContext';

function Consumer() {
  const { ensureTasksLoaded } = useTaskBoard();
  return (
    <button type="button" onClick={ensureTasksLoaded}>
      Load Tasks
    </button>
  );
}

describe('TaskBoardContext — lazy task loading', () => {
  const user = { id: 'emp-user-1', roleId: 'vertical_viewer' };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does NOT fetch tasks on boot when activeVertical is null (Home) or attendance_self_service', () => {
    mockUseAppNavigation.mockReturnValue({ activeVertical: null });
    const { rerender } = render(
      <TaskBoardProvider user={user} verticals={{}}>
        <Consumer />
      </TaskBoardProvider>
    );
    expect(mockFetchTasks).not.toHaveBeenCalled();

    mockUseAppNavigation.mockReturnValue({ activeVertical: 'attendance_self_service' });
    rerender(
      <TaskBoardProvider user={user} verticals={{}}>
        <Consumer />
      </TaskBoardProvider>
    );
    expect(mockFetchTasks).not.toHaveBeenCalled();
  });

  it('fetches tasks automatically when navigating to a task vertical', () => {
    mockUseAppNavigation.mockReturnValue({ activeVertical: 'CHARGING_HUBS' });
    render(
      <TaskBoardProvider user={user} verticals={{}}>
        <Consumer />
      </TaskBoardProvider>
    );

    expect(mockFetchTasks).toHaveBeenCalledTimes(1);
    expect(mockFetchTasks).toHaveBeenCalledWith(true, { force: false });
  });

  it('loads tasks on demand when ensureTasksLoaded() is triggered', () => {
    mockUseAppNavigation.mockReturnValue({ activeVertical: null });
    const { getByRole } = render(
      <TaskBoardProvider user={user} verticals={{}}>
        <Consumer />
      </TaskBoardProvider>
    );

    expect(mockFetchTasks).not.toHaveBeenCalled();
    fireEvent.click(getByRole('button', { name: 'Load Tasks' }));
    expect(mockFetchTasks).toHaveBeenCalledWith(true, { force: false });
  });
});
