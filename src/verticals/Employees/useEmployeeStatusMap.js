import { useEffect, useState } from 'react';
import { supabase } from '../../services/core/supabaseClient';
import {
  buildStatusMap,
  fetchEmployeeStatusDefinitions,
  getStatusDefinition,
} from '../../services/employees/employeeStatusService';

/**
 * Resolve an employee's raw status string against the canonical status definition map
 * (case-insensitive match so legacy lowercase values like "active" map cleanly).
 */
const resolveCanonicalStatus = (rawStatus, defsMap) => {
  const trimmed = String(rawStatus || '').trim();
  if (!trimmed) return 'Active';
  if (defsMap[trimmed]) return trimmed;
  const lower = trimmed.toLowerCase();
  const matchedCode = Object.keys(defsMap).find((code) => code.toLowerCase() === lower);
  return matchedCode || trimmed;
};

/**
 * useEmployeeStatusMap
 * Returns { [employeeId]: { name, status, isActive, statusDef } } for ALL employees
 * (Active, On Hold, Pre-Joining, Inactive, and any DB-defined custom statuses).
 * Only fetches when `enabled` is true.
 */
export const useEmployeeStatusMap = (enabled = true) => {
  const [statusMap, setStatusMap] = useState({});

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      const [{ data, error }, definitions] = await Promise.all([
        supabase.from('employees').select('id, full_name, status'),
        fetchEmployeeStatusDefinitions(),
      ]);
      if (error || cancelled) {
        if (error) console.error('Error fetching employee statuses:', error);
        return;
      }
      const defsMap = buildStatusMap(definitions);
      const map = {};
      (data || []).forEach((e) => {
        const status = resolveCanonicalStatus(e.status, defsMap);
        map[e.id] = {
          name: e.full_name,
          status,
          isActive: status.toLowerCase() === 'active',
          statusDef: getStatusDefinition(status, defsMap),
        };
      });
      setStatusMap(map);
    })();
    return () => { cancelled = true; };
  }, [enabled]);

  return statusMap;
};
