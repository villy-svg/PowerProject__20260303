import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockMaybeSingle = vi.fn();
const mockEq = vi.fn(() => ({ maybeSingle: mockMaybeSingle }));
const mockSelect = vi.fn(() => ({ eq: mockEq }));
const mockFrom = vi.fn(() => ({ select: mockSelect }));

vi.mock('../core/supabaseClient', () => ({
  supabase: {
    from: (...args) => mockFrom(...args),
  },
}));

import {
  formatRoleLabel,
  formatIdCardDate,
  getUserInitials,
  buildFallbackIdCard,
  buildIdCardQrPayload,
  fetchUserIdCardDetails,
} from './employeeIdCardService';

describe('employeeIdCardService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('formats role labels, dates, and user initials cleanly', () => {
    expect(formatRoleLabel('master_admin')).toBe('Master Admin');
    expect(formatRoleLabel('site_manager')).toBe('Site Manager');
    expect(formatRoleLabel('')).toBe('Team Member');

    expect(getUserInitials('Priya Sharma')).toBe('PS');
    expect(getUserInitials('Aarav')).toBe('AA');
    expect(getUserInitials('')).toBe('PP');

    expect(formatIdCardDate('2025-03-12')).toContain('2025');
    expect(formatIdCardDate('invalid-date')).toBeNull();
    expect(formatIdCardDate(null)).toBeNull();
  });

  it('builds a safe fallback ID card when user has no linked employee record', async () => {
    const user = {
      id: 'user-1',
      name: 'Alex Verma',
      email: 'alex@powerpod.in',
      roleId: 'vertical_admin',
      isActive: true,
      employeeId: null,
    };

    const card = await fetchUserIdCardDetails(user);
    expect(mockFrom).not.toHaveBeenCalled();
    expect(card.fullName).toBe('Alex Verma');
    expect(card.roleName).toBe('Vertical Admin');
    expect(card.status).toBe('Active');
    expect(card.hasEmployeeRecord).toBe(false);
    expect(card.badgeId).toBe('');
  });

  it('fetches and normalizes full employee details from Supabase', async () => {
    mockMaybeSingle.mockResolvedValueOnce({
      data: {
        id: 'emp-42',
        full_name: 'Priya Sharma',
        emp_code: 'PP9921',
        badge_id: '2625OPS007',
        phone: '+91 9876543210',
        email: 'priya@powerpod.in',
        status: 'Active',
        hire_date: '2025-01-15',
        hub_id: 'hub-1',
        employee_roles: { name: 'Site Manager', role_code: 'SM' },
        departments: [{ name: 'Operations', dept_code: 'OPS' }],
        hubs: { name: 'Koramangala Hub', hub_code: 'BLR-01', city: 'Bengaluru' },
      },
      error: null,
    });

    const card = await fetchUserIdCardDetails({
      id: 'user-42',
      name: 'Priya',
      email: 'priya@powerpod.in',
      roleId: 'vertical_editor',
      employeeId: 'emp-42',
    });

    expect(mockFrom).toHaveBeenCalledWith('employees');
    expect(mockEq).toHaveBeenCalledWith('id', 'emp-42');
    expect(card).toMatchObject({
      fullName: 'Priya Sharma',
      empCode: 'PP9921',
      badgeId: '2625OPS007',
      phone: '+91 9876543210',
      email: 'priya@powerpod.in',
      status: 'Active',
      roleName: 'Site Manager',
      roleCode: 'SM',
      departmentName: 'Operations',
      departmentCode: 'OPS',
      hubName: 'Koramangala Hub',
      hubCode: 'BLR-01',
      hubCity: 'Bengaluru',
      hasEmployeeRecord: true,
    });
  });

  it('falls back gracefully when Supabase returns null row and propagates query errors', async () => {
    mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null });
    const missingCard = await fetchUserIdCardDetails({
      id: 'user-2',
      name: 'Ghost User',
      employeeId: 'emp-missing',
    });
    expect(missingCard.hasEmployeeRecord).toBe(false);
    expect(missingCard.fullName).toBe('Ghost User');

    mockMaybeSingle.mockResolvedValueOnce({ data: null, error: new Error('RLS denied') });
    await expect(
      fetchUserIdCardDetails({ id: 'user-3', name: 'Err User', employeeId: 'emp-err' })
    ).rejects.toThrow('RLS denied');
  });

  it('builds a structured QR verification payload', () => {
    const fallback = buildFallbackIdCard({ name: 'Rohan Rao', roleId: 'master_admin' });
    const payload = buildIdCardQrPayload({
      ...fallback,
      badgeId: '2625ADM001',
      empCode: 'AB12CD',
      hubName: 'Indiranagar Hub',
    });

    expect(payload).toContain('POWERPOD DIGITAL ID');
    expect(payload).toContain('Name: Rohan Rao');
    expect(payload).toContain('Badge ID: 2625ADM001');
    expect(payload).toContain('Emp Code: AB12CD');
    expect(payload).toContain('Hub: Indiranagar Hub');
  });
});
