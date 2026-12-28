/**
 * unmarkedAttendanceCopyUtils.js
 *
 * Pure helpers for the Desktop Attendance Board "Copy Unmarked Attendances" action.
 *
 * Rules:
 *   - Eligible dates: 2 or more days old in IST (dateStr <= shiftDateString(todayStr, -2)).
 *   - Unmarked definition: resolved cell status is missing or 'null'.
 *   - Format: Human-readable WhatsApp/Slack-ready list, optionally grouped by Hub.
 */

import {
  shiftDateString,
  getEmployeeJoiningDate,
  getEmployeeExitDate,
  isBeforeJoiningDate,
  isAfterExitDate,
} from './attendanceDateUtils';

export const UNMARKED_COPY_MIN_AGE_DAYS = 2;

/**
 * Returns true when `dateStr` ('YYYY-MM-DD') is at least `minAgeDays` (default 2)
 * days older than `todayStr` ('YYYY-MM-DD' in IST).
 * Lexicographical comparison is exact for ISO YYYY-MM-DD dates.
 */
export function isDateEligibleForUnmarkedCopy(
  dateStr,
  todayStr,
  minAgeDays = UNMARKED_COPY_MIN_AGE_DAYS
) {
  if (!dateStr || !todayStr) return false;
  const cutoffDate = shiftDateString(todayStr, -minAgeDays);
  if (!cutoffDate) return false;
  return dateStr <= cutoffDate;
}

/**
 * Returns true when a resolved attendance cell represents an unmarked ('null') entry.
 */
export function isCellUnmarked(record) {
  if (record?.is_planned_shift) return true;
  const status = record?.attendance_status;
  return !status || status === 'null';
}

/**
 * Filters `employees` to those whose attendance is unmarked for `dateStr`.
 */
export function getUnmarkedEmployeesForDate(employees = [], dateStr, getCellData) {
  if (!Array.isArray(employees) || !dateStr || typeof getCellData !== 'function') {
    return [];
  }
  return employees.filter((emp) => {
    if (!emp?.id) return false;
    // Exclude dates strictly before joining date or strictly after exit date
    const joiningDate = getEmployeeJoiningDate(emp);
    if (isBeforeJoiningDate(dateStr, joiningDate)) return false;
    const exitDate = getEmployeeExitDate(emp);
    if (isAfterExitDate(dateStr, exitDate)) return false;
    const record = getCellData(emp.id, dateStr);
    return isCellUnmarked(record);
  });
}

/**
 * Formats an ISO 'YYYY-MM-DD' date into a human-friendly label like "Mon, 30 Nov 2026".
 */
export function formatCopyHeaderDate(dateStr) {
  if (!dateStr) return '';
  const parts = String(dateStr).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return dt.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * Formats a single employee line: "1. BLR-H1 — Rahul Sharma" (hub code first, then employee name)
 */
function formatEmployeeLine(emp, index, hubCode) {
  const name = emp?.full_name || emp?.name || 'Unknown Employee';
  return `${index + 1}. ${hubCode} — ${name}`;
}

/**
 * Builds a clean, WhatsApp/Slack-ready list of unmarked employees for `dateStr`.
 * Always grouped by hub code (alphabetical, with 'Unassigned' last), with each line
 * formatted as "<n>. <HUB_CODE> — <Employee Name>" (employee codes omitted).
 */
export function formatUnmarkedAttendanceClipboardText(dateStr, unmarkedEmployees = []) {
  const dateLabel = formatCopyHeaderDate(dateStr);
  const count = unmarkedEmployees.length;
  const header = `Unmarked Attendance — ${dateLabel} (${count})`;

  if (count === 0) {
    return `${header}\nNone`;
  }

  const groups = {};
  unmarkedEmployees.forEach((emp) => {
    const hubCode = emp?.hubs?.hub_code || emp?.hubs?.name || 'Unassigned';
    if (!groups[hubCode]) groups[hubCode] = [];
    groups[hubCode].push(emp);
  });

  const sortedHubCodes = Object.keys(groups).sort((a, b) => {
    if (a === 'Unassigned') return 1;
    if (b === 'Unassigned') return -1;
    return a.localeCompare(b);
  });

  const sections = sortedHubCodes.map((hubCode) => {
    const members = [...groups[hubCode]].sort((a, b) =>
      (a?.full_name || a?.name || '').localeCompare(b?.full_name || b?.name || '')
    );
    const memberLines = members.map((emp, idx) => formatEmployeeLine(emp, idx, hubCode));
    return `\n${hubCode} (${members.length})\n${memberLines.join('\n')}`;
  });

  return `${header}${sections.join('\n')}`;
}

/**
 * Copies `text` to the system clipboard using navigator.clipboard with a safe
 * hidden-textarea execCommand fallback for older/non-HTTPS browser contexts.
 */
export async function copyTextToClipboard(text) {
  if (typeof text !== 'string') return false;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      console.warn('[unmarkedAttendanceCopyUtils] navigator.clipboard failed, falling back:', err);
    }
  }

  if (typeof document === 'undefined') return false;

  let textarea = null;
  try {
    textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.className = 'attendance-grid__clipboard-helper';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    return Boolean(ok);
  } catch (err) {
    console.error('[unmarkedAttendanceCopyUtils] Clipboard fallback failed:', err);
    return false;
  } finally {
    if (textarea && textarea.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
  }
}
