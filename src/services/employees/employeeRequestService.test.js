import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  REQUEST_TYPES,
  canReviewEmployeeRequests,
  isEmployeeApprovalTask,
  isProfilePhotoApprovalTask,
  parseEmployeeApprovalPayload,
  formatEmployeeApprovalSummary,
  createStatusChangeRequest,
  approveStatusChangeRequest,
  createPhotoUpdateRequest,
  approvePhotoUpdateRequest,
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
      p_exit_date: null,
      p_rejoin_date: null,
    });
    expect(created).toEqual({ status: 'created', task_id: 't-1' });

    mockRpc.mockResolvedValueOnce({ data: { status: 'created', task_id: 't-2' }, error: null });
    await createStatusChangeRequest('emp-1', 'Inactive', 'Resigned', { exitDate: '2026-12-02' });
    expect(mockRpc).toHaveBeenCalledWith('create_employee_status_change_request', {
      p_employee_id: 'emp-1',
      p_target_status: 'Inactive',
      p_reason: 'Resigned',
      p_exit_date: '2026-12-02',
      p_rejoin_date: null,
    });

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

  it('handles PROFILE_PHOTO_UPDATE detection, summary, and Maker-Checker RPCs', async () => {
    const photoTask = {
      description: JSON.stringify({
        type: REQUEST_TYPES.PROFILE_PHOTO_UPDATE,
        employeeId: 'emp-7',
        employeeName: 'Meera Nair',
        oldAvatarUrl: '',
        newAvatarUrl: 'https://example.com/new.jpg',
        requestedByName: 'Meera Nair',
      }),
    };

    expect(isEmployeeApprovalTask(photoTask)).toBe(true);
    expect(isProfilePhotoApprovalTask(photoTask)).toBe(true);
    expect(parseEmployeeApprovalPayload(photoTask)?.newAvatarUrl).toBe('https://example.com/new.jpg');
    expect(formatEmployeeApprovalSummary(photoTask)).toContain('Review Profile Picture');

    mockRpc.mockResolvedValueOnce({ data: { status: 'created', task_id: 't-photo' }, error: null });
    const created = await createPhotoUpdateRequest('emp-7', 'https://example.com/new.jpg');
    expect(mockRpc).toHaveBeenCalledWith('create_employee_photo_update_request', {
      p_employee_id: 'emp-7',
      p_new_avatar_url: 'https://example.com/new.jpg',
    });
    expect(created).toEqual({ status: 'created', task_id: 't-photo' });

    mockRpc.mockResolvedValueOnce({ data: { ok: true }, error: null });
    const approved = await approvePhotoUpdateRequest('t-photo');
    expect(mockRpc).toHaveBeenCalledWith('approve_employee_photo_update', { p_task_id: 't-photo' });
    expect(approved.ok).toBe(true);
  });
});
