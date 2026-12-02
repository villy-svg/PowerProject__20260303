import { useState, useCallback, useEffect } from 'react';
import { supabase } from '../services/core/supabaseClient';
import { fetchEmployeeStatusDefinitions } from '../services/employees/employeeStatusService';

/**
 * useAssignees Hook
 * Centralized hook to fetch task-assignable employees (per employee_status_definitions)
 * for assignment dropdowns across all task forms and templates.
 */
export const useAssignees = (autoFetch = false) => {
  const [assignees, setAssignees] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const fetchAssignees = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const statusDefs = await fetchEmployeeStatusDefinitions();
      const assignableCodes = statusDefs
        .filter(def => def.can_be_task_assignee)
        .map(def => def.code);

      const { data, error: fetchError } = await supabase
        .from('employees')
        .select('id, full_name, emp_code, email, badge_id, manager_id, status, employee_roles(seniority_level)')
        .in('status', assignableCodes.length > 0 ? assignableCodes : ['Active'])
        .order('full_name');

      if (fetchError) throw fetchError;
      
      // Flatten the joined seniority_level (default to 1, matching employeeService)
      const processed = (data || []).map(emp => {
        const roleRel = Array.isArray(emp.employee_roles) ? emp.employee_roles[0] : emp.employee_roles;
        return {
          ...emp,
          seniority_level: roleRel?.seniority_level ?? 1,
        };
      });

      setAssignees(processed);
    } catch (err) {
      console.error('Error fetching assignees:', err);
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (autoFetch) {
      fetchAssignees();
    }
  }, [autoFetch, fetchAssignees]);

  return { assignees, loading, error, fetchAssignees };
};
