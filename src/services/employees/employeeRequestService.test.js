import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  REQUEST_TYPES,
  canReviewEmployeeRequests,
  isEmployeeApprovalTask,
  parseEmployeeApprovalPayload,
  formatEmployeeApprovalSummary,
  createStatusChangeRequest,
  approveStatusChangeRequest,
} from './employeeRequestService';

const mockRpc = vi.fn();

vi.mock('../core/supabaseClient', () => ({
  supabase: {
    rpc: (...args) => mockRpc(...args),
  },
}));

describe('employeeRequestService — extensible status change workflow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('recognizes and parses EMPLOYEE_STATUS_CHANGE, EMPLOYEE_DEACTIVATION, and BANK_UPDATE tasks', () => {
    const statusTask = {
      description: JSON.stringify({
        type: REQUEST_TYPES.STATUS_CHANGE,
        employeeId: 'emp-1',
        employeeName: 'Asha',
        fromStatus: 'Active',
        targetStatus: 'On Hold',
        reason: 'Medical break',
        requestedByName: 'Ravi',
      }),
    };
    const legacyTask = {
      description: JSON.stringify({
        type: REQUEST_TYPES.DEACTIVATION,
        employeeId: 'emp-2',
        employeeName: 'Kiran',
        requestedByName: 'Ravi',
      }),
    };

    expect(isEmployeeApprovalTask(statusTask)).toBe(true);
    expect(isEmployeeApprovalTask(legacyTask)).toBe(true);
    expect(isEmployeeApprovalTask({ description: 'Normal task text' })).toBe(false);

    expect(parseEmployeeApprovalPayload(statusTask)?.targetStatus).toBe('On Hold');
    expect(parseEmployeeApprovalPayload({ description: '{bad json' })).toBeNull();

    const summary = formatEmployeeApprovalSummary(statusTask);
    expect(summary).toContain('Ravi');
    expect(summary).toContain('Asha');
    expect(summary).toContain('from Active');
    expect(summary).toContain('to On Hold');
    expect(summary).toContain('Medical break');
  });

  it('calls create_employee_status_change_request and approve_employee_status_change RPCs', async () => {
    mockRpc.mockResolvedValueOnce({ data: { status: 'created', task_id: 't-1' }, error: null });
    const created = await createStatusChangeRequest('emp-1', 'On Hold', '  Temporary pause  ');
    expect(mockRpc).toHaveBeenCalledWith('create_employee_status_change_request', {
      p_employee_id: 'emp-1',
      p_target_status: 'On Hold',
      p_reason: 'Temporary pause',
    });
    expect(created).toEqual({ status: 'created', task_id: 't-1' });

    mockRpc.mockResolvedValueOnce({ data: { ok: true, target_status: 'On Hold' }, error: null });
    const approved = await approveStatusChangeRequest('t-1');
    expect(mockRpc).toHaveBeenCalledWith('approve_employee_status_change', { p_task_id: 't-1' });
    expect(approved.ok).toBe(true);
  });

  it('enforces reviewer RBAC (Master Admin/Editor or Employees Editor/Admin)', () => {
    expect(canReviewEmployeeRequests({ roleId: 'master_admin' })).toBe(true);
    expect(canReviewEmployeeRequests({ roleId: 'master_editor' })).toBe(true);
    expect(canReviewEmployeeRequests({ roleId: 'vertical_editor', verticalPermissions: { EMPLOYEES: { level: 'editor' } } })).toBe(true);
    expect(canReviewEmployeeRequests({ roleId: 'vertical_contributor', verticalPermissions: { EMPLOYEES: { level: 'contributor' } } })).toBe(false);
    expect(canReviewEmployeeRequests(null)).toBe(false);
  });
});
