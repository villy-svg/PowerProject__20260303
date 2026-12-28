// Pure ExcelJS template generator & dry-run parser for the Hub-Wise Roster Manager (.xlsx).
// Generates hub-wise sections for ALL hubs, native D/N/WO/L dropdowns, per-hub COUNTIF summaries,
// grand totals, conditional colors, and a Legend tab.

import {
  buildDateRange,
  formatReadableDate,
  getEmployeeJoiningDate,
  getEmployeeExitDate,
  isBeforeJoiningDate,
  isAfterExitDate,
  getTodayISTString,
} from './attendanceDateUtils';
import { formatMatrixDateHeader, sanitizeSpreadsheetCell } from './attendanceExportUtils';

export const MAX_ROSTER_DAYS = 15;
export const ROSTER_SHEET_NAME = 'Roster';
export const LEGEND_SHEET_NAME = 'Legend';
const META_ROW_MARKER = '__ROSTER_DATES__';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Single source of truth for codes, DB mapping, summary labels, and Excel tint colors
const ROSTER_CODE_SPECS = [
  { key: 'day', code: 'D', attendance_status: 'present', shift_type: 'day', label: 'Day Shift', short: 'Day (D)', bg: 'FFFEF3C7', fg: 'FF92400E' },
  { key: 'night', code: 'N', attendance_status: 'present', shift_type: 'night', label: 'Night Shift', short: 'Night (N)', bg: 'FFDBEAFE', fg: 'FF1E40AF' },
  { key: 'wo', code: 'WO', attendance_status: 'week-off', shift_type: null, label: 'Week-Off', short: 'Week-Off (WO)', bg: 'FF0F172A', fg: 'FFFFFFFF' },
  { key: 'leave', code: 'L', attendance_status: 'leave', shift_type: null, label: 'Leave', short: 'Leave (L)', bg: 'FFDC2626', fg: 'FFFFFFFF' },
];

// Distinct soft pastel hub tints for Excel rows (mirrors hub-grouped one-go roster view)
const EXCEL_HUB_PALETTE = [
  { bg: 'FFFEF08A', fg: 'FF0F172A' }, // Soft yellow
  { bg: 'FFA5F3FC', fg: 'FF0F172A' }, // Soft cyan
  { bg: 'FFBBF7D0', fg: 'FF0F172A' }, // Soft green
  { bg: 'FFFED7AA', fg: 'FF0F172A' }, // Soft peach
  { bg: 'FFDDD6FE', fg: 'FF0F172A' }, // Soft lavender
  { bg: 'FFCCFBF1', fg: 'FF0F172A' }, // Soft mint
];
const EXCEL_SENIOR_TONE = { bg: 'FFE2E8F0', fg: 'FF0F172A' };
const EXCEL_JM1_HIGHLIGHT = { bg: 'FFD1FAE5', fg: 'FF0F766E' };

export const ROSTER_CODE_DEFS = Object.fromEntries(ROSTER_CODE_SPECS.map((s) => [s.code, s]));

const CODE_ALIAS_MAP = {
  D: 'D', DAY: 'D', 'DAY SHIFT': 'D', 'P (DAY)': 'D', 'PRESENT (DAY)': 'D',
  N: 'N', NIGHT: 'N', 'NIGHT SHIFT': 'N', 'P (NIGHT)': 'N', 'PRESENT (NIGHT)': 'N',
  WO: 'WO', 'W/O': 'WO', 'WEEK-OFF': 'WO', 'WEEK OFF': 'WO', WEEKOFF: 'WO', OFF: 'WO',
  L: 'L', LEAVE: 'L', 'PLANNED LEAVE': 'L',
};

const SKIP_ROW_PREFIXES = [
  'SL NO', 'POWERPROJECT', 'ONLY FILL', 'EMP CODE', 'HUB:', 'HUB DAY', 'HUB NIGHT',
  'HUB WEEK-OFF', 'HUB LEAVE', 'ALL HUBS', 'GRAND TOTAL', '—', META_ROW_MARKER,
];

const SENIOR_SEPARATE_ROLES = new Set(['JM2', 'JM3']);

/** Extracts normalized uppercase role_code (e.g. 'JM1', 'JM2', 'JM3') from an employee record. */
export function getEmployeeRoleCode(emp) {
  if (!emp) return '';
  const rel = Array.isArray(emp.employee_roles) ? emp.employee_roles[0] : emp.employee_roles;
  const raw = rel?.role_code || emp.role_code || '';
  return String(raw).trim().toUpperCase();
}

/** Returns true for virtual/meta hubs (MULTI, MULTI-BLR, ALL, Unassigned) excluded from hub rosters. */
export function isVirtualHub(hubCode = '', hubName = '') {
  const code = String(hubCode || '').trim().toUpperCase();
  const name = String(hubName || '').trim().toUpperCase();
  if (!code && !name) return true;
  const isMeta = (v) =>
    v === 'ALL' ||
    v === 'ALL HUBS' ||
    v === 'MULTI' ||
    v.startsWith('MULTI-') ||
    v.startsWith('MULTI ') ||
    v === 'UNASSIGNED' ||
    v === 'UNASSIGNED HUB';
  return isMeta(code) || isMeta(name);
}

const DROPDOWN_VALIDATION = {
  type: 'list',
  allowBlank: true,
  formulae: ['"D,N,WO,L"'],
  showErrorMessage: true,
  errorStyle: 'stop',
  errorTitle: 'Invalid Roster Code',
  error: 'Please select D (Day), N (Night), WO (Week-Off), or L (Leave).',
};

const solidFill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const boxBorder = (style, argb = 'FFE2E8F0') => {
  const edge = { style, color: { argb } };
  return { top: edge, bottom: edge, left: edge, right: edge };
};

/** Converts 1-indexed Excel column number (1 -> A, 27 -> AA) to column letter(s). */
export function columnNumberToLetter(colNum) {
  let n = colNum;
  let letters = '';
  while (n > 0) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/** Extracts plain display text from an ExcelJS cell value (string, number, richText, formula). */
export function unwrapExcelCellValue(raw) {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw).trim();
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);
  if (typeof raw === 'object') {
    if (Array.isArray(raw.richText)) return raw.richText.map((p) => p?.text || '').join('').trim();
    if (raw.result !== undefined && raw.result !== null) return unwrapExcelCellValue(raw.result);
    if (typeof raw.text === 'string') return raw.text.trim();
  }
  return String(raw).trim();
}

/** Normalizes a cell string to 'D'|'N'|'WO'|'L', null (blank/'—'), or { valid: false, raw }. */
export function normalizeRosterCode(raw) {
  const text = unwrapExcelCellValue(raw);
  if (!text || text === '—' || text === '-' || text === 'N/A') return null;
  const code = CODE_ALIAS_MAP[text.replace(/\s+/g, ' ').toUpperCase()];
  return code ? { valid: true, code, def: ROSTER_CODE_DEFS[code] } : { valid: false, raw: text };
}

/** Maps a stored roster row ({ attendance_status, shift_type }) back to a short Excel code. */
export function mapRosterRecordToCode(record) {
  if (!record) return '';
  if (record.attendance_status === 'week-off') return 'WO';
  if (record.attendance_status === 'leave') return 'L';
  if (record.attendance_status === 'present') {
    return record.shift_type === 'day' ? 'D' : record.shift_type === 'night' ? 'N' : '';
  }
  return '';
}

/**
 * Splits active, non-exempt employees into:
 *  - hubSections: actual physical hubs only (excludes MULTI, MULTI-BLR, ALL, Unassigned);
 *                 each entry carries `isJm1` for subtle JM1 row highlighting.
 *  - seniorEmployees: separate JM2 / JM3 section (rendered without role-code labels).
 */
export function buildRosterDisplayGroups(employees = [], startDate = '') {
  const buckets = new Map();
  const seniorEmployees = [];

  const sortByName = (a, b) =>
    String(a.full_name || a.name || '').localeCompare(String(b.full_name || b.name || '')) ||
    String(a.emp_code || '').localeCompare(String(b.emp_code || ''));

  (employees || []).forEach((emp) => {
    if (!emp || emp.is_attendance_exempt) return;
    const exitDate = getEmployeeExitDate(emp);
    if (startDate && exitDate && isAfterExitDate(startDate, exitDate)) return;

    const roleCode = getEmployeeRoleCode(emp);
    const hubId = emp.hub_id || emp.hubs?.id || null;
    const hubCode = String(emp.hubs?.hub_code || '').trim();
    const hubName = String(emp.hubs?.name || '').trim();

    if (SENIOR_SEPARATE_ROLES.has(roleCode)) {
      seniorEmployees.push({
        ...emp,
        _hubCode: isVirtualHub(hubCode, hubName) ? '' : (hubCode || hubName),
      });
      return;
    }

    // Actual physical hubs ONLY — exclude MULTI, MULTI-BLR, ALL, and Unassigned
    if (!hubId || isVirtualHub(hubCode, hubName)) return;

    const key = String(hubId);
    if (!buckets.has(key)) {
      const label = hubCode && hubName && hubCode !== hubName
        ? `${hubCode} — ${hubName}`
        : hubCode || hubName;
      buckets.set(key, {
        hubId,
        hubCode: hubCode || hubName,
        hubHeaderLabel: label,
        isUnassigned: false,
        employees: [],
      });
    }
    buckets.get(key).employees.push({
      ...emp,
      _isJm1: roleCode === 'JM1',
    });
  });

  const hubSections = Array.from(buckets.values()).sort((a, b) =>
    a.hubHeaderLabel.localeCompare(b.hubHeaderLabel)
  );
  hubSections.forEach((sec) => sec.employees.sort(sortByName));
  seniorEmployees.sort(sortByName);

  return { hubSections, seniorEmployees };
}

/** Groups active, non-exempt employees into sorted actual-hub sections (excludes MULTI, MULTI-BLR, ALL, Unassigned). */
export function groupEmployeesByHubSections(employees = [], startDate = '') {
  return buildRosterDisplayGroups(employees, startDate).hubSections;
}

export function buildRosterTemplateFilename(startDate, endDate, scopeTag = 'AllHubs') {
  const safeTag = String(scopeTag || 'AllHubs')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || 'AllHubs';
  return `Roster_Template_${safeTag}_${String(startDate || 'start').slice(0, 10)}_to_${String(endDate || 'end').slice(0, 10)}.xlsx`;
}

function addMergedBanner(ws, text, lastColLetter, { bg, fg, size = 10.5, bold = true, italic = false, height = 22 }) {
  const row = ws.addRow([text]);
  ws.mergeCells(`A${row.number}:${lastColLetter}${row.number}`);
  const cell = ws.getCell(`A${row.number}`);
  cell.font = { bold, italic, size, color: { argb: fg } };
  cell.fill = solidFill(bg);
  cell.alignment = { vertical: 'middle', horizontal: 'left' };
  row.height = height;
  return row;
}

function appendEmployeeRosterRow({
  ws, slNo, emp, hubLabel, hubTone, dates, existingRosterMap,
  firstDateCol, firstDateLetter, lastDateLetter, workDaysCol, empCodeCol,
}) {
  const joiningDate = getEmployeeJoiningDate(emp);
  const exitDate = getEmployeeExitDate(emp);
  const outFlags = dates.map((d) => isBeforeJoiningDate(d, joiningDate) || isAfterExitDate(d, exitDate));
  const dateVals = dates.map((d, i) =>
    outFlags[i]
      ? '—'
      : mapRosterRecordToCode(existingRosterMap instanceof Map ? existingRosterMap.get(`${emp.id}_${d}`) : null)
  );

  const empRow = ws.addRow([
    slNo,
    sanitizeSpreadsheetCell(emp.full_name || emp.name || ''),
    sanitizeSpreadsheetCell(hubLabel),
    ...dateVals,
    null,
    sanitizeSpreadsheetCell(emp.emp_code || ''),
  ]);
  empRow.height = 20;
  const rNum = empRow.number;

  // Col 1: SL NO (light JM1 accent bar if JM1)
  const slCell = empRow.getCell(1);
  slCell.alignment = { vertical: 'middle', horizontal: 'center' };
  slCell.font = { size: 9.5, bold: Boolean(emp._isJm1), color: { argb: emp._isJm1 ? EXCEL_JM1_HIGHLIGHT.fg : 'FF334155' } };
  slCell.fill = solidFill(emp._isJm1 ? EXCEL_JM1_HIGHLIGHT.bg : 'FFFFFFFF');
  slCell.border = {
    ...boxBorder('thin', 'FFCBD5E1'),
    ...(emp._isJm1 ? { left: { style: 'medium', color: { argb: 'FF0D9488' } } } : {}),
  };

  // Cols 2–3: Name & Hub (hub pastel tint, or subtle JM1 highlight tint on Name)
  const nameCell = empRow.getCell(2);
  nameCell.fill = solidFill(emp._isJm1 ? EXCEL_JM1_HIGHLIGHT.bg : hubTone.bg);
  nameCell.font = { size: 10, bold: true, color: { argb: emp._isJm1 ? EXCEL_JM1_HIGHLIGHT.fg : hubTone.fg } };
  nameCell.alignment = { vertical: 'middle', horizontal: 'left' };
  nameCell.border = boxBorder('thin', 'FFCBD5E1');

  const hubCell = empRow.getCell(3);
  hubCell.fill = solidFill(hubTone.bg);
  hubCell.font = { size: 9.5, bold: true, color: { argb: hubTone.fg } };
  hubCell.alignment = { vertical: 'middle', horizontal: 'center' };
  hubCell.border = boxBorder('thin', 'FFCBD5E1');

  // Date cells: direct static tint for offline/print fidelity + native Excel dropdown
  dates.forEach((_d, idx) => {
    const cell = empRow.getCell(firstDateCol + idx);
    const val = dateVals[idx];
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = boxBorder('thin', 'FFCBD5E1');
    if (outFlags[idx]) {
      cell.fill = solidFill('FFF1F5F9');
      cell.font = { size: 9.5, color: { argb: 'FF94A3B8' } };
    } else {
      const spec = ROSTER_CODE_DEFS[val];
      if (spec) {
        cell.fill = solidFill(spec.bg);
        cell.font = { size: 10, bold: true, color: { argb: spec.fg } };
      } else {
        cell.fill = solidFill(emp._isJm1 ? 'FFF0FDFA' : 'FFFFFFFF');
        cell.font = { size: 10, bold: true, color: { argb: 'FF0F172A' } };
      }
      cell.dataValidation = DROPDOWN_VALIDATION;
    }
  });

  // Work Days formula
  const workCell = empRow.getCell(workDaysCol);
  workCell.value = {
    formula: `COUNTIF(${firstDateLetter}${rNum}:${lastDateLetter}${rNum},"D")+COUNTIF(${firstDateLetter}${rNum}:${lastDateLetter}${rNum},"N")`,
  };
  workCell.alignment = { vertical: 'middle', horizontal: 'center' };
  workCell.font = { bold: true, size: 10, color: { argb: 'FF0F766E' } };
  workCell.fill = solidFill('FFF0FDFA');
  workCell.border = boxBorder('thin', 'FFCBD5E1');

  // Hidden Emp Code cell for unambiguous round-trip upload matching
  empRow.getCell(empCodeCol).font = { size: 9, color: { argb: 'FF64748B' } };
  return empRow;
}

/**
 * Generates the Hub-Wise Roster `.xlsx` workbook:
 *  - Actual physical hubs only (excludes MULTI, MULTI-BLR, ALL, Unassigned)
 *  - SL NO | Name | Hub | Date columns | Work Days (+ hidden Emp Code for upload round-trip)
 *  - Distinct pastel hub colors, light JM1 row highlight, separate unlabeled JM2/JM3 section
 *  - Static cell fills + native Excel D/N/WO/L dropdowns + conditional formatting
 */
export async function buildRosterTemplateWorkbook({
  employees = [], startDate, endDate, existingRosterMap = null, scopeTag = 'AllHubs',
}) {
  const dates = buildDateRange(startDate, endDate);
  if (dates.length === 0) throw new Error('Please choose a valid start and end date.');
  if (dates.length > MAX_ROSTER_DAYS) {
    throw new Error(`Roster template supports at most ${MAX_ROSTER_DAYS} days per sheet.`);
  }
  const { hubSections: sections, seniorEmployees } = buildRosterDisplayGroups(employees, startDate);
  if (sections.length === 0 && seniorEmployees.length === 0) {
    throw new Error('No eligible employees found to include in the roster template.');
  }

  const ExcelJSModule = await import('exceljs');
  const ExcelJS = ExcelJSModule.default || ExcelJSModule;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PowerProject';
  wb.created = new Date();

  const ws = wb.addWorksheet(ROSTER_SHEET_NAME);
  const firstDateCol = 4;
  const workDaysCol = 3 + dates.length + 1;
  const empCodeCol = workDaysCol + 1;
  const lastVisibleLetter = columnNumberToLetter(workDaysCol);
  const firstDateLetter = columnNumberToLetter(firstDateCol);
  const lastDateLetter = columnNumberToLetter(3 + dates.length);

  // Row 1: Clean centered date range banner (matches screenshot / online Roster View)
  const titleRow = addMergedBanner(
    ws,
    `${formatReadableDate(startDate).toUpperCase()} TO ${formatReadableDate(endDate).toUpperCase()}`,
    lastVisibleLetter,
    { bg: 'FFFEF9C3', fg: 'FF0F172A', size: 11, height: 24 }
  );
  ws.getCell(`A${titleRow.number}`).alignment = { vertical: 'middle', horizontal: 'center' };

  // Row 2 (hidden): ISO date metadata row for deterministic parser detection
  ws.addRow([META_ROW_MARKER, '', '', ...dates, '', 'EMP_CODE']).hidden = true;

  // Row 3: Crisp dark table header (matches screenshot)
  const headerRow = ws.addRow([
    'SL NO', 'Name', 'Hub', ...dates.map(formatMatrixDateHeader), 'Work Days', 'Emp Code',
  ]);
  headerRow.height = 24;
  headerRow.eachCell((cell, col) => {
    cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
    cell.fill = solidFill('FF0F172A');
    cell.alignment = { vertical: 'middle', horizontal: col === 2 ? 'left' : 'center' };
    cell.border = boxBorder('thin', 'FF334155');
  });

  const employeeRowRanges = [];

  // Physical hub blocks separated by a single clean spacer row
  sections.forEach((section, sIdx) => {
    if (sIdx > 0) {
      const spacer = ws.addRow([]);
      spacer.height = 10;
    }
    const hubTone = EXCEL_HUB_PALETTE[sIdx % EXCEL_HUB_PALETTE.length];
    const firstEmpRow = ws.rowCount + 1;

    section.employees.forEach((emp, eIdx) => {
      appendEmployeeRosterRow({
        ws, slNo: eIdx + 1, emp, hubLabel: section.hubCode, hubTone, dates, existingRosterMap,
        firstDateCol, firstDateLetter, lastDateLetter, workDaysCol, empCodeCol,
      });
    });

    employeeRowRanges.push({ start: firstEmpRow, end: firstEmpRow + section.employees.length - 1 });
  });

  // Separate unlabeled section for JM2 / JM3 employees (if any)
  if (seniorEmployees.length > 0) {
    if (sections.length > 0) {
      const divider = ws.addRow([]);
      divider.height = 12;
      for (let c = 1; c <= workDaysCol; c += 1) {
        divider.getCell(c).fill = solidFill('FFE2E8F0');
        divider.getCell(c).border = { top: { style: 'medium', color: { argb: 'FF94A3B8' } } };
      }
    }
    const firstSeniorRow = ws.rowCount + 1;
    seniorEmployees.forEach((emp, idx) => {
      appendEmployeeRosterRow({
        ws, slNo: idx + 1, emp, hubLabel: emp._hubCode || '', hubTone: EXCEL_SENIOR_TONE, dates,
        existingRosterMap, firstDateCol, firstDateLetter, lastDateLetter, workDaysCol, empCodeCol,
      });
    });
    employeeRowRanges.push({ start: firstSeniorRow, end: firstSeniorRow + seniorEmployees.length - 1 });
  }

  // Data-driven conditional formatting across employee rows (re-colors cells live on edit)
  const cfRules = ROSTER_CODE_SPECS.map((s) => ({
    type: 'cellIs',
    operator: 'equal',
    formulae: [`"${s.code}"`],
    style: {
      fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: s.bg } },
      font: { bold: true, color: { argb: s.fg } },
    },
  }));
  employeeRowRanges.forEach(({ start, end }) => {
    ws.addConditionalFormatting({ ref: `${firstDateLetter}${start}:${lastDateLetter}${end}`, rules: cfRules });
  });

  ws.views = [{ state: 'frozen', xSplit: 3, ySplit: 3 }];
  [7, 24, 12, ...dates.map(() => 13), 11, 14].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  // Hide Emp Code column so exported sheet mirrors the clean visual Roster View
  ws.getColumn(empCodeCol).hidden = true;

  // Sheet 2: Legend
  const legendWs = wb.addWorksheet(LEGEND_SHEET_NAME);
  const legHeader = legendWs.addRow(['Code', 'Meaning', 'Behavior in PowerProject']);
  legHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  legHeader.eachCell((cell) => { cell.fill = solidFill('FF0F766E'); });
  [
    ['D', 'Day Shift', 'Shown on employee Current Attendance (next 7 days) & faded on Attendance Board for today/future. Employee still punches in.'],
    ['N', 'Night Shift', 'Shown on employee Current Attendance (next 7 days) & faded on Attendance Board for today/future. Employee still punches in.'],
    ['WO', 'Week-Off', 'Pre-marks Week-Off for today/future dates (normal UI; overridden automatically if employee punches in).'],
    ['L', 'Planned Leave', 'Pre-marks Leave for today/future dates (normal UI; overridden automatically if employee punches in).'],
    ['(Blank)', 'Not Scheduled', 'Ignored on upload — leaves existing attendance untouched.'],
  ].forEach((r) => legendWs.addRow(r));
  [12, 18, 86].forEach((w, i) => { legendWs.getColumn(i + 1).width = w; });

  return {
    workbook: wb,
    sections,
    dates,
    filename: buildRosterTemplateFilename(startDate, endDate, scopeTag),
  };
}

/** Triggers a browser download for the generated all-hubs roster `.xlsx` template. */
export async function downloadRosterTemplate(params) {
  const { workbook, sections, dates, filename } = await buildRosterTemplateWorkbook(params);
  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(
    new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { filename, hubCount: sections.length, dayCount: dates.length };
}

function detectDateColumns(ws) {
  for (let r = 1; r <= Math.min(6, ws.rowCount); r += 1) {
    const row = ws.getRow(r);
    const isMeta = unwrapExcelCellValue(row.getCell(1).value) === META_ROW_MARKER;
    const minCol = isMeta ? 4 : 2;
    const dateCols = [];
    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      if (colNumber < minCol) return;
      const val = unwrapExcelCellValue(cell.value).slice(0, 10);
      if (ISO_DATE_RE.test(val)) dateCols.push({ colNumber, date: val });
    });
    if (dateCols.length > 0) return { dateCols, headerEndRow: isMeta ? r + 1 : r };
  }
  return { dateCols: [], headerEndRow: 0 };
}

const emptyPreview = (reason) => ({
  dateFrom: '', dateTo: '', dates: [], entries: [], warnings: [],
  counts: { total: 0, day: 0, night: 0, weekOff: 0, leave: 0, employeesCovered: 0, hubsCovered: 0, pastSkippedPreMark: 0 },
  errors: [{ rowNumber: 0, reason }],
});

function detectIdentityColumns(ws, headerRowNum) {
  let empCodeCol = 1;
  let nameCol = 2;
  if (headerRowNum > 0 && headerRowNum <= ws.rowCount) {
    const hRow = ws.getRow(headerRowNum);
    let foundCode = 0;
    let foundName = 0;
    hRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const text = unwrapExcelCellValue(cell.value).toUpperCase();
      if (text === 'EMP CODE') foundCode = colNumber;
      else if (text === 'NAME' || text === 'EMPLOYEE NAME') foundName = colNumber;
    });
    if (foundCode) empCodeCol = foundCode;
    else if (unwrapExcelCellValue(hRow.getCell(1).value).toUpperCase() === 'SL NO') empCodeCol = 0;
    if (foundName) nameCol = foundName;
  }
  return { empCodeCol, nameCol };
}

/** Parses & validates an uploaded `.xlsx` file into a dry-run preview before DB publish. */
export async function parseRosterWorkbook({ arrayBuffer, employees = [], todayStr = getTodayISTString() }) {
  const ExcelJSModule = await import('exceljs');
  const ExcelJS = ExcelJSModule.default || ExcelJSModule;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(arrayBuffer);

  const ws = wb.getWorksheet(ROSTER_SHEET_NAME) || wb.worksheets[0];
  if (!ws) return emptyPreview('Workbook contains no readable worksheet.');

  const { dateCols, headerEndRow } = detectDateColumns(ws);
  if (dateCols.length === 0) {
    return emptyPreview('Could not detect date columns. Please upload a file generated by Download Roster Template.');
  }
  const { empCodeCol, nameCol } = detectIdentityColumns(ws, headerEndRow);

  const dates = [...new Set(dateCols.map((c) => c.date))].sort();
  const [dateFrom, dateTo] = [dates[0], dates[dates.length - 1]];
  const spanDays = buildDateRange(dateFrom, dateTo).length;
  const errors = [];
  const warnings = [];

  if (spanDays > MAX_ROSTER_DAYS) {
    errors.push({
      rowNumber: 0,
      reason: `Date span is ${spanDays} days (${dateFrom} to ${dateTo}), which exceeds the maximum ${MAX_ROSTER_DAYS}-day upload window.`,
    });
  }

  const byCode = new Map();
  const byNameCount = new Map();
  const byName = new Map();
  (employees || []).forEach((emp) => {
    if (!emp?.id) return;
    const code = String(emp.emp_code || '').trim().toUpperCase();
    if (code) byCode.set(code, emp);
    const name = String(emp.full_name || emp.name || '').trim().toUpperCase();
    if (name) {
      byNameCount.set(name, (byNameCount.get(name) || 0) + 1);
      byName.set(name, emp);
    }
  });

  const entriesMap = new Map();
  const employeesSet = new Set();
  const hubsSet = new Set();
  let pastSkippedPreMark = 0;

  for (let r = headerEndRow + 1; r <= ws.rowCount; r += 1) {
    const row = ws.getRow(r);
    const firstDateRaw = row.getCell(dateCols[0].colNumber).value;
    if (firstDateRaw && typeof firstDateRaw === 'object' && typeof firstDateRaw.formula === 'string') continue;

    const col1Text = unwrapExcelCellValue(row.getCell(1).value);
    const empCodeText = empCodeCol ? unwrapExcelCellValue(row.getCell(empCodeCol).value) : '';
    const empNameText = unwrapExcelCellValue(row.getCell(nameCol).value);
    const upperCol1 = col1Text.toUpperCase();
    if ((!empCodeText && !empNameText) || SKIP_ROW_PREFIXES.some((p) => upperCol1.startsWith(p))) continue;

    let matchedEmp = empCodeText ? byCode.get(empCodeText.toUpperCase()) : null;
    if (!matchedEmp && empNameText && byNameCount.get(empNameText.toUpperCase()) === 1) {
      matchedEmp = byName.get(empNameText.toUpperCase());
    }
    if (!matchedEmp) {
      warnings.push({
        rowNumber: r, empCode: empCodeText, employeeName: empNameText,
        reason: `Row ${r}: Employee "${empCodeText || empNameText}" not found in active roster — row skipped.`,
      });
      continue;
    }

    const joiningDate = getEmployeeJoiningDate(matchedEmp);
    const exitDate = getEmployeeExitDate(matchedEmp);

    dateCols.forEach(({ colNumber, date }) => {
      const parsed = normalizeRosterCode(row.getCell(colNumber).value);
      if (!parsed) return;
      if (!parsed.valid) {
        errors.push({
          rowNumber: r, empCode: matchedEmp.emp_code || empCodeText, employeeName: matchedEmp.full_name || empNameText,
          date, rawValue: parsed.raw,
          reason: `Row ${r} (${matchedEmp.full_name || empCodeText}, ${date}): Invalid value "${parsed.raw}". Allowed: D, N, WO, L.`,
        });
        return;
      }
      if (isBeforeJoiningDate(date, joiningDate) || isAfterExitDate(date, exitDate)) {
        warnings.push({
          rowNumber: r, empCode: matchedEmp.emp_code || empCodeText, employeeName: matchedEmp.full_name || empNameText, date,
          reason: `Row ${r} (${matchedEmp.full_name}, ${date}): Outside joining/exit dates — skipped.`,
        });
        return;
      }
      if (date < todayStr && (parsed.code === 'WO' || parsed.code === 'L')) pastSkippedPreMark += 1;

      const hubId = matchedEmp.hub_id || matchedEmp.hubs?.id || null;
      entriesMap.set(`${matchedEmp.id}_${date}`, {
        employee_id: matchedEmp.id,
        shift_date: date,
        attendance_status: parsed.def.attendance_status,
        shift_type: parsed.def.shift_type,
        hub_id: hubId,
        code: parsed.code,
      });
      employeesSet.add(matchedEmp.id);
      if (hubId) hubsSet.add(String(hubId));
    });
  }

  const entries = Array.from(entriesMap.values());
  if (entries.length === 0 && errors.length === 0) {
    errors.push({ rowNumber: 0, reason: 'No D, N, WO, or L cells were filled in this spreadsheet.' });
  }

  return {
    dateFrom, dateTo, dates, entries, errors, warnings,
    counts: {
      total: entries.length,
      day: entries.filter((e) => e.code === 'D').length,
      night: entries.filter((e) => e.code === 'N').length,
      weekOff: entries.filter((e) => e.code === 'WO').length,
      leave: entries.filter((e) => e.code === 'L').length,
      employeesCovered: employeesSet.size,
      hubsCovered: hubsSet.size,
      pastSkippedPreMark,
    },
  };
}
