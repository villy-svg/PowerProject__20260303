/**
 * attendanceExportUtils.js
 *
 * Pure data builders and lazy-loaded ExcelJS exporter for the Attendance Board.
 * Produces a two-sheet `.xlsx` workbook:
 *   - Sheet 1 ("Attendance Matrix"): Employee rows × Date columns + summary totals
 *   - Sheet 2 ("Detailed Log"): Flat per-day records with Check-In/Out (IST), Shift Type, Worked Hubs & Pending Edit
 *
 * Skill compliance:
 *   development-best-practices §2 (Isolated pure business logic)
 *   development-best-practices §3 (Null guards, empty state handling)
 */

import {
  ATTENDANCE_STATUS_META,
  formatAttendanceStatusLabel,
} from './attendanceStatusMeta';
import {
  getEmployeeJoiningDate,
  getEmployeeExitDate,
  isBeforeJoiningDate,
  isAfterExitDate,
  formatISTTime,
} from './attendanceDateUtils';
import { extractWorkedHubIds } from './attendanceHubUtils';

export { formatISTTime };

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Neutralizes spreadsheet formula injection (leading =, +, -, @) on string values.
 * Preserves numeric values and the em-dash ('—') used for out-of-window cells.
 *
 * @param {unknown} value
 * @returns {string|number}
 */
export function sanitizeSpreadsheetCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return value;
  const str = String(value);
  if (/^[=+\-@]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Formats a 'YYYY-MM-DD' string as a compact matrix column header like "16 Dec (Wed)".
 * Uses UTC date components so output is deterministic across all host timezones.
 *
 * @param {string} dateStr
 * @returns {string}
 */
export function formatMatrixDateHeader(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return '';
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const utc = new Date(Date.UTC(y, m - 1, d));
  const day = String(utc.getUTCDate()).padStart(2, '0');
  const mon = MONTH_NAMES[utc.getUTCMonth()] || '';
  const wk = WEEKDAY_NAMES[utc.getUTCDay()] || '';
  return `${day} ${mon} (${wk})`;
}

/**
 * Resolves compact cell code for the Matrix sheet matching AttendanceGrid semantics.
 *
 * @param {object|null} record
 * @param {boolean} isOutOfWindow
 * @returns {string}
 */
export function formatMatrixCellCode(record, isOutOfWindow) {
  const status = record?.attendance_status || 'null';
  const isUnmarked = !status || status === 'null';

  if (isOutOfWindow && isUnmarked) {
    return '—';
  }
  if (status === 'present') {
    if (record?.shift_type === 'day') return 'P (Day)';
    if (record?.shift_type === 'night') return 'P (Night)';
    return 'P';
  }
  const meta = ATTENDANCE_STATUS_META[status];
  return meta ? meta.shortCode : String(status);
}

/**
 * Resolves worked hub codes for a shift record using hubMap, falling back to employee's primary hub.
 *
 * @param {object|null} record
 * @param {object|null} employee
 * @param {Map<string, object>|null} hubMap
 * @returns {string}
 */
function resolveWorkedHubsLabel(record, employee, hubMap) {
  const workedIds = extractWorkedHubIds(record);
  if (workedIds.length > 0 && hubMap instanceof Map) {
    const codes = workedIds
      .map((id) => {
        const hub = hubMap.get(String(id));
        return hub?.hub_code || hub?.name || null;
      })
      .filter(Boolean);
    if (codes.length > 0) return codes.join(', ');
  }
  return employee?.hubs?.hub_code || employee?.hubs?.name || '';
}

/**
 * Builds a clean, filesystem-safe `.xlsx` filename reflecting date range and optional hub/employee filter.
 *
 * @param {object} params
 * @param {string} params.startDate
 * @param {string} params.endDate
 * @param {string} [params.hubLabel]
 * @param {string} [params.employeeName]
 * @returns {string}
 */
export function buildAttendanceExportFilename({ startDate, endDate, hubLabel = '', employeeName = '' }) {
  const slugify = (val) =>
    String(val || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40);

  const parts = ['attendance'];
  if (employeeName) {
    const empSlug = slugify(employeeName);
    if (empSlug) parts.push(empSlug);
  } else if (hubLabel && hubLabel !== 'All Hubs') {
    const hubSlug = slugify(hubLabel);
    if (hubSlug) parts.push(hubSlug);
  }
  if (startDate && endDate) {
    parts.push(`${startDate}_to_${endDate}`);
  } else if (startDate) {
    parts.push(startDate);
  }
  return `${parts.join('_')}.xlsx`;
}

/**
 * Builds Sheet 1 ("Attendance Matrix") headers and row objects.
 *
 * @param {object} params
 * @param {Array<object>} params.employees
 * @param {Array<string>} params.dateRange
 * @param {function} params.getCellData
 * @returns {{ columns: Array<{header: string, key: string, width: number}>, rows: Array<object> }}
 */
export function buildAttendanceMatrixData({ employees = [], dateRange = [], getCellData }) {
  const safeEmployees = Array.isArray(employees) ? employees : [];
  const safeDates = Array.isArray(dateRange) ? dateRange : [];

  const columns = [
    { header: 'Emp Code', key: 'emp_code', width: 14 },
    { header: 'Employee Name', key: 'full_name', width: 24 },
    { header: 'Primary Hub', key: 'primary_hub', width: 14 },
    { header: 'Department', key: 'department', width: 14 },
    { header: 'Status', key: 'emp_status', width: 12 },
    ...safeDates.map((date) => ({
      header: formatMatrixDateHeader(date),
      key: `d_${date}`,
      width: 14,
    })),
    { header: 'Present', key: 'sum_present', width: 10 },
    { header: 'Week-Off', key: 'sum_week_off', width: 10 },
    { header: 'Leave', key: 'sum_leave', width: 10 },
    { header: 'Absent', key: 'sum_absent', width: 10 },
    { header: 'Unmarked', key: 'sum_unmarked', width: 11 },
    { header: 'Pending Edits', key: 'sum_pending', width: 13 },
  ];

  const rows = safeEmployees.map((emp) => {
    const joiningDate = getEmployeeJoiningDate(emp);
    const exitDate = getEmployeeExitDate(emp);

    const row = {
      emp_code: sanitizeSpreadsheetCell(emp.emp_code || ''),
      full_name: sanitizeSpreadsheetCell(emp.full_name || emp.name || ''),
      primary_hub: sanitizeSpreadsheetCell(emp.hubs?.hub_code || emp.hubs?.name || ''),
      department: sanitizeSpreadsheetCell(emp.departments?.dept_code || emp.departments?.name || ''),
      emp_status: sanitizeSpreadsheetCell(emp.status || ''),
    };

    let present = 0;
    let weekOff = 0;
    let leave = 0;
    let absent = 0;
    let unmarked = 0;
    let pending = 0;

    safeDates.forEach((date) => {
      const record = typeof getCellData === 'function' ? getCellData(emp.id, date) : null;
      const status = record?.attendance_status || 'null';
      const isUnmarked = !status || status === 'null';
      const isOutOfWindow = isBeforeJoiningDate(date, joiningDate) || isAfterExitDate(date, exitDate);

      row[`d_${date}`] = sanitizeSpreadsheetCell(formatMatrixCellCode(record, isOutOfWindow));

      if (record?.has_pending_edit) {
        pending += 1;
      }

      if (isOutOfWindow && isUnmarked) {
        return;
      }

      if (status === 'present') {
        present += 1;
      } else if (status === 'week-off') {
        weekOff += 1;
      } else if (status === 'leave') {
        leave += 1;
      } else if (status === 'absent' || status === 'no-show' || status === 'no-call-no-show') {
        absent += 1;
      } else {
        unmarked += 1;
      }
    });

    row.sum_present = present;
    row.sum_week_off = weekOff;
    row.sum_leave = leave;
    row.sum_absent = absent;
    row.sum_unmarked = unmarked;
    row.sum_pending = pending;

    return row;
  });

  return { columns, rows };
}

/**
 * Builds Sheet 2 ("Detailed Log") headers and flat row objects (1 row per employee × in-window date).
 * Out-of-window unmarked dates are omitted to keep payroll/pivot logs clean; any out-of-window date
 * with a legacy record or pending edit is still included.
 *
 * @param {object} params
 * @param {Array<object>} params.employees
 * @param {Array<string>} params.dateRange
 * @param {function} params.getCellData
 * @param {Map<string, object>} [params.hubMap]
 * @returns {{ columns: Array<{header: string, key: string, width: number}>, rows: Array<object> }}
 */
export function buildAttendanceDetailedLogData({ employees = [], dateRange = [], getCellData, hubMap }) {
  const safeEmployees = Array.isArray(employees) ? employees : [];
  const safeDates = Array.isArray(dateRange) ? dateRange : [];

  const columns = [
    { header: 'Emp Code', key: 'emp_code', width: 14 },
    { header: 'Employee Name', key: 'full_name', width: 24 },
    { header: 'Primary Hub', key: 'primary_hub', width: 14 },
    { header: 'Department', key: 'department', width: 14 },
    { header: 'Date', key: 'shift_date', width: 13 },
    { header: 'Status', key: 'status_label', width: 18 },
    { header: 'Shift Type', key: 'shift_type', width: 12 },
    { header: 'Worked Hub(s)', key: 'worked_hubs', width: 18 },
    { header: 'Check-In (IST)', key: 'check_in', width: 15 },
    { header: 'Check-Out (IST)', key: 'check_out', width: 15 },
    { header: 'Source', key: 'source', width: 16 },
    { header: 'Pending Edit', key: 'pending_edit', width: 13 },
  ];

  const rows = [];

  safeEmployees.forEach((emp) => {
    const joiningDate = getEmployeeJoiningDate(emp);
    const exitDate = getEmployeeExitDate(emp);
    const empCode = sanitizeSpreadsheetCell(emp.emp_code || '');
    const fullName = sanitizeSpreadsheetCell(emp.full_name || emp.name || '');
    const primaryHub = sanitizeSpreadsheetCell(emp.hubs?.hub_code || emp.hubs?.name || '');
    const department = sanitizeSpreadsheetCell(emp.departments?.dept_code || emp.departments?.name || '');

    safeDates.forEach((date) => {
      const record = typeof getCellData === 'function' ? getCellData(emp.id, date) : null;
      const status = record?.attendance_status || 'null';
      const isUnmarked = !status || status === 'null';
      const isOutOfWindow = isBeforeJoiningDate(date, joiningDate) || isAfterExitDate(date, exitDate);

      if (isOutOfWindow && isUnmarked && !record?.has_pending_edit) {
        return;
      }

      const shiftType = record?.shift_type === 'day'
        ? 'Day'
        : record?.shift_type === 'night'
          ? 'Night'
          : '';

      let source = '';
      if (record?.is_scheduled_only) {
        source = 'Scheduled';
      } else if (record?.marked_source) {
        source = record.marked_source;
      } else if (record?.first_login_time) {
        source = 'Self Check-In';
      }

      rows.push({
        emp_code: empCode,
        full_name: fullName,
        primary_hub: primaryHub,
        department,
        shift_date: date,
        status_label: sanitizeSpreadsheetCell(formatAttendanceStatusLabel(status, record?.shift_type)),
        shift_type: shiftType,
        worked_hubs: sanitizeSpreadsheetCell(
          isUnmarked ? '' : resolveWorkedHubsLabel(record, emp, hubMap)
        ),
        check_in: formatISTTime(record?.first_login_time),
        check_out: formatISTTime(record?.logout_time),
        source: sanitizeSpreadsheetCell(source),
        pending_edit: record?.has_pending_edit ? 'Yes' : 'No',
      });
    });
  });

  return { columns, rows };
}

/**
 * Generates the two-sheet `.xlsx` workbook buffer using lazy-loaded ExcelJS.
 *
 * @param {object} params
 * @param {Array<object>} params.employees
 * @param {Array<string>} params.dateRange
 * @param {function} params.getCellData
 * @param {Map<string, object>} [params.hubMap]
 * @returns {Promise<ArrayBuffer|Uint8Array>}
 */
export async function generateAttendanceWorkbookBuffer({ employees, dateRange, getCellData, hubMap }) {
  const excelMod = await import('exceljs');
  const ExcelJS = excelMod.default || excelMod;
  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date();

  const headerStyle = {
    font: { bold: true },
    fill: {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE0E0E0' },
    },
  };

  // Sheet 1: Attendance Matrix
  const matrix = buildAttendanceMatrixData({ employees, dateRange, getCellData });
  const matrixSheet = workbook.addWorksheet('Attendance Matrix', {
    views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }],
  });
  matrixSheet.columns = matrix.columns;
  matrix.rows.forEach((row) => matrixSheet.addRow(row));
  const matrixHeaderRow = matrixSheet.getRow(1);
  matrixHeaderRow.font = headerStyle.font;
  matrixHeaderRow.fill = headerStyle.fill;

  // Sheet 2: Detailed Log
  const log = buildAttendanceDetailedLogData({ employees, dateRange, getCellData, hubMap });
  const logSheet = workbook.addWorksheet('Detailed Log', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  logSheet.columns = log.columns;
  log.rows.forEach((row) => logSheet.addRow(row));
  const logHeaderRow = logSheet.getRow(1);
  logHeaderRow.font = headerStyle.font;
  logHeaderRow.fill = headerStyle.fill;

  return workbook.xlsx.writeBuffer();
}

/**
 * Triggers a browser Blob download of the Attendance Board `.xlsx` report.
 *
 * @param {object} params
 * @param {Array<object>} params.employees
 * @param {Array<string>} params.dateRange
 * @param {function} params.getCellData
 * @param {Map<string, object>} [params.hubMap]
 * @param {string} params.startDate
 * @param {string} params.endDate
 * @param {string} [params.hubLabel]
 * @param {string} [params.employeeName]
 * @returns {Promise<{ filename: string }>}
 */
export async function exportAttendanceBoardToXlsx({
  employees,
  dateRange,
  getCellData,
  hubMap,
  startDate,
  endDate,
  hubLabel = '',
  employeeName = '',
}) {
  if (!Array.isArray(employees) || employees.length === 0) {
    throw new Error('No employees available to export.');
  }
  if (!Array.isArray(dateRange) || dateRange.length === 0) {
    throw new Error('No dates selected to export.');
  }

  const buffer = await generateAttendanceWorkbookBuffer({
    employees,
    dateRange,
    getCellData,
    hubMap,
  });

  const filename = buildAttendanceExportFilename({
    startDate,
    endDate,
    hubLabel,
    employeeName,
  });

  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  return { filename };
}
