/**
 * attendanceBoardUtils.js
 * Pure helpers for EmployeeAttendanceBoard: hub options, search index records, and hub filtering/sorting.
 */

import { filterRecordsBySmartSearch } from '../../../../features/smart-search/smartSearchFilter';

/** Builds sorted Hub filter options (`All Hubs` first) from loaded employees. */
export function buildHubOptions(employees = []) {
  const map = new Map();
  (employees || []).forEach((emp) => {
    if (emp?.hubs?.id) {
      map.set(emp.hubs.id, emp.hubs.hub_code || emp.hubs.name);
    }
  });
  const sorted = Array.from(map.entries())
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([value, label]) => ({ value, label }));
  return [{ value: '', label: 'All Hubs' }, ...sorted];
}

/**
 * Builds Attendance Board search index records.
 * Intentionally omits raw `emp_code` on the returned object so SearchBar renders `description`
 * (compact attendance summary) instead of matching employee directory records.
 */
export function buildAttendanceSearchRecords(employees = [], dateRange = [], getCellData) {
  const days = Array.isArray(dateRange) ? dateRange : [];
  return (employees || []).map((emp) => {
    let present = 0;
    let weekOff = 0;
    let leave = 0;
    let absent = 0;
    let pending = 0;
    let unmarked = 0;
    const statusTokens = new Set();

    days.forEach((date) => {
      const rec = getCellData(emp.id, date);
      const isPlannedShift = Boolean(rec?.is_planned_shift);
      const st = isPlannedShift ? 'null' : (rec?.attendance_status || 'null');
      if (rec?.has_pending_edit) {
        pending++;
        statusTokens.add('pending');
      }
      if (isPlannedShift) {
        unmarked++;
        statusTokens.add('planned');
        if (rec?.shift_type) statusTokens.add(rec.shift_type);
      } else if (st === 'present') {
        present++;
        statusTokens.add('present');
        if (rec?.shift_type) statusTokens.add(rec.shift_type);
      } else if (st === 'week-off') {
        weekOff++;
        statusTokens.add('week-off');
        statusTokens.add('wo');
      } else if (st === 'leave') {
        leave++;
        statusTokens.add('leave');
      } else if (st === 'absent' || st === 'no-show' || st === 'no-call-no-show') {
        absent++;
        statusTokens.add('absent');
        statusTokens.add(st);
      } else {
        unmarked++;
        statusTokens.add('not marked');
        statusTokens.add('unmarked');
      }
    });

    const summaryParts = [];
    if (emp.emp_code) summaryParts.push(emp.emp_code);
    if (present) summaryParts.push(`${present}P`);
    if (weekOff) summaryParts.push(`${weekOff}WO`);
    if (leave) summaryParts.push(`${leave}L`);
    if (absent) summaryParts.push(`${absent}A`);
    if (pending) summaryParts.push(`${pending} Pending`);
    if (summaryParts.length === (emp.emp_code ? 1 : 0) && unmarked) {
      summaryParts.push(`${unmarked} Unmarked`);
    }

    const hubCode = emp.hubs?.hub_code || '';
    const hubName = emp.hubs?.name || '';
    const deptCode = emp.departments?.dept_code || '';

    return {
      id: emp.id,
      full_name: emp.full_name,
      dept_code: deptCode,
      hub_code: hubCode,
      description: summaryParts.join(' · '),
      search_text: [emp.full_name, emp.emp_code, hubCode, hubName, deptCode, ...statusTokens]
        .filter(Boolean)
        .join(' '),
    };
  });
}

/** Filters employees by optional hub ID and sorts by hub ('Unassigned' last) then name when grouped. */
export function filterAndSortBoardEmployees(employees = [], selectedHubId = '', groupByHub = false) {
  const source = employees || [];
  const filtered = selectedHubId
    ? source.filter((e) => e.hubs?.id === selectedHubId || e.hub_id === selectedHubId)
    : source;

  if (!groupByHub) return filtered;

  return [...filtered].sort((a, b) => {
    const hubA = a.hubs?.name || a.hubs?.hub_code || '';
    const hubB = b.hubs?.name || b.hubs?.hub_code || '';
    if (!hubA && hubB) return 1;
    if (hubA && !hubB) return -1;
    const hubCmp = hubA.localeCompare(hubB);
    if (hubCmp !== 0) return hubCmp;
    return (a.full_name || '').localeCompare(b.full_name || '');
  });
}

export { filterRecordsBySmartSearch };
