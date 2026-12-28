// Pure ExcelJS template generator & dry-run parser for the Hub-Wise Roster Manager (.xlsx).
// Generates 2 thin columns per date (Hub | Shift) under merged date headers, 10-hour shift
// dropdowns (D 8-18..12-22, N 19-5M..23-9M, WO, L), cross-hub highlighting, JM2/JM3 home hubs,
// live COUNTIFS Effective Hub Coverage footer, and backward-compatible parsing.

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
const PAIRED_LAYOUT_MARKER = '__V2_PAIRED__';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIMED_SHIFT_RE = /^(D|DAY|N|NIGHT)\s+(\d{1,2})(?::?00)?\s*(?:-|TO)\s*(\d{1,2})(?::?00)?\s*(M)?$/i;

// Single source of truth for base codes, DB mapping, and Excel tint colors
const ROSTER_CODE_SPECS = [
  { key: 'day', code: 'D', attendance_status: 'present', shift_type: 'day', label: 'Day Shift', short: 'Day (D)', bg: 'FFFEF3C7', fg: 'FF92400E' },
  { key: 'night', code: 'N', attendance_status: 'present', shift_type: 'night', label: 'Night Shift', short: 'Night (N)', bg: 'FFDBEAFE', fg: 'FF1E40AF' },
  { key: 'wo', code: 'WO', attendance_status: 'week-off', shift_type: null, label: 'Week-Off', short: 'Week-Off (WO)', bg: 'FF0F172A', fg: 'FFFFFFFF' },
  { key: 'leave', code: 'L', attendance_status: 'leave', shift_type: null, label: 'Leave', short: 'Leave (L)', bg: 'FFDC2626', fg: 'FFFFFFFF' },
];

// Canonical 10-hour shift slots (all D * -> shift_type 'day'; all N * -> shift_type 'night')
export const DAY_SHIFT_SLOTS = [
  { code: 'D 8-18', base: 'D', startHour: 8, endHour: 18, start: '08:00', end: '18:00', timing: '8-18' },
  { code: 'D 9-19', base: 'D', startHour: 9, endHour: 19, start: '09:00', end: '19:00', timing: '9-19' },
  { code: 'D 10-20', base: 'D', startHour: 10, endHour: 20, start: '10:00', end: '20:00', timing: '10-20' },
  { code: 'D 11-21', base: 'D', startHour: 11, endHour: 21, start: '11:00', end: '21:00', timing: '11-21' },
  { code: 'D 12-22', base: 'D', startHour: 12, endHour: 22, start: '12:00', end: '22:00', timing: '12-22' },
];

export const NIGHT_SHIFT_SLOTS = [
  { code: 'N 19-5M', base: 'N', startHour: 19, endHour: 5, start: '19:00', end: '05:00', timing: '19-5M' },
  { code: 'N 20-6M', base: 'N', startHour: 20, endHour: 6, start: '20:00', end: '06:00', timing: '20-6M' },
  { code: 'N 21-7M', base: 'N', startHour: 21, endHour: 7, start: '21:00', end: '07:00', timing: '21-7M' },
  { code: 'N 22-8M', base: 'N', startHour: 22, endHour: 8, start: '22:00', end: '08:00', timing: '22-8M' },
  { code: 'N 23-9M', base: 'N', startHour: 23, endHour: 9, start: '23:00', end: '09:00', timing: '23-9M' },
];

export const ALL_SHIFT_SLOTS = [...DAY_SHIFT_SLOTS, ...NIGHT_SHIFT_SLOTS];
export const SHIFT_DROPDOWN_CODES = [...ALL_SHIFT_SLOTS.map((s) => s.code), 'WO', 'L'];

const SHIFT_SLOT_BY_CODE = new Map(ALL_SHIFT_SLOTS.map((s) => [s.code.toUpperCase(), s]));
const SHIFT_SLOT_BY_HOURS = new Map(ALL_SHIFT_SLOTS.map((s) => [`${s.base}_${s.startHour}_${s.endHour}`, s]));

// Distinct soft pastel hub tints for Excel rows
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
const EXCEL_CROSS_HUB_TONE = { bg: 'FFEDE9FE', fg: 'FF5B21B6' };

export const ROSTER_CODE_DEFS = Object.fromEntries(ROSTER_CODE_SPECS.map((s) => [s.code, s]));

const CODE_ALIAS_MAP = {
  D: 'D', DAY: 'D', 'DAY SHIFT': 'D', 'P (DAY)': 'D', 'PRESENT (DAY)': 'D',
  N: 'N', NIGHT: 'N', 'NIGHT SHIFT': 'N', 'P (NIGHT)': 'N', 'PRESENT (NIGHT)': 'N',
  WO: 'WO', 'W/O': 'WO', 'WEEK-OFF': 'WO', 'WEEK OFF': 'WO', WEEKOFF: 'WO', OFF: 'WO',
  L: 'L', LEAVE: 'L', 'PLANNED LEAVE': 'L',
};

const SKIP_ROW_PREFIXES = [
  'SL NO', 'POWERPROJECT', 'ONLY FILL', 'EMP CODE', 'HUB:', 'HUB DAY', 'HUB NIGHT',
  'HUB WEEK-OFF', 'HUB LEAVE', 'ALL HUBS', 'GRAND TOTAL', 'EFFECTIVE HUB', '—', META_ROW_MARKER,
];

const SENIOR_SEPARATE_ROLES = new Set(['JM2', 'JM3']);

/** Extracts compact timing string (e.g. '8-18', '21-7M') from shift_meta JSONB. */
export function extractShiftTimingLabel(shiftMeta) {
  if (!shiftMeta || typeof shiftMeta !== 'object') return '';
  const slot = typeof shiftMeta.slot === 'string' ? shiftMeta.slot.trim() : '';
  if (!slot) return '';
  const parts = slot.split(/\s+/);
  return parts.length >= 2 ? parts.slice(1).join(' ') : '';
}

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

/** Collects sorted active physical hubs from hubMap and employee records for dropdowns & validation. */
export function collectPhysicalHubs(hubMap = null, employees = []) {
  const byId = new Map();
  const byCodeOrName = new Map();

  const register = (hub) => {
    if (!hub?.id) return;
    if (hub.status && String(hub.status).trim().toLowerCase() !== 'active') return;
    const hubCode = String(hub.hub_code || '').trim();
    const hubName = String(hub.name || '').trim();
    if (isVirtualHub(hubCode, hubName)) return;
    const code = hubCode || hubName;
    const idStr = String(hub.id);
    if (!byId.has(idStr)) {
      const entry = { id: hub.id, hubCode: code, name: hubName || code };
      byId.set(idStr, entry);
      byCodeOrName.set(code.toUpperCase(), entry);
      if (hubName) byCodeOrName.set(hubName.toUpperCase(), entry);
    }
  };

  if (hubMap instanceof Map) {
    hubMap.forEach((h) => register(h));
  } else if (Array.isArray(hubMap)) {
    hubMap.forEach((h) => register(h));
  }

  (employees || []).forEach((emp) => {
    if (emp?.hubs) register(emp.hubs);
  });

  const hubList = Array.from(byId.values()).sort((a, b) => a.hubCode.localeCompare(b.hubCode));
  return { hubList, byId, byCodeOrName };
}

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

/**
 * Normalizes a Shift cell string to:
 *  - canonical 10-hr timed slot ('D 8-18'..'D 12-22', 'N 19-5M'..'N 23-9M') with shift_meta JSONB
 *  - WO / L or backward-compatible bare D / N (shift_meta: {})
 *  - null (blank / '—')
 *  - { valid: false, raw } on unrecognized values
 */
export function normalizeRosterCode(raw) {
  const text = unwrapExcelCellValue(raw);
  if (!text || text === '—' || text === '-' || text === 'N/A') return null;

  const normalized = text.replace(/\s+/g, ' ').toUpperCase();

  // Exact match on canonical 10-hr slot
  const exactSlot = SHIFT_SLOT_BY_CODE.get(normalized);
  if (exactSlot) {
    return {
      valid: true,
      code: exactSlot.code,
      baseCode: exactSlot.base,
      def: ROSTER_CODE_DEFS[exactSlot.base],
      shift_meta: { slot: exactSlot.code, start: exactSlot.start, end: exactSlot.end },
    };
  }

  // Friendly timed variants: "D 0800-1800", "D 8 to 18", "D 08:00-18:00", "N 19 to 5M", "N 1900-0500"
  const timedMatch = normalized.match(TIMED_SHIFT_RE);
  if (timedMatch) {
    const base = timedMatch[1].startsWith('N') ? 'N' : 'D';
    const startH = Number(timedMatch[2]);
    const endH = Number(timedMatch[3]);
    const slot = SHIFT_SLOT_BY_HOURS.get(`${base}_${startH}_${endH}`);
    if (slot) {
      return {
        valid: true,
        code: slot.code,
        baseCode: slot.base,
        def: ROSTER_CODE_DEFS[slot.base],
        shift_meta: { slot: slot.code, start: slot.start, end: slot.end },
      };
    }
    return { valid: false, raw: text };
  }

  // Legacy bare D / N and WO / L aliases
  const baseCode = CODE_ALIAS_MAP[normalized];
  if (baseCode) {
    return {
      valid: true,
      code: baseCode,
      baseCode,
      def: ROSTER_CODE_DEFS[baseCode],
      shift_meta: {},
    };
  }

  return { valid: false, raw: text };
}

/** Maps a stored roster row ({ attendance_status, shift_type, shift_meta }) back to an Excel Shift code. */
export function mapRosterRecordToCode(record) {
  if (!record) return '';
  if (record.attendance_status === 'week-off') return 'WO';
  if (record.attendance_status === 'leave') return 'L';
  if (record.attendance_status === 'present') {
    const slotRaw = record.shift_meta?.slot;
    if (typeof slotRaw === 'string' && SHIFT_SLOT_BY_CODE.has(slotRaw.trim().toUpperCase())) {
      return SHIFT_SLOT_BY_CODE.get(slotRaw.trim().toUpperCase()).code;
    }
    return record.shift_type === 'day' ? 'D' : record.shift_type === 'night' ? 'N' : '';
  }
  return '';
}

/** Resolves the Excel Hub cell value for an employee on a given date (pre-populated with home hub). */
function resolveExcelHubCellValue(record, homeHubCode, hubLookup) {
  if (record?.attendance_status === 'present' && record.hub_id) {
    const target = hubLookup.byId.get(String(record.hub_id));
    if (target?.hubCode) return target.hubCode;
  }
  return homeHubCode || '';
}

/**
 * Splits active, non-exempt employees into:
 *  - hubSections: actual physical hubs only (excludes MULTI, MULTI-BLR, ALL, Unassigned);
 *                 each entry carries `_isJm1` for subtle JM1 row highlighting.
 *  - seniorEmployees: separate JM2 / JM3 section (uses their physical home hub when present).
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

function resolveShiftStyle(code) {
  if (!code) return null;
  if (code === 'WO') return ROSTER_CODE_DEFS.WO;
  if (code === 'L') return ROSTER_CODE_DEFS.L;
  if (code === 'D' || code.startsWith('D ')) return ROSTER_CODE_DEFS.D;
  if (code === 'N' || code.startsWith('N ')) return ROSTER_CODE_DEFS.N;
  return null;
}

function appendEmployeeRosterRow({
  ws, slNo, emp, hubLabel, hubTone, dates, existingRosterMap, hubLookup,
  firstDateCol, firstDateLetter, lastDateLetter, workDaysCol, empCodeCol,
  shiftValidation, hubValidation,
}) {
  const joiningDate = getEmployeeJoiningDate(emp);
  const exitDate = getEmployeeExitDate(emp);
  const outFlags = dates.map((d) => isBeforeJoiningDate(d, joiningDate) || isAfterExitDate(d, exitDate));

  const pairedValues = [];
  const shiftValues = [];
  const hubValues = [];

  dates.forEach((d, i) => {
    if (outFlags[i]) {
      pairedValues.push('—', '—');
      hubValues.push('—');
      shiftValues.push('—');
      return;
    }
    const existing = existingRosterMap instanceof Map ? existingRosterMap.get(`${emp.id}_${d}`) : null;
    const hVal = resolveExcelHubCellValue(existing, hubLabel, hubLookup);
    const sVal = mapRosterRecordToCode(existing);
    pairedValues.push(sanitizeSpreadsheetCell(hVal), sanitizeSpreadsheetCell(sVal));
    hubValues.push(hVal);
    shiftValues.push(sVal);
  });

  const empRow = ws.addRow([
    slNo,
    sanitizeSpreadsheetCell(emp.full_name || emp.name || ''),
    sanitizeSpreadsheetCell(hubLabel),
    ...pairedValues,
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

  // Col 2: Name
  const nameCell = empRow.getCell(2);
  nameCell.fill = solidFill(emp._isJm1 ? EXCEL_JM1_HIGHLIGHT.bg : hubTone.bg);
  nameCell.font = { size: 10, bold: true, color: { argb: emp._isJm1 ? EXCEL_JM1_HIGHLIGHT.fg : hubTone.fg } };
  nameCell.alignment = { vertical: 'middle', horizontal: 'left' };
  nameCell.border = boxBorder('thin', 'FFCBD5E1');

  // Col 3: Home Hub
  const homeCell = empRow.getCell(3);
  homeCell.fill = solidFill(hubTone.bg);
  homeCell.font = { size: 9.5, bold: true, color: { argb: hubTone.fg } };
  homeCell.alignment = { vertical: 'middle', horizontal: 'center' };
  homeCell.border = boxBorder('thin', 'FFCBD5E1');

  // Paired date columns: [Hub | Shift]
  dates.forEach((_d, idx) => {
    const hubColIdx = firstDateCol + idx * 2;
    const shiftColIdx = hubColIdx + 1;
    const hubCell = empRow.getCell(hubColIdx);
    const shiftCell = empRow.getCell(shiftColIdx);

    hubCell.alignment = { vertical: 'middle', horizontal: 'center' };
    shiftCell.alignment = { vertical: 'middle', horizontal: 'center' };

    // Thicker left border on each Hub cell visually pairs Hub + Shift under the merged date
    hubCell.border = {
      ...boxBorder('thin', 'FFCBD5E1'),
      left: { style: 'medium', color: { argb: 'FF64748B' } },
    };
    shiftCell.border = boxBorder('thin', 'FFCBD5E1');

    if (outFlags[idx]) {
      hubCell.fill = solidFill('FFF1F5F9');
      hubCell.font = { size: 9, color: { argb: 'FF94A3B8' } };
      shiftCell.fill = solidFill('FFF1F5F9');
      shiftCell.font = { size: 9, color: { argb: 'FF94A3B8' } };
      return;
    }

    const sVal = shiftValues[idx];
    const hVal = hubValues[idx];
    const isOffOrLeave = sVal === 'WO' || sVal === 'L';
    const isCrossHub = Boolean(
      !isOffOrLeave && hVal && hubLabel && hVal.toUpperCase() !== hubLabel.toUpperCase()
    );

    if (isCrossHub) {
      hubCell.fill = solidFill(EXCEL_CROSS_HUB_TONE.bg);
      hubCell.font = { size: 9, bold: true, color: { argb: EXCEL_CROSS_HUB_TONE.fg } };
    } else if (isOffOrLeave) {
      hubCell.fill = solidFill('FFF8FAFC');
      hubCell.font = { size: 9, color: { argb: 'FFCBD5E1' } };
    } else {
      hubCell.fill = solidFill('FFFFFFFF');
      hubCell.font = { size: 9, color: { argb: 'FF94A3B8' } };
    }

    const spec = resolveShiftStyle(sVal);
    if (spec) {
      shiftCell.fill = solidFill(spec.bg);
      shiftCell.font = { size: 9.5, bold: true, color: { argb: spec.fg } };
    } else {
      shiftCell.fill = solidFill(emp._isJm1 ? 'FFF0FDFA' : 'FFFFFFFF');
      shiftCell.font = { size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
    }

    if (hubValidation) hubCell.dataValidation = hubValidation;
    shiftCell.dataValidation = shiftValidation;
  });

  // Work Days formula (counts all D * / N * and legacy bare D / N across the row's date window)
  const workCell = empRow.getCell(workDaysCol);
  workCell.value = {
    formula:
      `COUNTIF(${firstDateLetter}${rNum}:${lastDateLetter}${rNum},"D *")` +
      `+COUNTIF(${firstDateLetter}${rNum}:${lastDateLetter}${rNum},"N *")` +
      `+COUNTIF(${firstDateLetter}${rNum}:${lastDateLetter}${rNum},"D")` +
      `+COUNTIF(${firstDateLetter}${rNum}:${lastDateLetter}${rNum},"N")`,
  };
  workCell.alignment = { vertical: 'middle', horizontal: 'center' };
  workCell.font = { bold: true, size: 10, color: { argb: 'FF0F766E' } };
  workCell.fill = solidFill('FFF0FDFA');
  workCell.border = {
    ...boxBorder('thin', 'FFCBD5E1'),
    left: { style: 'medium', color: { argb: 'FF64748B' } },
  };

  // Hidden Emp Code cell for unambiguous round-trip upload matching
  empRow.getCell(empCodeCol).font = { size: 9, color: { argb: 'FF64748B' } };
  return empRow;
}

/**
 * Generates the Hub-Wise Roster `.xlsx` workbook:
 *  - 2 thin columns per date (`Hub` | `Shift`) under merged date headers
 *  - Home Hub pre-populated for all employees including JM2/JM3
 *  - Native Excel/Google Sheets dropdowns referencing `Legend` sheet ranges:
 *      Hubs = active physical hubs; Shifts = D 8-18..12-22, N 19-5M..23-9M, WO, L
 *  - Conditional formatting for Day/Night/WO/L + bold purple cross-hub overrides
 *  - Live COUNTIFS Effective Hub Coverage footer (Day & Night per hub + Grand Total)
 */
export async function buildRosterTemplateWorkbook({
  employees = [], startDate, endDate, existingRosterMap = null, hubMap = null, scopeTag = 'AllHubs',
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

  const hubLookup = collectPhysicalHubs(hubMap, employees);
  const physicalHubCodes = hubLookup.hubList.map((h) => h.hubCode);

  const ExcelJSModule = await import('exceljs');
  const ExcelJS = ExcelJSModule.default || ExcelJSModule;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PowerProject';
  wb.created = new Date();

  const ws = wb.addWorksheet(ROSTER_SHEET_NAME);
  const firstDateCol = 4;
  const totalDateSubCols = dates.length * 2;
  const workDaysCol = 3 + totalDateSubCols + 1;
  const empCodeCol = workDaysCol + 1;
  const lastVisibleLetter = columnNumberToLetter(workDaysCol);
  const firstDateLetter = columnNumberToLetter(firstDateCol);
  const lastDateLetter = columnNumberToLetter(3 + totalDateSubCols);
  const workDaysLetter = columnNumberToLetter(workDaysCol);
  const empCodeLetter = columnNumberToLetter(empCodeCol);

  // Sheet-range Data Validation (works cleanly in both Excel & Google Sheets without 255-char cap)
  const shiftValidation = {
    type: 'list',
    allowBlank: true,
    formulae: [`'${LEGEND_SHEET_NAME}'!$E$2:$E$${1 + SHIFT_DROPDOWN_CODES.length}`],
    showErrorMessage: true,
    errorStyle: 'stop',
    errorTitle: 'Invalid Shift Code',
    error: 'Please select a valid shift slot (D 8-18..D 12-22, N 19-5M..N 23-9M, WO, or L).',
  };
  const hubValidation = physicalHubCodes.length > 0
    ? {
        type: 'list',
        allowBlank: true,
        formulae: [`'${LEGEND_SHEET_NAME}'!$F$2:$F$${1 + physicalHubCodes.length}`],
        showErrorMessage: true,
        errorStyle: 'stop',
        errorTitle: 'Invalid Hub Code',
        error: `Please select a valid physical hub (${physicalHubCodes.join(', ')}).`,
      }
    : null;

  // Row 1: Clean centered date range banner
  const titleRow = addMergedBanner(
    ws,
    `${formatReadableDate(startDate).toUpperCase()} TO ${formatReadableDate(endDate).toUpperCase()}`,
    lastVisibleLetter,
    { bg: 'FFFEF9C3', fg: 'FF0F172A', size: 11, height: 24 }
  );
  ws.getCell(`A${titleRow.number}`).alignment = { vertical: 'middle', horizontal: 'center' };

  // Row 2 (hidden): ISO paired date metadata row for deterministic parser detection
  ws.addRow([
    META_ROW_MARKER,
    PAIRED_LAYOUT_MARKER,
    '',
    ...dates.flatMap((d) => [`${d}|HUB`, `${d}|SHIFT`]),
    '',
    'EMP_CODE',
  ]).hidden = true;

  // Row 3: Dark main header (merged date labels across Hub + Shift)
  const headerRow = ws.addRow([
    'SL NO',
    'Name',
    'Home',
    ...dates.flatMap((d) => [formatMatrixDateHeader(d), '']),
    'Work Days',
    'Emp Code',
  ]);
  headerRow.height = 22;

  // Row 4: Sub-header (Hub | Shift under each date)
  const subHeaderRow = ws.addRow([
    '',
    '',
    '',
    ...dates.flatMap(() => ['Hub', 'Shift']),
    '',
    '',
  ]);
  subHeaderRow.height = 18;

  // Merge identity & Work Days vertically across Rows 3–4; merge each Date horizontally across Row 3
  ['A', 'B', 'C', workDaysLetter, empCodeLetter].forEach((colLetter) => {
    ws.mergeCells(`${colLetter}3:${colLetter}4`);
  });
  dates.forEach((_d, idx) => {
    const hLetter = columnNumberToLetter(firstDateCol + idx * 2);
    const sLetter = columnNumberToLetter(firstDateCol + idx * 2 + 1);
    ws.mergeCells(`${hLetter}3:${sLetter}3`);
  });

  headerRow.eachCell({ includeEmpty: true }, (cell, col) => {
    if (col > empCodeCol) return;
    cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
    cell.fill = solidFill('FF0F172A');
    cell.alignment = { vertical: 'middle', horizontal: col === 2 ? 'left' : 'center', wrapText: true };
    const isDayBoundary = (col >= firstDateCol && col <= 3 + totalDateSubCols && (col - firstDateCol) % 2 === 0) || col === workDaysCol;
    cell.border = {
      ...boxBorder('thin', 'FF334155'),
      ...(isDayBoundary ? { left: { style: 'medium', color: { argb: 'FF64748B' } } } : {}),
    };
  });

  subHeaderRow.eachCell({ includeEmpty: true }, (cell, col) => {
    if (col < firstDateCol || col > 3 + totalDateSubCols) return;
    cell.font = { bold: true, size: 8.5, color: { argb: 'FFCBD5E1' } };
    cell.fill = solidFill('FF1E293B');
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    const isHubSubCol = (col - firstDateCol) % 2 === 0;
    cell.border = {
      ...boxBorder('thin', 'FF334155'),
      ...(isHubSubCol ? { left: { style: 'medium', color: { argb: 'FF64748B' } } } : {}),
    };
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
        hubLookup, firstDateCol, firstDateLetter, lastDateLetter, workDaysCol, empCodeCol,
        shiftValidation, hubValidation,
      });
    });

    employeeRowRanges.push({ start: firstEmpRow, end: firstEmpRow + section.employees.length - 1 });
  });

  // Separate unlabeled section for JM2 / JM3 employees (home hub pre-populated just like hub staff)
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
        existingRosterMap, hubLookup, firstDateCol, firstDateLetter, lastDateLetter, workDaysCol, empCodeCol,
        shiftValidation, hubValidation,
      });
    });
    employeeRowRanges.push({ start: firstSeniorRow, end: firstSeniorRow + seniorEmployees.length - 1 });
  }

  // Live Conditional Formatting per date's Hub & Shift sub-columns across the single
  // contiguous employee span (strictly unique OOXML priorities; spacer rows are blank and unaffected).
  if (employeeRowRanges.length > 0) {
    const cfStart = employeeRowRanges[0].start;
    const cfEnd = employeeRowRanges[employeeRowRanges.length - 1].end;
    let nextPriority = 1;

    dates.forEach((_d, idx) => {
      const hubLetter = columnNumberToLetter(firstDateCol + idx * 2);
      const shiftLetter = columnNumberToLetter(firstDateCol + idx * 2 + 1);

      ws.addConditionalFormatting({
        ref: `${shiftLetter}${cfStart}:${shiftLetter}${cfEnd}`,
        rules: [
          {
            type: 'expression',
            priority: nextPriority++,
            formulae: [`OR(${shiftLetter}${cfStart}="D",LEFT(${shiftLetter}${cfStart},2)="D ")`],
            style: {
              fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: ROSTER_CODE_DEFS.D.bg } },
              font: { bold: true, color: { argb: ROSTER_CODE_DEFS.D.fg } },
            },
          },
          {
            type: 'expression',
            priority: nextPriority++,
            formulae: [`OR(${shiftLetter}${cfStart}="N",LEFT(${shiftLetter}${cfStart},2)="N ")`],
            style: {
              fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: ROSTER_CODE_DEFS.N.bg } },
              font: { bold: true, color: { argb: ROSTER_CODE_DEFS.N.fg } },
            },
          },
          {
            type: 'cellIs',
            priority: nextPriority++,
            operator: 'equal',
            formulae: ['"WO"'],
            style: {
              fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: ROSTER_CODE_DEFS.WO.bg } },
              font: { bold: true, color: { argb: ROSTER_CODE_DEFS.WO.fg } },
            },
          },
          {
            type: 'cellIs',
            priority: nextPriority++,
            operator: 'equal',
            formulae: ['"L"'],
            style: {
              fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: ROSTER_CODE_DEFS.L.bg } },
              font: { bold: true, color: { argb: ROSTER_CODE_DEFS.L.fg } },
            },
          },
        ],
      });

      ws.addConditionalFormatting({
        ref: `${hubLetter}${cfStart}:${hubLetter}${cfEnd}`,
        rules: [
          {
            type: 'expression',
            priority: nextPriority++,
            stopIfTrue: true,
            formulae: [`OR(${shiftLetter}${cfStart}="WO",${shiftLetter}${cfStart}="L")`],
            style: {
              fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFF8FAFC' } },
              font: { bold: false, color: { argb: 'FFCBD5E1' } },
            },
          },
          {
            type: 'expression',
            priority: nextPriority++,
            formulae: [
              `AND(${shiftLetter}${cfStart}<>"WO",${shiftLetter}${cfStart}<>"L",${hubLetter}${cfStart}<>"",${hubLetter}${cfStart}<>"—",$C${cfStart}<>"",${hubLetter}${cfStart}<>$C${cfStart})`,
            ],
            style: {
              fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: EXCEL_CROSS_HUB_TONE.bg } },
              font: { bold: true, color: { argb: EXCEL_CROSS_HUB_TONE.fg } },
            },
          },
        ],
      });
    });
  }

  // Effective Hub Coverage Footer (auto-calculated Day / Night per physical hub via COUNTIFS)
  if (employeeRowRanges.length > 0 && physicalHubCodes.length > 0) {
    const firstAllEmpRow = employeeRowRanges[0].start;
    const lastAllEmpRow = employeeRowRanges[employeeRowRanges.length - 1].end;

    const footerSpacer = ws.addRow([]);
    footerSpacer.height = 12;

    const covHeader = ws.addRow([
      'EFFECTIVE HUB COVERAGE (AUTO)',
      '',
      '',
      ...dates.flatMap(() => ['Day', 'Night']),
      'Total',
    ]);
    covHeader.height = 20;
    ws.mergeCells(`A${covHeader.number}:C${covHeader.number}`);
    covHeader.eachCell({ includeEmpty: true }, (cell, col) => {
      if (col > workDaysCol) return;
      cell.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
      cell.fill = solidFill('FF0F172A');
      cell.alignment = { vertical: 'middle', horizontal: col <= 3 ? 'left' : 'center' };
      const isBoundary = (col >= firstDateCol && col <= 3 + totalDateSubCols && (col - firstDateCol) % 2 === 0) || col === workDaysCol;
      cell.border = {
        ...boxBorder('thin', 'FF334155'),
        ...(isBoundary ? { left: { style: 'medium', color: { argb: 'FF64748B' } } } : {}),
      };
    });

    const firstCovRow = ws.rowCount + 1;

    physicalHubCodes.forEach((hubCode) => {
      const covRow = ws.addRow([
        `${hubCode} Effective`,
        '',
        '',
        ...dates.flatMap(() => [null, null]),
        null,
      ]);
      covRow.height = 19;
      const rNum = covRow.number;
      ws.mergeCells(`A${rNum}:C${rNum}`);

      const labelCell = covRow.getCell(1);
      labelCell.font = { bold: true, size: 9.5, color: { argb: 'FF0F172A' } };
      labelCell.fill = solidFill('FFF1F5F9');
      labelCell.alignment = { vertical: 'middle', horizontal: 'right' };
      for (let c = 1; c <= 3; c += 1) covRow.getCell(c).border = boxBorder('thin', 'FFCBD5E1');

      dates.forEach((_d, idx) => {
        const hCol = firstDateCol + idx * 2;
        const sCol = hCol + 1;
        const hLet = columnNumberToLetter(hCol);
        const sLet = columnNumberToLetter(sCol);
        const hRange = `$${hLet}$${firstAllEmpRow}:$${hLet}$${lastAllEmpRow}`;
        const sRange = `$${sLet}$${firstAllEmpRow}:$${sLet}$${lastAllEmpRow}`;

        const dayCell = covRow.getCell(hCol);
        dayCell.value = {
          formula: `COUNTIFS(${hRange},"${hubCode}",${sRange},"D *")+COUNTIFS(${hRange},"${hubCode}",${sRange},"D")`,
        };
        dayCell.alignment = { vertical: 'middle', horizontal: 'center' };
        dayCell.font = { bold: true, size: 9.5, color: { argb: ROSTER_CODE_DEFS.D.fg } };
        dayCell.fill = solidFill('FFFFFBEB');
        dayCell.border = {
          ...boxBorder('thin', 'FFCBD5E1'),
          left: { style: 'medium', color: { argb: 'FF64748B' } },
        };

        const nightCell = covRow.getCell(sCol);
        nightCell.value = {
          formula: `COUNTIFS(${hRange},"${hubCode}",${sRange},"N *")+COUNTIFS(${hRange},"${hubCode}",${sRange},"N")`,
        };
        nightCell.alignment = { vertical: 'middle', horizontal: 'center' };
        nightCell.font = { bold: true, size: 9.5, color: { argb: ROSTER_CODE_DEFS.N.fg } };
        nightCell.fill = solidFill('FFEFF6FF');
        nightCell.border = boxBorder('thin', 'FFCBD5E1');
      });

      const totCell = covRow.getCell(workDaysCol);
      totCell.value = { formula: `SUM(${firstDateLetter}${rNum}:${lastDateLetter}${rNum})` };
      totCell.alignment = { vertical: 'middle', horizontal: 'center' };
      totCell.font = { bold: true, size: 9.5, color: { argb: 'FF0F766E' } };
      totCell.fill = solidFill('FFF0FDFA');
      totCell.border = {
        ...boxBorder('thin', 'FFCBD5E1'),
        left: { style: 'medium', color: { argb: 'FF64748B' } },
      };
    });

    const lastCovRow = ws.rowCount;
    const grandRow = ws.addRow([
      'ALL HUBS TOTAL',
      '',
      '',
      ...dates.flatMap(() => [null, null]),
      null,
    ]);
    grandRow.height = 20;
    const gNum = grandRow.number;
    ws.mergeCells(`A${gNum}:C${gNum}`);
    grandRow.getCell(1).font = { bold: true, size: 9.5, color: { argb: 'FF0F172A' } };
    grandRow.getCell(1).fill = solidFill('FFE2E8F0');
    grandRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'right' };
    for (let c = 1; c <= 3; c += 1) grandRow.getCell(c).border = boxBorder('thin', 'FF94A3B8');

    for (let c = firstDateCol; c <= workDaysCol; c += 1) {
      const colLet = columnNumberToLetter(c);
      const cell = grandRow.getCell(c);
      cell.value = { formula: `SUM(${colLet}${firstCovRow}:${colLet}${lastCovRow})` };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.font = { bold: true, size: 9.5, color: { argb: 'FF0F172A' } };
      cell.fill = solidFill('FFE2E8F0');
      const isBoundary = (c < workDaysCol && (c - firstDateCol) % 2 === 0) || c === workDaysCol;
      cell.border = {
        ...boxBorder('thin', 'FF94A3B8'),
        ...(isBoundary ? { left: { style: 'medium', color: { argb: 'FF64748B' } } } : {}),
      };
    }
  }

  ws.views = [{ state: 'frozen', xSplit: 3, ySplit: 4 }];
  [6, 22, 9, ...dates.flatMap(() => [7.5, 10.5]), 10, 14].forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });
  // Hide Emp Code column so exported sheet stays clean visually
  ws.getColumn(empCodeCol).hidden = true;

  // Sheet 2: Legend + Dropdown Source Lists (Cols E & F)
  const legendWs = wb.addWorksheet(LEGEND_SHEET_NAME);
  const legHeader = legendWs.addRow(['Code', 'Meaning', 'Behavior in PowerProject', '', 'Shift Codes', 'Hub Codes']);
  legHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  [1, 2, 3, 5, 6].forEach((c) => { legHeader.getCell(c).fill = solidFill('FF0F766E'); });

  const legendRows = [
    ...DAY_SHIFT_SLOTS.map((s) => [
      s.code,
      `Day Shift (${s.start}–${s.end})`,
      '10-hr Day shift (flag = Day). Shown on employee Next 7 Days card & faded on Attendance Board.',
    ]),
    ...NIGHT_SHIFT_SLOTS.map((s) => [
      s.code,
      `Night Shift (${s.start}–${s.end} next day)`,
      '10-hr Night shift (flag = Night). Shown on employee Next 7 Days card & faded on Attendance Board.',
    ]),
    ['WO', 'Week-Off', 'Pre-marks Week-Off for today/future dates (overridden automatically if employee punches in).'],
    ['L', 'Planned Leave', 'Pre-marks Leave for today/future dates (overridden automatically if employee punches in).'],
    ['Cross-Hub', 'Change date Hub col (e.g. HDI → KB)', 'Assigns the shift to another hub; Effective Hub Coverage & employee phone card update automatically.'],
    ['(Blank)', 'Not Scheduled', 'Ignored on upload — leaves existing attendance untouched.'],
  ];

  const totalLegRows = Math.max(legendRows.length, SHIFT_DROPDOWN_CODES.length, physicalHubCodes.length);
  for (let i = 0; i < totalLegRows; i += 1) {
    const lr = legendRows[i] || ['', '', ''];
    legendWs.addRow([
      lr[0],
      lr[1],
      lr[2],
      '',
      SHIFT_DROPDOWN_CODES[i] || '',
      physicalHubCodes[i] || '',
    ]);
  }
  [13, 30, 78, 3, 13, 12].forEach((w, i) => { legendWs.getColumn(i + 1).width = w; });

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

/**
 * Detects date columns for both v2 paired (Hub | Shift) and legacy 1-col templates.
 * Returns { dateCols: [{ date, hubCol, shiftCol }], headerEndRow, isPaired }.
 */
function detectDateColumns(ws) {
  for (let r = 1; r <= Math.min(6, ws.rowCount); r += 1) {
    const row = ws.getRow(r);
    const col1 = unwrapExcelCellValue(row.getCell(1).value);
    const col2 = unwrapExcelCellValue(row.getCell(2).value);
    const isMeta = col1 === META_ROW_MARKER;
    const isPaired = isMeta && col2 === PAIRED_LAYOUT_MARKER;

    if (isPaired) {
      const byDate = new Map();
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        if (colNumber < 4) return;
        const raw = unwrapExcelCellValue(cell.value);
        const [datePart, kind] = raw.split('|');
        if (!ISO_DATE_RE.test(datePart || '')) return;
        if (!byDate.has(datePart)) byDate.set(datePart, { date: datePart, hubCol: null, shiftCol: null });
        if (kind === 'HUB') byDate.get(datePart).hubCol = colNumber;
        else if (kind === 'SHIFT') byDate.get(datePart).shiftCol = colNumber;
      });
      const dateCols = Array.from(byDate.values()).filter((d) => d.shiftCol);
      if (dateCols.length > 0) {
        // Row 2 = meta, Row 3 = merged date header, Row 4 = Hub|Shift sub-header
        return { dateCols, headerEndRow: r + 2, isPaired: true };
      }
    }

    const minCol = isMeta ? 4 : 2;
    const dateCols = [];
    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      if (colNumber < minCol) return;
      const val = unwrapExcelCellValue(cell.value).slice(0, 10);
      if (ISO_DATE_RE.test(val)) dateCols.push({ date: val, hubCol: null, shiftCol: colNumber });
    });
    if (dateCols.length > 0) return { dateCols, headerEndRow: isMeta ? r + 1 : r, isPaired: false };
  }
  return { dateCols: [], headerEndRow: 0, isPaired: false };
}

const emptyPreview = (reason) => ({
  dateFrom: '', dateTo: '', dates: [], entries: [], crossHubShifts: [], warnings: [],
  counts: { total: 0, day: 0, night: 0, weekOff: 0, leave: 0, crossHub: 0, employeesCovered: 0, hubsCovered: 0, pastSkippedPreMark: 0 },
  errors: [{ rowNumber: 0, reason }],
});

function detectIdentityColumns(ws, headerRowNum) {
  let empCodeCol = 1;
  let nameCol = 2;
  const searchRows = [headerRowNum, headerRowNum - 1].filter((r) => r >= 1 && r <= ws.rowCount);
  let foundCode = 0;
  let foundName = 0;
  let hasSlNo = false;

  searchRows.forEach((rNum) => {
    const hRow = ws.getRow(rNum);
    if (unwrapExcelCellValue(hRow.getCell(1).value).toUpperCase() === 'SL NO') hasSlNo = true;
    hRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const text = unwrapExcelCellValue(cell.value).toUpperCase();
      if (!foundCode && text === 'EMP CODE') foundCode = colNumber;
      else if (!foundName && (text === 'NAME' || text === 'EMPLOYEE NAME')) foundName = colNumber;
    });
  });

  if (foundCode) empCodeCol = foundCode;
  else if (hasSlNo) empCodeCol = 0;
  if (foundName) nameCol = foundName;
  return { empCodeCol, nameCol };
}

/** Parses & validates an uploaded `.xlsx` file into a dry-run preview before DB publish. */
export async function parseRosterWorkbook({
  arrayBuffer, employees = [], hubMap = null, todayStr = getTodayISTString(),
}) {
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

  const hubLookup = collectPhysicalHubs(hubMap, employees);
  const validHubCodesList = hubLookup.hubList.map((h) => h.hubCode).join(', ');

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
  const crossHubMap = new Map();
  const employeesSet = new Set();
  const hubsSet = new Set();
  let pastSkippedPreMark = 0;

  for (let r = headerEndRow + 1; r <= ws.rowCount; r += 1) {
    const row = ws.getRow(r);
    const firstShiftRaw = row.getCell(dateCols[0].shiftCol).value;
    const firstHubRaw = dateCols[0].hubCol ? row.getCell(dateCols[0].hubCol).value : null;
    if (
      (firstShiftRaw && typeof firstShiftRaw === 'object' && typeof firstShiftRaw.formula === 'string') ||
      (firstHubRaw && typeof firstHubRaw === 'object' && typeof firstHubRaw.formula === 'string')
    ) {
      continue;
    }

    const col1Text = unwrapExcelCellValue(row.getCell(1).value);
    const empCodeText = empCodeCol ? unwrapExcelCellValue(row.getCell(empCodeCol).value) : '';
    const empNameText = unwrapExcelCellValue(row.getCell(nameCol).value);
    const upperCol1 = col1Text.toUpperCase();
    if (
      (!empCodeText && !empNameText) ||
      SKIP_ROW_PREFIXES.some((p) => upperCol1.startsWith(p)) ||
      upperCol1.endsWith(' EFFECTIVE')
    ) {
      continue;
    }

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
    const nativeHubId = matchedEmp.hub_id || matchedEmp.hubs?.id || null;
    const nativeHubCode = matchedEmp.hubs?.hub_code || matchedEmp.hubs?.name || '';

    dateCols.forEach(({ date, hubCol, shiftCol }) => {
      const parsed = normalizeRosterCode(row.getCell(shiftCol).value);
      if (!parsed) return;
      if (!parsed.valid) {
        errors.push({
          rowNumber: r, empCode: matchedEmp.emp_code || empCodeText, employeeName: matchedEmp.full_name || empNameText,
          date, rawValue: parsed.raw,
          reason: `Row ${r} (${matchedEmp.full_name || empCodeText}, ${date}): Invalid shift "${parsed.raw}". Allowed: D 8-18..12-22, N 19-5M..23-9M, WO, L.`,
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
      if (date < todayStr && (parsed.baseCode === 'WO' || parsed.baseCode === 'L')) pastSkippedPreMark += 1;

      let targetHubId = nativeHubId;
      let targetHubCode = nativeHubCode;

      // Cross-hub resolution applies to working shifts (D* / N*); WO & L ignore the Hub cell
      if (parsed.def.attendance_status === 'present' && hubCol) {
        const hubText = unwrapExcelCellValue(row.getCell(hubCol).value);
        if (hubText && hubText !== '—' && hubText !== '-') {
          const resolvedHub = hubLookup.byCodeOrName.get(hubText.toUpperCase());
          if (!resolvedHub) {
            errors.push({
              rowNumber: r,
              empCode: matchedEmp.emp_code || empCodeText,
              employeeName: matchedEmp.full_name || empNameText,
              date,
              rawValue: hubText,
              reason: `Row ${r} (${matchedEmp.full_name || empCodeText}, ${date}): Unknown hub "${hubText}".${validHubCodesList ? ` Valid hubs: ${validHubCodesList}.` : ''}`,
            });
            return;
          }
          targetHubId = resolvedHub.id;
          targetHubCode = resolvedHub.hubCode;
        }
      }

      const entryKey = `${matchedEmp.id}_${date}`;
      entriesMap.set(entryKey, {
        employee_id: matchedEmp.id,
        shift_date: date,
        attendance_status: parsed.def.attendance_status,
        shift_type: parsed.def.shift_type,
        hub_id: targetHubId,
        shift_meta: parsed.shift_meta || {},
        code: parsed.code,
        baseCode: parsed.baseCode,
      });
      employeesSet.add(matchedEmp.id);
      if (targetHubId) hubsSet.add(String(targetHubId));

      if (
        parsed.def.attendance_status === 'present' &&
        targetHubId &&
        (!nativeHubId || String(targetHubId) !== String(nativeHubId))
      ) {
        crossHubMap.set(entryKey, {
          employeeId: matchedEmp.id,
          employeeName: matchedEmp.full_name || empNameText,
          date,
          slot: parsed.code,
          fromHubCode: isVirtualHub(nativeHubCode, '') ? '—' : nativeHubCode,
          toHubCode: targetHubCode,
        });
      } else {
        crossHubMap.delete(entryKey);
      }
    });
  }

  const entries = Array.from(entriesMap.values());
  const crossHubShifts = Array.from(crossHubMap.values());
  if (entries.length === 0 && errors.length === 0) {
    errors.push({ rowNumber: 0, reason: 'No shift cells (D 8-18..12-22, N 19-5M..23-9M, WO, L) were filled in this spreadsheet.' });
  }

  return {
    dateFrom, dateTo, dates, entries, crossHubShifts, errors, warnings,
    counts: {
      total: entries.length,
      day: entries.filter((e) => e.baseCode === 'D').length,
      night: entries.filter((e) => e.baseCode === 'N').length,
      weekOff: entries.filter((e) => e.baseCode === 'WO').length,
      leave: entries.filter((e) => e.baseCode === 'L').length,
      crossHub: crossHubShifts.length,
      employeesCovered: employeesSet.size,
      hubsCovered: hubsSet.size,
      pastSkippedPreMark,
    },
  };
}
