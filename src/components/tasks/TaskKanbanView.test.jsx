import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import TaskKanbanView from './TaskKanbanView';
import { STAGE_LIST } from '../../constants/stages';

const mockUseLayoutShell = vi.fn(() => ({ isMobile: true, shellType: 'mobile' }));

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => mockUseLayoutShell(),
}));

vi.mock('../../hooks/useKanbanDnd', () => ({
  useKanbanDnd: () => ({ isDragOver: false, dropProps: {} }),
}));

vi.mock('./TaskCard', () => ({
  default: ({ task }) => <div data-testid={`task-card-${task.id}`}>{task.text}</div>,
}));

const SAMPLE_TASKS = [
  { id: 't1', text: 'Inspect charger A1', stageId: 'BACKLOG', priority: 'High' },
  { id: 't2', text: 'Replace cable B2', stageId: 'IN_PROGRESS', priority: 'Urgent' },
];

const buildProps = (overrides = {}) => ({
  tasks: SAMPLE_TASKS,
  filteredTasks: SAMPLE_TASKS,
  stageList: STAGE_LIST,
  showDeprioritized: false,
  permissions: { canViewKanbanHierarchy: true, level: 'admin' },
  user: { id: 'u1', roleId: 'master_admin' },
  drillDownId: null,
  setDrillDownId: vi.fn(),
  drillPath: [],
  boardLabel: 'Hub Task Board',
  label: 'Hubs',
  selectedTaskIds: [],
  toggleTaskSelection: vi.fn(),
  toggleStageSelection: vi.fn(),
  canUserUpdate: true,
  canEditTask: () => true,
  canUserDelete: true,
  canManageHierarchy: () => true,
  canAddSubtask: () => true,
  canCloneTask: () => true,
  updateTaskStage: vi.fn(),
  deleteTask: vi.fn(),
  openEditModal: vi.fn(),
  onCloneTask: vi.fn(),
  openAddSubtaskModal: vi.fn(),
  openSubmissionModal: vi.fn(),
  onMoveToParent: vi.fn(),
  onDuplicateMerge: vi.fn(),
  onPromote: vi.fn(),
  TaskTileComponent: null,
  handleApproveSubmission: vi.fn(),
  handleRejectClick: vi.fn(),
  expandedTaskId: null,
  setExpandedTaskId: vi.fn(),
  groupByHubs: false,
  groupByEmployee: false,
  employeeStatusMap: {},
  ...overrides,
});

describe('TaskKanbanView — Mobile Track Requests Parity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseLayoutShell.mockReturnValue({ isMobile: true, shellType: 'mobile' });
  });

  it('renders mobile stage navigation tray with counts and switches active stage on tap', () => {
    render(<TaskKanbanView {...buildProps()} />);

    const pendingBtn = screen.getByRole('button', { name: /Pending/i });
    const inProgressBtn = screen.getByRole('button', { name: /In Progress/i });

    expect(pendingBtn).toHaveClass('active');
    expect(inProgressBtn).not.toHaveClass('active');

    fireEvent.click(inProgressBtn);
    expect(inProgressBtn).toHaveClass('active');
    expect(pendingBtn).not.toHaveClass('active');
  });

  it('renders "No tasks in this stage" empty state on mobile for empty stages, but not on desktop', () => {
    const { rerender } = render(<TaskKanbanView {...buildProps()} />);

    // REVIEW and COMPLETED have 0 tasks in SAMPLE_TASKS
    const emptyStates = screen.getAllByText('No tasks in this stage');
    expect(emptyStates.length).toBeGreaterThan(0);

    // Desktop should not render the mobile-only empty placeholder
    mockUseLayoutShell.mockReturnValue({ isMobile: false, shellType: 'desktop' });
    rerender(<TaskKanbanView {...buildProps()} />);
    expect(screen.queryByText('No tasks in this stage')).not.toBeInTheDocument();
  });

  it('renders compact mobile pill back button during drill-down and navigates up on tap', () => {
    const setDrillDownId = vi.fn();
    render(
      <TaskKanbanView
        {...buildProps({
          drillDownId: 'p2',
          drillPath: [
            { id: 'p1', text: 'Root Project' },
            { id: 'p2', text: 'Charger Upgrade' },
          ],
          setDrillDownId,
        })}
      />
    );

    const backBtn = screen.getByRole('button', { name: /← Back to Charger Upgrade/i });
    expect(backBtn).toBeInTheDocument();
    fireEvent.click(backBtn);
    expect(setDrillDownId).toHaveBeenCalledWith('p1');
  });

  it('renders desktop slash-separated drill-down breadcrumb when not mobile', () => {
    mockUseLayoutShell.mockReturnValue({ isMobile: false, shellType: 'desktop' });
    const setDrillDownId = vi.fn();
    render(
      <TaskKanbanView
        {...buildProps({
          drillDownId: 'p1',
          drillPath: [{ id: 'p1', text: 'Root Project' }],
          setDrillDownId,
        })}
      />
    );

    expect(screen.queryByRole('button', { name: /← Back to/i })).not.toBeInTheDocument();
    const rootBtn = screen.getByRole('button', { name: 'Hub Task Board' });
    fireEvent.click(rootBtn);
    expect(setDrillDownId).toHaveBeenCalledWith(null);
  });
});
