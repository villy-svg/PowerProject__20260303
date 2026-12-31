import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import UnmarkedAttendanceActionPanel from './UnmarkedAttendanceActionPanel';

const mockApprove = vi.fn();
const mockReject = vi.fn();
const mockSubmit = vi.fn();

vi.mock('../../services/employees/unmarkedAttendanceTaskService', () => ({
  ATTENDANCE_TASK_TYPES: {
    CONSECUTIVE_WEEKOFF: 'CONSECUTIVE_WEEKOFF_ESCALATION',
    UNMARKED: 'UNMARKED_ATTENDANCE',
    LEAVE_APPLICATION: 'LEAVE_APPLICATION',
  },
  getAttendanceOptionLabel: (status) => String(status || 'ABSENT').toUpperCase(),
  getAttendanceStatusBadgeTone: (status) => (status === 'leave' ? 'warning' : status === 'present' ? 'success' : 'danger'),
  formatAttendanceShiftDate: (d) => d || '2026-12-27',
  isSubjectEmployeeOfAttendanceTask: (task, user) =>
    Boolean(task?.metadata?.employee_id && user?.employeeId === task.metadata.employee_id),
  getSubjectAttendanceWarningText: (task) =>
    task?.metadata?.type === 'LEAVE_APPLICATION'
      ? 'Leave request for Mon, 12 Jan 2027 has been sent to your manager for review.'
      : '',
  canMarkAttendanceTask: (task, user) =>
    task?.stageId === 'BACKLOG' &&
    !(task?.metadata?.employee_id && user?.employeeId === task.metadata.employee_id),
  canReviewAttendanceTask: (task, user) =>
    task?.stageId === 'REVIEW' &&
    !(task?.metadata?.employee_id && user?.employeeId === task.metadata.employee_id),
  parseAttendanceOptionValue: (val) => ({ status: val || 'absent', shiftType: null }),
  toAttendanceOptionValue: (status) => status || 'absent',
  submitAttendanceTaskChoice: (...args) => mockSubmit(...args),
  approveAttendanceTask: (...args) => mockApprove(...args),
  rejectAttendanceTask: (...args) => mockReject(...args),
}));

vi.mock('./AttendanceStatusPicker', () => ({
  default: ({ value, onChange }) => (
    <button type="button" onClick={() => onChange('present')}>
      Picker: {value}
    </button>
  ),
}));

const REVIEW_TASK = {
  id: 'task-att-1',
  stageId: 'REVIEW',
  metadata: {
    type: 'UNMARKED_ATTENDANCE',
    employee_name: 'Asha Sharma',
    emp_code: 'PP-01',
    shift_date: '2026-12-27',
    hub_name: 'Electronic City',
    maker_name: 'Vinay Gowda',
    suggested_status: 'absent',
  },
};

describe('UnmarkedAttendanceActionPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApprove.mockResolvedValue({});
    mockReject.mockResolvedValue({});
    mockSubmit.mockResolvedValue({});
  });

  it('renders equal 50/50 Reject (ghost danger) and Approve (single halo primary) buttons in REVIEW stage', async () => {
    const onActionComplete = vi.fn();
    const { container } = render(
      <UnmarkedAttendanceActionPanel
        task={REVIEW_TASK}
        currentUser={{ id: 'reviewer-1', roleId: 'editor' }}
        onActionComplete={onActionComplete}
      />
    );

    const actions = container.querySelector('.attendance-task-panel__actions--pair');
    expect(actions).toBeInTheDocument();
    expect(actions.querySelectorAll('.halo-button')).toHaveLength(1);

    const rejectBtn = screen.getByRole('button', { name: /^Reject$/i });
    const approveBtn = screen.getByRole('button', { name: /^Approve$/i });
    expect(rejectBtn).toHaveClass('sys-btn-ghost', 'sys-btn-ghost--danger');
    expect(approveBtn).toHaveClass('halo-button', 'attendance-task-panel__btn--approve');

    fireEvent.click(approveBtn);
    await waitFor(() => {
      expect(mockApprove).toHaveBeenCalledWith('task-att-1', '');
      expect(onActionComplete).toHaveBeenCalledTimes(1);
    });
  });

  it('calls rejectAttendanceTask when Reject is clicked with a review note', async () => {
    render(
      <UnmarkedAttendanceActionPanel
        task={REVIEW_TASK}
        currentUser={{ id: 'reviewer-1', roleId: 'editor' }}
        onActionComplete={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText(/Review Note/i), {
      target: { value: 'Please double-check shift log' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Reject$/i }));

    await waitFor(() => {
      expect(mockReject).toHaveBeenCalledWith('task-att-1', 'Please double-check shift log');
    });
  });

  it('renders single primary halo-button in BACKLOG maker view', () => {
    const { container } = render(
      <UnmarkedAttendanceActionPanel
        task={{ ...REVIEW_TASK, stageId: 'BACKLOG' }}
        currentUser={{ id: 'maker-1', roleId: 'contributor' }}
        onActionComplete={vi.fn()}
      />
    );

    const submitBtn = screen.getByRole('button', { name: /Submit for Approval/i });
    expect(submitBtn).toHaveClass('halo-button', 'attendance-task-panel__btn--primary');
    expect(container.querySelectorAll('.halo-button')).toHaveLength(1);
  });

  it('renders Leave Application Review with single-occurrence leave reason, neutral leave type badge, and amber Leave status badge in REVIEW', () => {
    const leaveReviewTask = {
      id: 'task-leave-2',
      stageId: 'REVIEW',
      metadata: {
        type: 'LEAVE_APPLICATION',
        employee_id: 'emp-1',
        employee_name: 'Rahul Sharma',
        emp_code: 'PP-1042',
        shift_date: '2027-01-12',
        hub_name: 'BLR Koramangala',
        maker_name: 'Priya Nair',
        suggested_status: 'leave',
        leave_type: 'PL',
        leave_reason: 'Family wedding out of town',
        maker_note: 'Backup operator arranged',
      },
    };

    const { container } = render(
      <UnmarkedAttendanceActionPanel
        task={leaveReviewTask}
        currentUser={{ id: 'reviewer-1', employeeId: 'rev-1', roleId: 'editor' }}
        onActionComplete={vi.fn()}
      />
    );

    expect(screen.getByText('Leave Application Review')).toBeInTheDocument();
    expect(screen.getAllByText('Family wedding out of town')).toHaveLength(1);
    expect(screen.getByText('PL')).toHaveClass('badge-base');
    const statusBadge = container.querySelector('.attendance-task-panel__status-badge');
    expect(statusBadge).toHaveClass('attendance-task-panel__status-badge--warning');
  });

  it('renders read-only notice for subject employee on LEAVE_APPLICATION task', () => {
    const leaveBacklogTask = {
      id: 'task-leave-3',
      stageId: 'BACKLOG',
      metadata: {
        type: 'LEAVE_APPLICATION',
        employee_id: 'emp-1',
        employee_name: 'Rahul Sharma',
        shift_date: '2027-01-12',
        suggested_status: 'leave',
        leave_reason: 'Medical appointment',
      },
    };

    render(
      <UnmarkedAttendanceActionPanel
        task={leaveBacklogTask}
        currentUser={{ id: 'u-emp-1', employeeId: 'emp-1', roleId: 'viewer' }}
        onActionComplete={vi.fn()}
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      /Leave request for Mon, 12 Jan 2027 has been sent to your manager for review/i
    );
    expect(screen.queryByRole('button', { name: /Submit for Approval/i })).not.toBeInTheDocument();
  });
});
