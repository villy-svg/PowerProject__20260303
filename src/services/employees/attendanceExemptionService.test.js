import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  canManageAttendanceExemptions,
  setEmployeeAttendanceExempt,
} from './attendanceExemptionService';

const mockRpc = vi.fn();

vi.mock('../core/supabaseClient', () => ({
  supabase: {
    rpc: (...args) => mockRpc(...args),
  },
}));

describe('attendanceExemptionService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('enforces RBAC: only Master Admin or Employees Admin can manage exemptions', () => {
    expect(canManageAttendanceExemptions({ roleId: 'master_admin' })).toBe(true);
    expect(
      canManageAttendanceExemptions({
        roleId: 'vertical_admin',
        verticalPermissions: { EMPLOYEES: { level: 'admin' } },
      })
    ).toBe(true);

    expect(canManageAttendanceExemptions({ roleId: 'master_editor' })).toBe(false);
    expect(
      canManageAttendanceExemptions({
        roleId: 'vertical_editor',
        verticalPermissions: { EMPLOYEES: { level: 'editor' } },
      })
    ).toBe(false);
    expect(canManageAttendanceExemptions(null)).toBe(false);
  });

  it('calls rpc_set_employee_attendance_exempt with boolean flag and throws on error', async () => {
    mockRpc.mockResolvedValueOnce({
      data: { id: 'emp-1', attendance_exempt: true },
      error: null,
    });

    const res = await setEmployeeAttendanceExempt('emp-1', true);
    expect(mockRpc).toHaveBeenCalledWith('rpc_set_employee_attendance_exempt', {
      p_employee_id: 'emp-1',
      p_exempt: true,
    });
    expect(res.attendance_exempt).toBe(true);

    mockRpc.mockResolvedValueOnce({ data: null, error: new Error('Forbidden') });
    await expect(setEmployeeAttendanceExempt('emp-1', false)).rejects.toThrow('Forbidden');
  });
});
