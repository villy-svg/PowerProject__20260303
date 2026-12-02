/**
 * Employee Service
 * Stateless service for all Supabase operations related to employees and their
 * linked lookup tables (hubs, roles, departments).
 * Canonical location: src/services/employees/employeeService.js
 *
 * Consuming hook: src/hooks/useEmployees.js
 */
import { supabase } from '../core/supabaseClient';
import { generateEmpCode, calculateBadgeId, logEmployeeHistory } from '../../utils/employeeUtils';
import {
  fetchEmployeeStatusDefinitions,
  getStatusDefinition,
} from './employeeStatusService';
import { isFutureDateIST } from '../../verticals/Employees/attendance/utils/attendanceDateUtils';

// ---------------------------------------------------------------------------
// Internal Utilities
// ---------------------------------------------------------------------------

/**
 * Resolve lookup IDs to human-readable codes for display.
 * @param {Object[]} employees - Raw employee rows from Supabase.
 * @param {Map} hubMap   - id -> hub_code
 * @param {Map} roleMap  - id -> { role_code, seniority_level }
 * @param {Map} deptMap  - id -> dept_code
 */
const resolveEmployeeCodes = (employees, hubMap, roleMap, deptMap) => {
  const empMap = new Map(employees.map(e => [e.id, e.full_name]));
  
  return employees.map(emp => ({
    ...emp,
    hub_code: emp.hub_id ? (hubMap.get(emp.hub_id) || 'NO HUB') : 'ALL',
    role_code: roleMap.get(emp.role_id)?.role_code || 'NO ROLE',
    seniority_level: roleMap.get(emp.role_id)?.seniority_level || 1,
    dept_code: deptMap.get(emp.department_id) || 'NO DEPT',
    manager_name: emp.manager_id ? (empMap.get(emp.manager_id) || 'Unknown') : 'None',
  }));
};

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export const employeeService = {
  /**
   * Fetch all employees and their linked lookup tables in parallel.
   * Returns both the resolved employee list and raw lookup data.
   * @returns {{ employees: Object[], hubs: Object[] }}
   */
  async getEmployees() {
    const [
      { data: emps, error: empErr },
      { data: hubsData, error: hubErr },
      { data: roles, error: roleErr },
      { data: depts, error: deptErr },
      statusDefs,
    ] = await Promise.all([
      supabase.from('employees').select('*, user_profiles(id, is_active)').order('full_name', { ascending: true }),
      supabase.from('hubs').select('id, hub_code').order('hub_code'),
      supabase.from('employee_roles').select('id, role_code, seniority_level'),
      supabase.from('departments').select('id, dept_code'),
      fetchEmployeeStatusDefinitions(),
    ]);

    if (empErr) throw empErr;
    if (hubErr) throw hubErr;
    if (roleErr) throw roleErr;
    if (deptErr) throw deptErr;

    const hubMap  = new Map((hubsData || []).map(h => [h.id, h.hub_code]));
    const roleMap = new Map((roles    || []).map(r => [r.id, { role_code: r.role_code, seniority_level: r.seniority_level }]));
    const deptMap = new Map((depts    || []).map(d => [d.id, d.dept_code]));

    // Flatten user_profiles(id, is_active) to user_id / app_user_id / is_app_user
    const processedEmps = (emps || []).map(e => {
      const profiles = Array.isArray(e.user_profiles)
        ? e.user_profiles
        : (e.user_profiles ? [e.user_profiles] : []);
      const activeProfile = profiles.find(p => p?.is_active !== false) || profiles[0] || null;
      const linkedUserId = activeProfile?.id || null;
      return {
        ...e,
        user_id: linkedUserId,
        app_user_id: linkedUserId,
        is_app_user: Boolean(activeProfile && activeProfile.is_active !== false),
      };
    });

    return {
      employees: resolveEmployeeCodes(processedEmps, hubMap, roleMap, deptMap),
      hubs: hubsData || [],
      statuses: statusDefs,
    };
  },

  /**
   * Insert a new employee record.
   * @param {Object} formData - Form values from EmployeeForm.
   * @returns {Object} The newly created employee row.
   */
  async addEmployee(formData) {
    const empCode = generateEmpCode();
    const badgeId = await calculateBadgeId(formData, formData.doj);

    const initialStatus = formData.status
      || (isFutureDateIST(formData.doj) ? 'Pre-Joining' : 'Active');

    const row = {
      full_name: formData.name,
      phone: formData.contactNumber,
      email: formData.emailId || null,
      gender: formData.gender,
      dob: formData.dob,
      hire_date: formData.doj || null,
      hub_id: (formData.hub_id === 'ALL' || !formData.hub_id) ? null : formData.hub_id,
      role_id: formData.role_id || null,
      department_id: formData.department_id || null,
      manager_id: formData.manager_id || null,
      account_number: formData.accountNumber,
      ifsc_code: formData.ifscCode,
      account_name: formData.accountName,
      pan_number: formData.panNumber || null,
      status: initialStatus,
      emp_code: empCode,
      badge_id: badgeId,
      avatar_url: formData.avatarUrl || null,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase.from('employees').insert([row]).select();
    if (error) throw error;

    if (data?.[0]) {
      await logEmployeeHistory(data[0].id, data[0], 'INSERT');
    }

    return data[0];
  },

  /**
   * Full update of an employee record. Re-generates badge ID if role or dept changed.
   * @param {string} id
   * @param {Object} formData
   * @returns {Object} The updated employee row.
   */
  async updateEmployee(id, formData) {
    const { data: current } = await supabase
      .from('employees')
      .select('role_id, department_id, badge_id, emp_code, hire_date')
      .eq('id', id)
      .single();

    let badgeId = current?.badge_id;
    if (current && (current.role_id !== formData.role_id || current.department_id !== formData.department_id)) {
      badgeId = await calculateBadgeId(formData, current.hire_date);
    }

    const row = {
      full_name: formData.name,
      phone: formData.contactNumber,
      email: formData.emailId || null,
      gender: formData.gender,
      dob: formData.dob,
      hire_date: formData.doj || null,
      hub_id: (formData.hub_id === 'ALL' || !formData.hub_id) ? null : formData.hub_id,
      role_id: formData.role_id || null,
      department_id: formData.department_id || null,
      manager_id: formData.manager_id || null,
      account_number: formData.accountNumber,
      ifsc_code: formData.ifscCode,
      account_name: formData.accountName,
      pan_number: formData.panNumber || null,
      ...(formData.exit_date !== undefined ? { exit_date: formData.exit_date || null } : {}),
      badge_id: badgeId,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase.from('employees').update(row).eq('id', id).select();
    if (error) throw error;

    if (data?.[0]) {
      await logEmployeeHistory(id, data[0], 'UPDATE');
    }

    return data[0];
  },

  /**
   * Update only the hub assignment for an employee.
   * @param {string} id
   * @param {string|null} newHubId
   * @returns {Object} The updated employee row.
   */
  async updateEmployeeHub(id, newHubId) {
    const row = {
      hub_id: (newHubId === 'ALL' || !newHubId) ? null : newHubId,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase.from('employees').update(row).eq('id', id).select();
    if (error) throw error;

    if (data?.[0]) {
      await logEmployeeHistory(id, data[0], 'UPDATE_HUB');
    }

    return data[0];
  },

  /**
   * Update only the bank details for an employee.
   * @param {string} id
   * @param {Object} bankDetails
   * @returns {Object} The updated employee row.
   */
  async updateEmployeeBankDetails(id, bankDetails) {
    const row = {
      account_number: bankDetails.accountNumber,
      ifsc_code: bankDetails.ifscCode,
      account_name: bankDetails.accountName,
      pan_number: bankDetails.panNumber,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase.from('employees').update(row).eq('id', id).select();
    if (error) throw error;

    if (data?.[0]) {
      await logEmployeeHistory(id, data[0], 'UPDATE_BANK_DETAILS');
    }

    return data[0];
  },

  /**
   * Direct status update (used by Master Admins; non-masters must use
   * createStatusChangeRequest via Maker-Checker). Uses the atomic
   * apply_employee_status_change_direct RPC to persist lifecycle dates
   * (exit_date / rejoin_date / rehire_count), reassign reportees, and audit.
   * @param {string} id
   * @param {string} targetStatus
   * @param {Record<string, Object>} [statusMap]
   * @param {{ exitDate?: string|null, rejoinDate?: string|null, reason?: string|null }} [options]
   */
  async updateStatus(id, targetStatus, statusMap, options = {}) {
    const { data, error } = await supabase.rpc('apply_employee_status_change_direct', {
      p_employee_id: id,
      p_target_status: targetStatus,
      p_reason: options?.reason?.trim() || null,
      p_exit_date: options?.exitDate || null,
      p_rejoin_date: options?.rejoinDate || null,
    });

    if (!error) {
      return data || targetStatus;
    }

    // Graceful fallback ONLY if the RPC does not exist yet on an unmigrated env
    const isMissingRpc = error.code === 'PGRST202' || /apply_employee_status_change_direct/i.test(error.message || '');
    if (!isMissingRpc) {
      throw error;
    }

    const destDef = getStatusDefinition(targetStatus, statusMap);
    const patch = {
      status: targetStatus,
      updated_at: new Date().toISOString(),
    };
    if (targetStatus === 'Inactive' && options?.exitDate) {
      patch.exit_date = options.exitDate;
    } else if (options?.rejoinDate) {
      patch.rejoin_date = options.rejoinDate;
      patch.exit_date = null;
    }

    const { data: rows, error: updErr } = await supabase
      .from('employees')
      .update(patch)
      .eq('id', id)
      .select();
    if (updErr) throw updErr;

    const updatedEmp = rows?.[0];
    if (updatedEmp) {
      await logEmployeeHistory(id, updatedEmp, 'STATUS_CHANGE');
    }

    if (destDef.reassigns_reportees && updatedEmp) {
      try {
        const newManagerId = updatedEmp.manager_id || null;
        const { data: reportees, error: repErr } = await supabase
          .from('employees')
          .update({ manager_id: newManagerId, updated_at: new Date().toISOString() })
          .eq('manager_id', id)
          .select('*');

        if (repErr) {
          console.error(`[HierarchyRepair] Failed to reassign reportees for ${updatedEmp.full_name}:`, repErr);
        } else if (reportees && reportees.length > 0) {
          await Promise.all(
            reportees.map(rep => logEmployeeHistory(rep.id, rep, 'HIERARCHY_REPAIR_INACTIVATION'))
          );
        }
      } catch (err) {
        console.error('[HierarchyRepair] Critical logical error during status transition:', err);
      }
    }

    return targetStatus;
  },

  /**
   * Look up existing employees matching phone, email, or PAN for Rejoiner Detection.
   * @param {{ phone?: string, email?: string, pan?: string }} criteria
   * @returns {Promise<Object[]>}
   */
  async findMatchingEmployees({ phone, email, pan } = {}) {
    try {
      const { data, error } = await supabase.rpc('rpc_find_matching_employees', {
        p_phone: phone || null,
        p_email: email || null,
        p_pan: pan || null,
      });
      if (error) {
        console.warn('[employeeService] Rejoiner lookup skipped:', error.message);
        return [];
      }
      return Array.isArray(data) ? data : [];
    } catch (err) {
      console.warn('[employeeService] Rejoiner lookup failed:', err?.message);
      return [];
    }
  },

  /**
   * Count existing attendance rows strictly after a proposed backdated exit_date.
   * @param {string} employeeId
   * @param {string} exitDate - 'YYYY-MM-DD'
   * @returns {Promise<number>}
   */
  async countPostExitAttendance(employeeId, exitDate) {
    if (!employeeId || !exitDate) return 0;
    try {
      const { data, error } = await supabase.rpc('rpc_count_post_exit_attendance', {
        p_employee_id: employeeId,
        p_exit_date: exitDate,
      });
      if (error) return 0;
      return typeof data === 'number' ? data : Number(data) || 0;
    } catch {
      return 0;
    }
  },

  /**
   * Legacy toggle helper preserved for backward compatibility.
   * @param {string} id
   * @param {'Active'|'Inactive'|string} currentStatus
   */
  async toggleStatus(id, currentStatus) {
    const newStatus = currentStatus === 'Active' ? 'Inactive' : 'Active';
    return this.updateStatus(id, newStatus);
  },

  /**
   * Permanently delete an employee record.
   * @param {string} id
   */
  async deleteEmployee(id) {
    const { error } = await supabase.from('employees').delete().eq('id', id);
    if (error) throw error;
  },

  /**
   * Bulk update multiple employee records (temporarily disabled).
   */
  async bulkUpdateEmployees() {
    throw new Error('Bulk update of employees is temporarily disabled.');
  },
};
