import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AttendanceApprovalDrawer from './AttendanceApprovalDrawer';
import * as editRequestService from '../../../services/employees/editRequestService';

vi.mock('../../../services/employees/editRequestService', () => ({
  approveRequest: vi.fn(),
  rejectRequest: vi.fn(),
}));

const sampleRequests = [
  {
    id: 'req-1',
    shift_date: '2026-12-19',
    suggested_status: 'absent',
    suggested_shift_type: null,
    suggested_leave_type: null,
    maker_note: 'Did not report to hub',
    employees: { id: 'emp-1', full_name: 'Kunal', emp_code: 'ZT5T9Q' },
    requester: { name: 'Riya Sharma', email: 'riya@example.com' },
  },
  {
    id: 'req-2',
    shift_date: '2026-12-18',
    suggested_status: 'present',
    suggested_shift_type: 'day',
    suggested_leave_type: null,
    maker_note: '',
    employees: { id: 'emp-2', full_name: 'Aarav', emp_code: 'AB12CD' },
    requester: { name: 'Riya Sharma', email: 'riya@example.com' },
  },
];

describe('AttendanceApprovalDrawer', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const baseProps = {
    isOpen: true,
    selectedCell: null,
    pendingRequests: sampleRequests,
    currentUser: { id: 'checker-1' },
    onClose: vi.fn(),
    onActionComplete: vi.fn(),
  };

  it('returns null when closed', () => {
    const { container } = render(<AttendanceApprovalDrawer {...baseProps} isOpen={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders single-row cards with employee name, semantic status, and quiet icon actions', () => {
    render(<AttendanceApprovalDrawer {...baseProps} />);

    expect(screen.getByText('Kunal')).toBeInTheDocument();
    expect(screen.getByText('Aarav')).toBeInTheDocument();
    expect(screen.getByText('Absent')).toBeInTheDocument();
    expect(screen.getByText('Present (Day)')).toBeInTheDocument();

    expect(screen.getByRole('button', { name: /approve request for kunal/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reject request for kunal/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /approve request for aarav/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reject request for aarav/i })).toBeInTheDocument();
  });

  it('toggles request details when tapping the card summary', async () => {
    const user = userEvent.setup();
    render(<AttendanceApprovalDrawer {...baseProps} />);

    expect(screen.queryByText(/Did not report to hub/i)).not.toBeInTheDocument();

    const summaryBtn = screen.getByRole('button', { name: /show details for kunal/i });
    await user.click(summaryBtn);

    expect(screen.getByText(/Did not report to hub/i)).toBeInTheDocument();
    expect(screen.getByText(/Submitted by Riya Sharma/i)).toBeInTheDocument();
  });

  it('approves a single request via its icon action and calls onActionComplete', async () => {
    const user = userEvent.setup();
    editRequestService.approveRequest.mockResolvedValueOnce({ error: null });

    render(<AttendanceApprovalDrawer {...baseProps} />);

    const kunalCard = screen.getByText('Kunal').closest('article');
    await user.click(within(kunalCard).getByRole('button', { name: /approve request for kunal/i }));

    expect(editRequestService.approveRequest).toHaveBeenCalledWith({
      requestId: 'req-1',
      reviewedBy: 'checker-1',
      request: sampleRequests[0],
    });
    expect(baseProps.onActionComplete).toHaveBeenCalledTimes(1);
  });

  it('opens inline rejection reason form and submits rejection note', async () => {
    const user = userEvent.setup();
    editRequestService.rejectRequest.mockResolvedValueOnce({ error: null });

    render(<AttendanceApprovalDrawer {...baseProps} />);

    const kunalCard = screen.getByText('Kunal').closest('article');
    await user.click(within(kunalCard).getByRole('button', { name: /reject request for kunal/i }));

    const noteInput = screen.getByLabelText(/rejection reason/i);
    await user.type(noteInput, 'Duplicate entry');
    await user.click(screen.getByRole('button', { name: /confirm reject/i }));

    expect(editRequestService.rejectRequest).toHaveBeenCalledWith({
      requestId: 'req-1',
      reviewedBy: 'checker-1',
      reviewNote: 'Duplicate entry',
    });
    expect(baseProps.onActionComplete).toHaveBeenCalledTimes(1);
  });

  it('hides per-row icon actions during bulk selection and runs bulk approve', async () => {
    const user = userEvent.setup();
    editRequestService.approveRequest.mockResolvedValue({ error: null });

    render(<AttendanceApprovalDrawer {...baseProps} />);

    await user.click(screen.getByLabelText(/select all/i));

    // Per-row actions are hidden in bulk mode so only the toolbar bulk bar is visible
    expect(screen.queryByRole('button', { name: /approve request for kunal/i })).not.toBeInTheDocument();

    const bulkApproveBtn = screen.getByRole('button', { name: /approve \(2\)/i });
    await user.click(bulkApproveBtn);

    expect(editRequestService.approveRequest).toHaveBeenCalledTimes(2);
    expect(baseProps.onActionComplete).toHaveBeenCalledTimes(1);
  });

  it('displays error banner when approveRequest fails', async () => {
    const user = userEvent.setup();
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    editRequestService.approveRequest.mockResolvedValueOnce({
      error: new Error('Network unavailable'),
    });

    render(<AttendanceApprovalDrawer {...baseProps} />);

    const kunalCard = screen.getByText('Kunal').closest('article');
    await user.click(within(kunalCard).getByRole('button', { name: /approve request for kunal/i }));

    expect(screen.getByText(/Network unavailable/i)).toBeInTheDocument();
    expect(baseProps.onActionComplete).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it('filters to selectedCell when provided and renders empty state when none match', () => {
    render(
      <AttendanceApprovalDrawer
        {...baseProps}
        selectedCell={{ employeeId: 'emp-999', date: '2026-12-19' }}
      />
    );

    expect(screen.getByText(/No pending requests for this cell/i)).toBeInTheDocument();
  });
});
