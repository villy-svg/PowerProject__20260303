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
    UNMARKED_ATTENDANCE: 'UNMARKED_ATTENDANCE',
  },
  getAttendanceOptionLabel: (status) => String(status || 'ABSENT').toUpperCase(),
  formatAttendanceShiftDate: (d) => d || '2026-12-27',
  isSubjectEmployeeOfAttendanceTask: () => false,
  getSubjectAttendanceWarningText: () => '',
  canMarkAttendanceTask: (task) => task?.stageId === 'BACKLOG',
  canReviewAttendanceTask: (task) => task?.stageId === 'REVIEW',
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
});
