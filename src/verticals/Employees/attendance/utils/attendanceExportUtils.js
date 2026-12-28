// Pure data builders and lazy-loaded ExcelJS exporter for the 3-sheet Attendance `.xlsx` workbook:
// 1) Attendance Matrix  2) Detailed Log (with GPS coords & hub distance)  3) Large Distance (>1000m)

import { ATTENDANCE_STATUS_META, formatAttendanceStatusLabel } from './attendanceStatusMeta';
import {
  getEmployeeJoiningDate,
  getEmployeeExitDate,
  isBeforeJoiningDate,
  isAfterExitDate,
  formatISTTime,
} from './attendanceDateUtils';
import { extractWorkedHubIds } from './attendanceHubUtils';
import {
  LARGE_DISTANCE_THRESHOLD_M,
  isLargeDistance,
  extractAttendanceGeoEvents,
} from './attendanceDistanceUtils';

export { formatISTTime, LARGE_DISTANCE_THRESHOLD_M };
export const LARGE_DISTANCE_SHEET_NAME = `Large Distance (>${LARGE_DISTANCE_THRESHOLD_M}m)`;

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HEADER_STYLE = {
  font: { bold: true },
  fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E0E0' } },
};

// Neutralizes formula injection (=, +, -, @) while preserving numbers and em-dash ('—').
export function sanitizeSpreadsheetCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return value;
  const str = String(value);
  return /^[=+\-@]/.test(str) ? `'${str}` : str;
}

// Deterministic UTC formatter: 'YYYY-MM-DD' -> '16 Dec (Wed)'
export function formatMatrixDateHeader(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return '';
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const utc = new Date(Date.UTC(y, m - 1, d));
  const day = String(utc.getUTCDate()).padStart(2, '0');
  return `${day} ${MONTH_NAMES[utc.getUTCMonth()] || ''} (${WEEKDAY_NAMES[utc.getUTCDay()] || ''})`;
}

export function formatMatrixCellCode(record, isOutOfWindow) {
  // Planned-only Day/Night roster cells are not actual attendance — export as unmarked
  const isPlannedShift = Boolean(record?.is_planned_shift);
  const status = isPlannedShift ? 'null' : (record?.attendance_status || 'null');
  const isUnmarked = !status || status === 'null';
  if (isOutOfWindow && isUnmarked) return '—';
  if (status === 'present') {
    if (record?.shift_type === 'day') return 'P (Day)';
    if (record?.shift_type === 'night') return 'P (Night)';
    return 'P';
  }
  return ATTENDANCE_STATUS_META[status]?.shortCode || String(status);
}

function extractEmpMeta(emp) {
  return {
    emp_code: sanitizeSpreadsheetCell(emp.emp_code || ''),
    full_name: sanitizeSpreadsheetCell(emp.full_name || emp.name || ''),
    primary_hub: sanitizeSpreadsheetCell(emp.hubs?.hub_code || emp.hubs?.name || ''),
    department: sanitizeSpreadsheetCell(emp.departments?.dept_code || emp.departments?.name || ''),
  };
}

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

function mergeRecordWithGeo(record, empId, date, geoRecordsMap) {
  const geo = geoRecordsMap instanceof Map ? geoRecordsMap.get(`${empId}_${date}`) : null;
  return geo ? { ...(record || {}), ...geo } : record;
}

export function buildAttendanceExportFilename({ startDate, endDate, hubLabel = '', employeeName = '' }) {
  const slugify = (val) =>
    String(val || '').trim().replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);

  const parts = ['attendance'];
  if (employeeName) {
    const empSlug = slugify(employeeName);
    if (empSlug) parts.push(empSlug);
  } else if (hubLabel && hubLabel !== 'All Hubs') {
    const hubSlug = slugify(hubLabel);
    if (hubSlug) parts.push(hubSlug);
  }
  if (startDate && endDate) parts.push(`${startDate}_to_${endDate}`);
  else if (startDate) parts.push(startDate);
  return `${parts.join('_')}.xlsx`;
}

// Sheet 1: Employee rows × Date columns + summary totals
export function buildAttendanceMatrixData({ employees = [], dateRange = [], getCellData }) {
  const safeEmployees = Array.isArray(employees) ? employees : [];
  const safeDates = Array.isArray(dateRange) ? dateRange : [];

  const columns = [
    { header: 'Emp Code', key: 'emp_code', width: 14 },
    { header: 'Employee Name', key: 'full_name', width: 24 },
    { header: 'Primary Hub', key: 'primary_hub', width: 14 },
    { header: 'Department', key: 'department', width: 14 },
    { header: 'Status', key: 'emp_status', width: 12 },
    ...safeDates.map((date) => ({ header: formatMatrixDateHeader(date), key: `d_${date}`, width: 14 })),
    // Split Present totals into Day, Night, and Total (includes shift-unspecified present records)
    { header: 'Present (Day)', key: 'sum_present_day', width: 14 },
    { header: 'Present (Night)', key: 'sum_present_night', width: 15 },
    { header: 'Present (Total)', key: 'sum_present', width: 15 },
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
      ...extractEmpMeta(emp),
      emp_status: sanitizeSpreadsheetCell(emp.status || ''),
      sum_present_day: 0, sum_present_night: 0, sum_present: 0,
      sum_week_off: 0, sum_leave: 0, sum_absent: 0, sum_unmarked: 0, sum_pending: 0,
    };

    safeDates.forEach((date) => {
      const record = typeof getCellData === 'function' ? getCellData(emp.id, date) : null;
      const isPlannedShift = Boolean(record?.is_planned_shift);
      const status = isPlannedShift ? 'null' : (record?.attendance_status || 'null');
      const isUnmarked = !status || status === 'null';
      const isOutOfWindow = isBeforeJoiningDate(date, joiningDate) || isAfterExitDate(date, exitDate);

      row[`d_${date}`] = sanitizeSpreadsheetCell(formatMatrixCellCode(record, isOutOfWindow));
      if (record?.has_pending_edit) row.sum_pending += 1;
      if (isOutOfWindow && isUnmarked) return;

      if (status === 'present') {
        row.sum_present += 1;
        if (record?.shift_type === 'day') row.sum_present_day += 1;
        else if (record?.shift_type === 'night') row.sum_present_night += 1;
      } else if (status === 'week-off') row.sum_week_off += 1;
      else if (status === 'leave') row.sum_leave += 1;
      else if (status === 'absent' || status === 'no-show' || status === 'no-call-no-show') row.sum_absent += 1;
      else row.sum_unmarked += 1;
    });

    return row;
  });

  return { columns, rows };
}

// Sheet 2: Flat per-day records with Check-In/Out (IST), Coordinates & Distance from Hub (m)
export function buildAttendanceDetailedLogData({ employees = [], dateRange = [], getCellData, hubMap, geoRecordsMap }) {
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
    { header: 'Check-In Coords', key: 'check_in_coords', width: 22 },
    { header: 'Check-In Distance (m)', key: 'check_in_distance_m', width: 21 },
    { header: 'Check-Out Coords', key: 'check_out_coords', width: 22 },
    { header: 'Check-Out Distance (m)', key: 'check_out_distance_m', width: 22 },
    { header: 'Source', key: 'source', width: 16 },
    { header: 'Pending Edit', key: 'pending_edit', width: 13 },
  ];

  const rows = [];
  safeEmployees.forEach((emp) => {
    const joiningDate = getEmployeeJoiningDate(emp);
    const exitDate = getEmployeeExitDate(emp);
    const meta = extractEmpMeta(emp);

    safeDates.forEach((date) => {
      const record = typeof getCellData === 'function' ? getCellData(emp.id, date) : null;
      const isPlannedShift = Boolean(record?.is_planned_shift);
      const status = isPlannedShift ? 'null' : (record?.attendance_status || 'null');
      const effectiveShiftType = isPlannedShift ? null : record?.shift_type;
      const isUnmarked = !status || status === 'null';
      const isOutOfWindow = isBeforeJoiningDate(date, joiningDate) || isAfterExitDate(date, exitDate);
      if (isOutOfWindow && isUnmarked && !record?.has_pending_edit) return;

      const source = isPlannedShift
        ? ''
        : record?.is_scheduled_only
          ? 'Scheduled'
          : record?.marked_source || (record?.first_login_time ? 'Self Check-In' : '');

      const merged = mergeRecordWithGeo(record, emp.id, date, geoRecordsMap);
      const { firstLoginEvent, lastLogoutEvent } = extractAttendanceGeoEvents(merged, emp, hubMap);

      rows.push({
        ...meta,
        shift_date: date,
        status_label: sanitizeSpreadsheetCell(formatAttendanceStatusLabel(status, effectiveShiftType)),
        shift_type: effectiveShiftType === 'day' ? 'Day' : effectiveShiftType === 'night' ? 'Night' : '',
        worked_hubs: sanitizeSpreadsheetCell(isUnmarked ? '' : resolveWorkedHubsLabel(record, emp, hubMap)),
        check_in: formatISTTime(record?.first_login_time),
        check_out: formatISTTime(record?.logout_time),
        check_in_coords: sanitizeSpreadsheetCell(firstLoginEvent?.coordsFormatted || ''),
        check_in_distance_m: firstLoginEvent?.distanceM ?? '',
        check_out_coords: sanitizeSpreadsheetCell(lastLogoutEvent?.coordsFormatted || ''),
        check_out_distance_m: lastLogoutEvent?.distanceM ?? '',
        source: sanitizeSpreadsheetCell(source),
        pending_edit: record?.has_pending_edit ? 'Yes' : 'No',
      });
    });
  });

  return { columns, rows };
}

// Sheet 3: Every Log In / Log Out event > LARGE_DISTANCE_THRESHOLD_M (2 rows on same day if both exceed)
export function buildAttendanceLargeDistanceData({ employees = [], dateRange = [], getCellData, hubMap, geoRecordsMap }) {
  const safeEmployees = Array.isArray(employees) ? employees : [];
  const safeDates = Array.isArray(dateRange) ? dateRange : [];

  const columns = [
    { header: 'Emp Code', key: 'emp_code', width: 14 },
    { header: 'Employee Name', key: 'full_name', width: 24 },
    { header: 'Date', key: 'shift_date', width: 13 },
    { header: 'Attendance Hub', key: 'attendance_hub', width: 18 },
    { header: 'Log In / Log Out', key: 'event_type', width: 16 },
    { header: 'Distance from Hub (m)', key: 'distance_from_hub_m', width: 22 },
    { header: 'Time (IST)', key: 'event_time', width: 14 },
    { header: 'Coordinates (Lat, Lng)', key: 'coordinates', width: 24 },
  ];

  const rows = [];
  safeEmployees.forEach((emp) => {
    const { emp_code, full_name } = extractEmpMeta(emp);
    safeDates.forEach((date) => {
      const record = typeof getCellData === 'function' ? getCellData(emp.id, date) : null;
      const { events } = extractAttendanceGeoEvents(mergeRecordWithGeo(record, emp.id, date, geoRecordsMap), emp, hubMap);
      events.forEach((evt) => {
        if (!isLargeDistance(evt.distanceM)) return;
        rows.push({
          emp_code,
          full_name,
          shift_date: date,
          attendance_hub: sanitizeSpreadsheetCell(evt.hubLabel || ''),
          event_type: evt.eventType,
          distance_from_hub_m: evt.distanceM,
          event_time: formatISTTime(evt.timestamp),
          coordinates: sanitizeSpreadsheetCell(evt.coordsFormatted || ''),
        });
      });
    });
  });

  rows.sort((a, b) =>
    String(a.shift_date).localeCompare(String(b.shift_date)) ||
    String(a.emp_code).localeCompare(String(b.emp_code)) ||
    (a.event_type === b.event_type ? 0 : a.event_type === 'Log In' ? -1 : 1)
  );

  return { columns, rows };
}

function addStyledWorksheet(workbook, name, { columns, rows }, frozenView) {
  const sheet = workbook.addWorksheet(name, { views: [frozenView] });
  sheet.columns = columns;
  rows.forEach((row) => sheet.addRow(row));
  const headerRow = sheet.getRow(1);
  headerRow.font = HEADER_STYLE.font;
  headerRow.fill = HEADER_STYLE.fill;
}

export async function generateAttendanceWorkbookBuffer({ employees, dateRange, getCellData, hubMap, geoRecordsMap }) {
  const excelMod = await import('exceljs');
  const ExcelJS = excelMod.default || excelMod;
  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date();

  const matrix = buildAttendanceMatrixData({ employees, dateRange, getCellData });
  const log = buildAttendanceDetailedLogData({ employees, dateRange, getCellData, hubMap, geoRecordsMap });
  const largeDist = buildAttendanceLargeDistanceData({ employees, dateRange, getCellData, hubMap, geoRecordsMap });

  addStyledWorksheet(workbook, 'Attendance Matrix', matrix, { state: 'frozen', xSplit: 2, ySplit: 1 });
  addStyledWorksheet(workbook, 'Detailed Log', log, { state: 'frozen', ySplit: 1 });
  addStyledWorksheet(workbook, LARGE_DISTANCE_SHEET_NAME, largeDist, { state: 'frozen', ySplit: 1 });

  return { buffer: await workbook.xlsx.writeBuffer(), largeDistanceCount: largeDist.rows.length };
}

export function triggerXlsxBlobDownload(buffer, filename) {
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function exportAttendanceBoardToXlsx({
  employees, dateRange, getCellData, hubMap, geoRecordsMap, startDate, endDate, hubLabel = '', employeeName = '',
}) {
  if (!Array.isArray(employees) || employees.length === 0) throw new Error('No employees available to export.');
  if (!Array.isArray(dateRange) || dateRange.length === 0) throw new Error('No dates selected to export.');

  const { buffer, largeDistanceCount } = await generateAttendanceWorkbookBuffer({
    employees, dateRange, getCellData, hubMap, geoRecordsMap,
  });
  const filename = buildAttendanceExportFilename({ startDate, endDate, hubLabel, employeeName });
  triggerXlsxBlobDownload(buffer, filename);
  return { filename, buffer, largeDistanceCount };
}
