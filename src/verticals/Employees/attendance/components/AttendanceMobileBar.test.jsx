import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import AttendanceMobileBar from './AttendanceMobileBar';

vi.mock('../../../../app/contexts/AppNavigationContext', () => ({
  useBackButtonClose: vi.fn(),
  useAppNavigation: () => ({ activeVertical: 'employee_attendance_board' }),
}));

describe('AttendanceMobileBar', () => {
  const baseProps = {
    startDate: '2026-12-21',
    endDate: '2026-12-27',
    inputStart: '2026-12-21',
    inputEnd: '2026-12-27',
    setInputStart: vi.fn(),
    setInputEnd: vi.fn(),
    showDatePicker: false,
    setShowDatePicker: vi.fn(),
    onShiftWeek: vi.fn(),
    onApplyPreset: vi.fn(),
    onApplyDates: vi.fn(),
    canSuggestEdit: false,
    canRequestSelfLeave: true,
    showLeaveHint: true,
    onDismissLeaveHint: vi.fn(),
    canApprove: false,
    pendingRequestsCount: 0,
    isBoardLoading: false,
    onOpenBulkUpdate: vi.fn(),
    onOpenApprovals: vi.fn(),
    onRefresh: vi.fn(),
    mobileMode: 'by-employee',
    employees: [{ id: 'e1', full_name: 'Adarsha S', emp_code: 'EAUDWR' }],
    selectedEmployeeId: 'e1',
    onSelectEmployee: vi.fn(),
  };

  it('renders calendar icon date trigger (no truncated text, no top search icon), + icon only, and "Apply leave here" popup for Viewers', () => {
    render(<AttendanceMobileBar {...baseProps} />);

    const calBtn = screen.getByLabelText('Select date range');
    expect(calBtn.textContent.trim()).toBe(''); // Calendar icon only
    expect(screen.queryByLabelText('Search employees')).toBeNull(); // Search lives in bottom bar
    const plusBtn = screen.getByLabelText('Apply for leave');
    expect(plusBtn.textContent.trim()).toBe(''); // '+' icon only, no button text
    expect(screen.getByText('Apply leave here')).toBeTruthy();
  });

  it('places mode toggle on top, followed by employee selector in By Employee mode and date/action row', () => {
    const multiEmployees = [
      { id: 'e1', full_name: 'Adarsha S', emp_code: 'EAUDWR' },
      { id: 'e2', full_name: 'Bala K', emp_code: 'EBUK02' },
    ];

    const { container, rerender } = render(
      <AttendanceMobileBar
        {...baseProps}
        canSuggestEdit={true}
        canRequestSelfLeave={false}
        employees={multiEmployees}
        mobileMode="by-employee"
        onMobileModeChange={vi.fn()}
      />
    );

    const childrenByEmp = Array.from(container.querySelector('.attendance-mobile-bar').children);
    expect(childrenByEmp[0].className).toContain('attendance-mobile-mode-toggle');
    expect(childrenByEmp[1].className).toContain('attendance-mobile-list__selector');
    expect(childrenByEmp[2].className).toContain('attendance-mobile-bar__row');

    rerender(
      <AttendanceMobileBar
        {...baseProps}
        canSuggestEdit={true}
        canRequestSelfLeave={false}
        employees={multiEmployees}
        mobileMode="by-day"
        onMobileModeChange={vi.fn()}
      />
    );

    const childrenByDay = Array.from(container.querySelector('.attendance-mobile-bar').children);
    expect(childrenByDay[0].className).toContain('attendance-mobile-mode-toggle');
    expect(childrenByDay[1].className).toContain('attendance-mobile-bar__row');
    // Roster button is hidden when canManageRoster is false (default / Viewers)
    expect(screen.queryByRole('button', { name: /roster/i })).toBeNull();
  });

  it('renders Roster Manager button on mobile when canManageRoster is true and triggers onOpenRosterModal', () => {
    const onOpenRosterModal = vi.fn();
    render(
      <AttendanceMobileBar
        {...baseProps}
        canSuggestEdit={true}
        canRequestSelfLeave={false}
        canManageRoster={true}
        onOpenRosterModal={onOpenRosterModal}
      />
    );

    const rosterBtn = screen.getByRole('button', { name: /open roster manager/i });
    expect(rosterBtn).toBeTruthy();
    fireEvent.click(rosterBtn);
    expect(onOpenRosterModal).toHaveBeenCalledTimes(1);
  });
});
