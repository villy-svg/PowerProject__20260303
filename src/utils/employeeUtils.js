import { supabase } from '../services/core/supabaseClient';
import { statusIsDefaultVisible } from '../services/employees/employeeStatusService';

/**
 * Generates a unique 6-character permanent employee code.
 */
export const generateEmpCode = () => {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
};

/**
 * Calculates the dynamic Badge ID based on YY+YY+Role+Dept+Seq.
 */
export const calculateBadgeId = async (metadata, hireDate) => {
  const currentYY = new Date().getFullYear().toString().slice(-2);
  const isoYearMatch = typeof hireDate === 'string' && /^(\d{4})/.exec(hireDate.trim());
  const joinYear = isoYearMatch
    ? isoYearMatch[1]
    : new Date(hireDate || new Date()).getUTCFullYear().toString();
  const joinYY = joinYear.slice(-2);
  
  // Get role and dept codes if not provided
  let rCode = metadata.role_code;
  let dCode = metadata.dept_code;

  if (!rCode || !dCode) {
    const rolePromise = (metadata.role_id && metadata.role_id !== 'ALL') 
      ? supabase.from('employee_roles').select('role_code').eq('id', metadata.role_id).single()
      : Promise.resolve({ data: null });
      
    const deptPromise = (metadata.department_id && metadata.department_id !== 'ALL')
      ? supabase.from('departments').select('dept_code').eq('id', metadata.department_id).single()
      : Promise.resolve({ data: null });

    const [{ data: role }, { data: dept }] = await Promise.all([rolePromise, deptPromise]);
    rCode = role?.role_code;
    dCode = dept?.dept_code;
  }

  const finalR = (rCode || 'XXX').slice(0, 3).padEnd(3, 'X').toUpperCase();
  const finalD = (dCode || 'X').slice(0, 1).toUpperCase();
  
  const prefix = `${currentYY}${joinYY}${finalR}${finalD}`;
  
  // Find next sequence
  const { data: similar } = await supabase
    .from('employees')
    .select('badge_id')
    .ilike('badge_id', `${prefix}%`);
  
  let nextSeq = 1;
  if (similar && similar.length > 0) {
    const seqs = similar.map(s => parseInt(s.badge_id.slice(-3)) || 0);
    nextSeq = Math.max(...seqs) + 1;
  }
  
  return `${prefix}${nextSeq.toString().padStart(3, '0')}`;
};

/**
 * Logs a change to the employee_history table.
 */
export const logEmployeeHistory = async (empId, empData, changeType, changedBy = 'Dashboard User') => {
  const historyData = {
    employee_id: empId,
    full_name: empData.full_name,
    email: empData.email,
    phone: empData.phone,
    gender: empData.gender,
    dob: empData.dob,
    hub_id: empData.hub_id,
    role_id: empData.role_id,
    department_id: empData.department_id,
    emp_code: empData.emp_code,
    badge_id: empData.badge_id,
    status: empData.status || 'Active',
    hire_date: empData.hire_date,
    exit_date: empData.exit_date || null,
    rejoin_date: empData.rejoin_date || null,
    account_number: empData.account_number,
    ifsc_code: empData.ifsc_code,
    account_name: empData.account_name,
    pan_number: empData.pan_number,
    changed_by: changedBy,
    change_type: changeType
  };

  const { error } = await supabase.from('employee_history').insert([historyData]);
  if (error) console.error('History logging failed:', error);
};

/**
 * Pure compliance predicates for missing employee records (DEC NA, BANK NA, PAN NA).
 * Used by Employee Records Manager filter pills and tests.
 */
export const isDecMissing = (emp) => !emp?.declaration_uploaded;

export const isBankMissing = (emp) =>
  !String(emp?.account_number || '').trim() ||
  !String(emp?.ifsc_code || '').trim() ||
  !String(emp?.account_name || '').trim();

export const isPanMissing = (emp) => !String(emp?.pan_number || '').trim();

export const isProMissing = (emp) => !String(emp?.avatar_url || '').trim();

/**
 * Returns true if an employee matches all active missing-docs filter toggles (AND semantics).
 * @param {Object} emp
 * @param {{ decNa?: boolean, bankNa?: boolean, panNa?: boolean, proNa?: boolean }} missingFilters
 */
export const matchesMissingDocFilters = (emp, missingFilters = {}) => {
  if (missingFilters.decNa && !isDecMissing(emp)) return false;
  if (missingFilters.bankNa && !isBankMissing(emp)) return false;
  if (missingFilters.panNa && !isPanMissing(emp)) return false;
  if (missingFilters.proNa && !isProMissing(emp)) return false;
  return true;
};

/**
 * Formats the names of currently visible post-filter employees grouped by hub code
 * (alphabetical, with ALL / NO HUB / Unassigned last) for clean WhatsApp/Slack clipboard copy.
 * In tree view, mirrors EmployeeTree's default-visible status filter so copied names match what is shown.
 *
 * @param {Array<Object>} filteredEmployees
 * @param {{ viewMode?: string, statusMap?: Object }} [options]
 * @returns {{ text: string, count: number }}
 */
export const formatEmployeeNamesForCopy = (filteredEmployees = [], { viewMode = 'grid', statusMap } = {}) => {
  const visible = viewMode === 'tree'
    ? filteredEmployees.filter((emp) => statusIsDefaultVisible(emp?.status, statusMap))
    : filteredEmployees;

  const groups = new Map();
  let count = 0;

  for (const emp of visible) {
    const name = String(emp?.full_name || '').trim();
    if (!name) continue;
    const hubCode = String(emp?.hub_code || emp?.hubs?.hub_code || emp?.hubs?.name || '').trim() || 'Unassigned';
    if (!groups.has(hubCode)) groups.set(hubCode, []);
    groups.get(hubCode).push(name);
    count += 1;
  }

  if (count === 0) {
    return { text: '', count: 0 };
  }

  const trailingBuckets = new Set(['ALL', 'NO HUB', 'Unassigned']);
  const sortedHubCodes = Array.from(groups.keys()).sort((a, b) => {
    const aTrail = trailingBuckets.has(a);
    const bTrail = trailingBuckets.has(b);
    if (aTrail !== bTrail) return aTrail ? 1 : -1;
    return a.localeCompare(b);
  });

  const sections = sortedHubCodes.map((hubCode) => {
    const members = groups.get(hubCode).sort((a, b) => a.localeCompare(b));
    const lines = members.map((name, idx) => `${idx + 1}. ${name}`);
    return `${hubCode} (${members.length})\n${lines.join('\n')}`;
  });

  return {
    text: sections.join('\n\n'),
    count,
  };
};
