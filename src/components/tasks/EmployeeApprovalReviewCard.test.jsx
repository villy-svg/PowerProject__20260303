import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import EmployeeApprovalReviewCard from './EmployeeApprovalReviewCard';
import { parseEmployeeRequestPayloads } from './hooks/useSubmissionHistory';
import { REQUEST_TYPES } from '../../services/employees/employeeRequestService';

describe('parseEmployeeRequestPayloads', () => {
  it('returns null payloads for plain text or invalid JSON', () => {
    expect(parseEmployeeRequestPayloads('Plain description')).toEqual({
      bankUpdatePayload: null,
      statusChangePayload: null,
      photoUpdatePayload: null,
    });
    expect(parseEmployeeRequestPayloads('{"type":"BANK_UPDATE" broken')).toEqual({
      bankUpdatePayload: null,
      statusChangePayload: null,
      photoUpdatePayload: null,
    });
  });

  it('parses BANK_UPDATE, PROFILE_PHOTO_UPDATE, and normalizes DEACTIVATION payloads', () => {
    const bank = parseEmployeeRequestPayloads(JSON.stringify({
      type: REQUEST_TYPES.BANK_UPDATE,
      employeeName: 'Asha',
      oldDetails: { accountName: 'Old' },
      newDetails: { accountName: 'New' },
    }));
    expect(bank.bankUpdatePayload?.employeeName).toBe('Asha');

    const deactivation = parseEmployeeRequestPayloads(JSON.stringify({
      type: REQUEST_TYPES.DEACTIVATION,
      employeeName: 'Ravi',
      reason: 'Resigned',
    }));
    expect(deactivation.statusChangePayload).toMatchObject({
      employeeName: 'Ravi',
      fromStatus: 'Active',
      targetStatus: 'Inactive',
    });

    const photo = parseEmployeeRequestPayloads(JSON.stringify({
      type: REQUEST_TYPES.PROFILE_PHOTO_UPDATE,
      employeeName: 'Kiran',
      newAvatarUrl: 'https://example.com/new.jpg',
    }));
    expect(photo.photoUpdatePayload?.newAvatarUrl).toBe('https://example.com/new.jpg');
  });
});

describe('EmployeeApprovalReviewCard', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const bankPayload = {
    type: REQUEST_TYPES.BANK_UPDATE,
    employeeName: 'Asha',
    oldDetails: { accountName: 'Asha Old', accountNumber: '1111', ifscCode: 'HDFC0001', panNumber: 'ABCDE1234F' },
    newDetails: { accountName: 'Asha New', accountNumber: '2222', ifscCode: 'ICIC0002', panNumber: 'ABCDE1234F' },
  };

  it('shows approve/reject buttons only for authorized reviewers when unresolved and fires callbacks', async () => {
    const user = userEvent.setup();
    const onBankApproval = vi.fn();

    render(
      <EmployeeApprovalReviewCard
        bankUpdatePayload={bankPayload}
        canReviewEmployeeReq={true}
        isTaskResolved={false}
        taskStageId="REVIEW"
        updating={null}
        onBankApproval={onBankApproval}
      />
    );

    expect(screen.getByText(/Bank Details Update Request/i)).toBeInTheDocument();
    const approveBtn = screen.getByRole('button', { name: /Approve & Update Employee/i });
    const rejectBtn = screen.getByRole('button', { name: /Reject/i });
    const actionsRow = approveBtn.closest('.employee-request-actions');
    expect(actionsRow).toHaveClass('sys-action-bar');
    expect(actionsRow.querySelectorAll('.halo-button')).toHaveLength(1);
    expect(rejectBtn).toHaveClass('sys-btn-ghost', 'sys-btn-ghost--danger');
    expect(approveBtn).toHaveClass('halo-button');

    await user.click(approveBtn);
    await user.click(rejectBtn);

    expect(onBankApproval).toHaveBeenNthCalledWith(1, 'approved');
    expect(onBankApproval).toHaveBeenNthCalledWith(2, 'rejected');
  });

  it('hides actions for non-reviewers and displays resolved status banner when completed', () => {
    render(
      <EmployeeApprovalReviewCard
        bankUpdatePayload={bankPayload}
        canReviewEmployeeReq={false}
        isTaskResolved={true}
        taskStageId="COMPLETED"
        updating={null}
      />
    );

    expect(screen.queryByRole('button', { name: /Approve/i })).not.toBeInTheDocument();
    expect(screen.getByText(/This request has been Approved\./i)).toBeInTheDocument();
  });
});
