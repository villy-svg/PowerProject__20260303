// @prod-critical
import { useState, useCallback, useMemo } from 'react';
import { employeeService } from '../services/employees/employeeService';
import {
  DEFAULT_EMPLOYEE_STATUS_DEFINITIONS,
  buildStatusMap,
} from '../services/employees/employeeStatusService';
import { masterErrorHandler } from '../services/core/masterErrorHandler';

/**
 * useEmployees Hook
 * Manages employee state and delegates all DB operations to employeeService.
 * Located in global hooks to allow cross-vertical access (e.g., Task Assignments).
 */
export const useEmployees = () => {
  const [employees, setEmployees] = useState([]);
  const [hubs, setHubs] = useState([]);
  const [statuses, setStatuses] = useState(DEFAULT_EMPLOYEE_STATUS_DEFINITIONS);
  const [loading, setLoading] = useState(false);

  const statusMap = useMemo(() => buildStatusMap(statuses), [statuses]);

  // ---------------------------------------------------------------------------
  // READ
  // ---------------------------------------------------------------------------

  const fetchEmployees = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true);
    try {
      const { employees: resolved, hubs: hubList, statuses: statusList } = await employeeService.getEmployees();

      setEmployees(resolved);
      setHubs(hubList);
      if (Array.isArray(statusList) && statusList.length > 0) {
        setStatuses(statusList);
      }
    } catch (error) {
      masterErrorHandler.handleDatabaseError(error, 'useEmployees.fetchEmployees');
      // Graceful fallback: refetch without joins on total failure
      try {
        const { data } = await (await import('../services/core/supabaseClient')).supabase
          .from('employees').select('*').order('full_name');
        setEmployees(data || []);
      } catch (_) { /* swallow fallback error */ }
    } finally {
      if (showLoading) setLoading(false);
    }
  }, []);

  // ---------------------------------------------------------------------------
  // CREATE
  // ---------------------------------------------------------------------------

  const addEmployee = async (formData) => {
    try {
      await employeeService.addEmployee(formData);
      await fetchEmployees(false);
    } catch (error) {
      masterErrorHandler.handleDatabaseError(error, 'useEmployees.addEmployee');
      throw error;
    }
  };

  // ---------------------------------------------------------------------------
  // UPDATE
  // ---------------------------------------------------------------------------

  const updateEmployee = async (id, formData) => {
    try {
      await employeeService.updateEmployee(id, formData);
      await fetchEmployees(false);
    } catch (error) {
      masterErrorHandler.handleDatabaseError(error, 'useEmployees.updateEmployee');
      throw error;
    }
  };

  const updateEmployeeHub = async (id, newHubId) => {
    // Optimistic UI update
    setEmployees(prev => prev.map(emp => {
      if (emp.id !== id) return emp;
      const hubCode = (newHubId === 'ALL' || !newHubId)
        ? 'ALL'
        : (hubs.find(h => h.id === newHubId)?.hub_code || 'NO HUB');
      return { ...emp, hub_id: (newHubId === 'ALL' || !newHubId) ? null : newHubId, hub_code: hubCode };
    }));

    try {
      await employeeService.updateEmployeeHub(id, newHubId);
      await fetchEmployees(false);
    } catch (error) {
      masterErrorHandler.handleDatabaseError(error, 'useEmployees.updateEmployeeHub');
      await fetchEmployees(false); // Revert on failure
      throw error;
    }
  };

  const changeStatus = async (id, targetStatus, options = {}) => {
    // Optimistic UI update
    setEmployees(prev => prev.map(emp => {
      if (emp.id !== id) return emp;
      const next = { ...emp, status: targetStatus };
      if (targetStatus === 'Inactive' && options?.exitDate) {
        next.exit_date = options.exitDate;
      } else if (emp.status === 'Inactive' && options?.rejoinDate) {
        next.rejoin_date = options.rejoinDate;
        next.exit_date = null;
      }
      return next;
    }));

    try {
      await employeeService.updateStatus(id, targetStatus, statusMap, options);
      await fetchEmployees(false);
    } catch (error) {
      masterErrorHandler.handleDatabaseError(error, 'useEmployees.changeStatus');
      await fetchEmployees(false); // Revert
      throw error;
    }
  };

  const toggleStatus = async (id, currentStatus) => {
    const optimisticStatus = currentStatus === 'Active' ? 'Inactive' : 'Active';
    return changeStatus(id, optimisticStatus);
  };

  // ---------------------------------------------------------------------------
  // DELETE
  // ---------------------------------------------------------------------------

  const deleteEmployee = async (id) => {
    try {
      await employeeService.deleteEmployee(id);
      setEmployees(prev => prev.filter(emp => emp.id !== id));
    } catch (error) {
      masterErrorHandler.handleDatabaseError(error, 'useEmployees.deleteEmployee');
      throw error;
    }
  };

  const bulkUpdateEmployees = async (ids, updates) => {
    try {
      setLoading(true);
      await employeeService.bulkUpdateEmployees(ids, updates);
      await fetchEmployees(false);
    } catch (error) {
      masterErrorHandler.handleDatabaseError(error, 'useEmployees.bulkUpdateEmployees');
      throw error;
    } finally {
      setLoading(false);
    }
  };

  // ---------------------------------------------------------------------------

  return {
    employees,
    hubs,
    statuses,
    statusMap,
    loading,
    fetchEmployees,
    addEmployee,
    updateEmployee,
    updateEmployeeHub,
    changeStatus,
    toggleStatus,
    deleteEmployee,
    bulkUpdateEmployees,
  };
};
