import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import QuickMarkAttendance from './QuickMarkAttendance';

const mockFetchTasks = vi.fn();
const mockSubmitChoice = vi.fn();

vi.mock('../../app/contexts/TaskBoardContext', () => ({
  useTaskBoard: () => ({ fetchTasks: mockFetchTasks }),
}));

vi.mock('../../services/employees/unmarkedAttendanceTaskService', () => ({
  formatAttendanceShiftDate: (d) => d || 'N/A',
  parseAttendanceOptionValue: (v) => ({ status: v, shiftType: null }),
  toAttendanceOptionValue: (s) => s || 'absent',
  submitAttendanceTaskChoice: (...args) => mockSubmitChoice(...args),
}));

vi.mock('./AttendanceStatusPicker', () => ({
  default: ({ value, onChange }) => (
    <button type="button" onClick={() => onChange('present_day')}>
      Status: {value}
    </button>
  ),
}));

describe('QuickMarkAttendance', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const sampleTask = {
    id: 'task-1',
    metadata: {
      employee_name: 'Ravi Kumar',
      shift_date: '2026-12-27',
    },
  };

  it('mounts modal form with vertical-task-form flex scroll wrapper and submits choice', async () => {
    const user = userEvent.setup();
    mockSubmitChoice.mockResolvedValueOnce({});

    render(<QuickMarkAttendance task={sampleTask} />);

    await user.click(screen.getByRole('button', { name: /Mark Attendance/i }));

    const dialog = screen.getByRole('dialog');
    const form = dialog.querySelector('form');
    expect(form).toHaveClass('vertical-task-form');
    expect(dialog.querySelector('.modal-content-area.quick-mark-body')).toBeInTheDocument();
    expect(dialog.querySelector('.quick-mark-reason')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Submit for Approval/i }));
    expect(mockSubmitChoice).toHaveBeenCalledWith('task-1', 'absent', null, null);
    expect(mockFetchTasks).toHaveBeenCalledWith(false);
  });

  it('pre-selects leave and renders neutral leave reason + leave type for LEAVE_APPLICATION tasks', async () => {
    const user = userEvent.setup();
    mockSubmitChoice.mockResolvedValueOnce({});

    const leaveTask = {
      id: 'task-leave-1',
      metadata: {
        type: 'LEAVE_APPLICATION',
        employee_name: 'Rahul Sharma',
        shift_date: '2027-01-12',
        suggested_status: 'leave',
        leave_type: 'PL',
        leave_reason: 'Family wedding out of town',
      },
    };

    render(<QuickMarkAttendance task={leaveTask} />);
    await user.click(screen.getByRole('button', { name: /Mark Attendance/i }));

    expect(screen.getByText('Leave reason')).toBeInTheDocument();
    expect(screen.getByText('PL')).toHaveClass('badge-base');
    expect(screen.getByText('Family wedding out of town')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Status: leave/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Submit for Approval/i }));
    expect(mockSubmitChoice).toHaveBeenCalledWith('task-leave-1', 'leave', null, null);
  });

  it('shows Leave type label cleanly when leave_type is present without leave_reason', async () => {
    const user = userEvent.setup();
    render(
      <QuickMarkAttendance
        task={{
          id: 'task-leave-2',
          metadata: {
            type: 'LEAVE_APPLICATION',
            employee_name: 'Rahul Sharma',
            shift_date: '2027-01-13',
            suggested_status: 'leave',
            leave_type: 'SL',
          },
        }}
      />
    );
    await user.click(screen.getByRole('button', { name: /Mark Attendance/i }));
    expect(screen.getByText('Leave type')).toBeInTheDocument();
    expect(screen.getByText('SL')).toHaveClass('badge-base');
    expect(screen.queryByText('Leave reason')).not.toBeInTheDocument();
  });
});
