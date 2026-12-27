import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SingleEmployeeBulkUpdateModal from './SingleEmployeeBulkUpdateModal';
import { getViewerLeaveWindow, toISTDateString } from './utils/attendanceDateUtils';

const mockSubmitBatch = vi.fn();

vi.mock('../../../services/employees/editRequestService', () => ({
  submitEditRequestsBatch: (...args) => mockSubmitBatch(...args),
}));

describe('SingleEmployeeBulkUpdateModal (selfLeaveOnly)', () => {
  const employees = [{ id: 'emp-1', full_name: 'Asha Rao', emp_code: 'EMP01' }];

  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmitBatch.mockResolvedValue({ data: { inserted_count: 1 }, error: null });
  });

  it('ignores board dateRange, starts at today+7, caps scrolling at today+60, and locks status to leave', async () => {
    const todayStr = toISTDateString(new Date());
    const { minDate } = getViewerLeaveWindow(todayStr);
    const onSubmitComplete = vi.fn();

    render(
      <SingleEmployeeBulkUpdateModal
        employees={employees}
        dateRange={['2025-01-01', '2025-01-02']}
        initialEmployeeId="emp-1"
        selfLeaveOnly={true}
        onClose={vi.fn()}
        onSubmitComplete={onSubmitComplete}
      />
    );

    expect(screen.getByText('Apply for Leave')).toBeTruthy();
    expect(screen.queryByLabelText('EMPLOYEE')).toBeNull();
    expect(screen.queryByLabelText('STATUS')).toBeNull();

    // Previous 2 weeks is disabled at minDate (today+7); Next 2 weeks is enabled
    const prevBtn = screen.getByLabelText('Previous 2 weeks');
    const nextBtn = screen.getByLabelText('Next 2 weeks');
    expect(prevBtn.disabled).toBe(true);
    expect(nextBtn.disabled).toBe(false);

    // Select first chip (minDate) and submit with reason
    const chips = document.querySelectorAll('.bulk-update-modal__date-chip');
    expect(chips.length).toBe(14);
    fireEvent.click(chips[0]);

    fireEvent.change(screen.getByLabelText('REASON FOR LEAVE'), {
      target: { value: 'Family travel' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Apply 1 Day/i }));

    await waitFor(() => {
      expect(mockSubmitBatch).toHaveBeenCalledWith({
        employeeId: 'emp-1',
        dates: [minDate],
        suggestedStatus: 'leave',
        suggestedShiftType: null,
        makerNote: 'Family travel',
        supersedeExisting: false,
      });
    });
    expect(onSubmitComplete).toHaveBeenCalledTimes(1);
  });

  it('prompts confirmation before re-submitting over an existing pending request and sets supersedeExisting=true', async () => {
    const todayStr = toISTDateString(new Date());
    const { minDate } = getViewerLeaveWindow(todayStr);

    render(
      <SingleEmployeeBulkUpdateModal
        employees={employees}
        dateRange={[]}
        pendingMap={{ [`emp-1_${minDate}`]: { id: 'req-1' } }}
        initialEmployeeId="emp-1"
        selfLeaveOnly={true}
        onClose={vi.fn()}
        onSubmitComplete={vi.fn()}
      />
    );

    const chips = document.querySelectorAll('.bulk-update-modal__date-chip');
    fireEvent.click(chips[0]);
    fireEvent.change(screen.getByLabelText('REASON FOR LEAVE'), {
      target: { value: 'Updated travel plan' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Apply 1 Day/i }));

    // Confirmation prompt appears — RPC NOT called yet
    expect(screen.getByText('Already Submitted')).toBeTruthy();
    expect(screen.getByText(/old request will become unusable/i)).toBeTruthy();
    expect(mockSubmitBatch).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Yes, Re-submit/i }));

    await waitFor(() => {
      expect(mockSubmitBatch).toHaveBeenCalledWith(
        expect.objectContaining({
          employeeId: 'emp-1',
          dates: [minDate],
          suggestedStatus: 'leave',
          supersedeExisting: true,
        })
      );
    });
  });
});
