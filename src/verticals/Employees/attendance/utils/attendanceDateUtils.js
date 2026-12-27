// attendanceDateUtils.js — Android-8-safe IST date math (avoids Intl locale gaps on Chrome 64 WebView).

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000; // Asia/Kolkata (UTC+5:30)
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns a 'YYYY-MM-DD' string in Asia/Kolkata (IST, UTC+5:30). */
export function toISTDateString(date) {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function parseISODateUTC(dateStr) {
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatUTCDateString(utcDate) {
  return utcDate.toISOString().slice(0, 10);
}

function normalizeISODate(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 10);
  return ISO_DATE_RE.test(trimmed) ? trimmed : null;
}

function getMonthDateRange(year, monthIndex) {
  return {
    startDate: formatUTCDateString(new Date(Date.UTC(year, monthIndex, 1))),
    endDate: formatUTCDateString(new Date(Date.UTC(year, monthIndex + 1, 0))),
  };
}

/** Builds an inclusive array of 'YYYY-MM-DD' strings between startDate and endDate. */
export function buildDateRange(startDate, endDate) {
  if (!startDate || !endDate) return [];
  const dates = [];
  const current = parseISODateUTC(startDate);
  const end = parseISODateUTC(endDate);

  while (current <= end) {
    dates.push(formatUTCDateString(current));
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return dates;
}

/** Returns the default Mon–Sun week range around today in IST. */
export function getDefaultWeekRange() {
  const todayIST = parseISODateUTC(toISTDateString(new Date()));
  const dayOfWeek = todayIST.getUTCDay(); // 0=Sun..6=Sat
  const monday = new Date(todayIST.getTime());
  monday.setUTCDate(todayIST.getUTCDate() + (dayOfWeek === 0 ? -6 : 1 - dayOfWeek));
  const sunday = new Date(monday.getTime());
  sunday.setUTCDate(monday.getUTCDate() + 6);
  return { startDate: formatUTCDateString(monday), endDate: formatUTCDateString(sunday) };
}

/** Shifts a 'YYYY-MM-DD' date string by `deltaDays` days (timezone-independent). */
export function shiftDateString(dateStr, deltaDays) {
  const d = parseISODateUTC(dateStr);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return formatUTCDateString(d);
}

/** Resolves quick preset keys ('this-week' | 'last-14' | 'this-month' | 'last-month') in IST. */
export function getPresetDateRange(preset) {
  const todayStr = toISTDateString(new Date());
  const todayUTC = parseISODateUTC(todayStr);

  if (preset === 'this-week') return getDefaultWeekRange();
  if (preset === 'last-14') return { startDate: shiftDateString(todayStr, -13), endDate: todayStr };
  if (preset === 'this-month') return getMonthDateRange(todayUTC.getUTCFullYear(), todayUTC.getUTCMonth());
  if (preset === 'last-month') return getMonthDateRange(todayUTC.getUTCFullYear(), todayUTC.getUTCMonth() - 1);
  return { startDate: '', endDate: '' };
}

/** Computes default IST login/logout timestamps for 'present' edit requests. */
export function buildDefaultShiftTimes(date, status, shiftType) {
  if (status !== 'present') return { loginTime: null, logoutTime: null };
  if (shiftType === 'day') {
    return { loginTime: `${date}T10:00:00+05:30`, logoutTime: `${date}T20:00:00+05:30` };
  }
  if (shiftType === 'night') {
    return { loginTime: `${date}T22:00:00+05:30`, logoutTime: `${shiftDateString(date, 1)}T08:00:00+05:30` };
  }
  return { loginTime: null, logoutTime: null };
}

/** Returns today's calendar date ('YYYY-MM-DD') in Asia/Kolkata (IST). */
export function getTodayISTString(now = new Date()) {
  return toISTDateString(now);
}

/** Returns true when `dateStr` ('YYYY-MM-DD') is strictly after today in IST. */
export function isFutureDateIST(dateStr, now = new Date()) {
  const normalized = normalizeISODate(dateStr);
  return normalized ? normalized > getTodayISTString(now) : false;
}

/** Viewer self-service future leave window bounds (inclusive, in IST days ahead). */
export const VIEWER_LEAVE_MIN_DAYS_AHEAD = 7;
export const VIEWER_LEAVE_MAX_DAYS_AHEAD = 60;

/** Returns { minDate, maxDate } ('YYYY-MM-DD') for Viewer self-service future leave. */
export function getViewerLeaveWindow(todayStr = toISTDateString(new Date())) {
  return {
    minDate: shiftDateString(todayStr, VIEWER_LEAVE_MIN_DAYS_AHEAD),
    maxDate: shiftDateString(todayStr, VIEWER_LEAVE_MAX_DAYS_AHEAD),
  };
}

/** True when `dateStr` falls within the Viewer self-service leave window [today+7, today+60]. */
export function isDateInViewerLeaveWindow(dateStr, todayStr = toISTDateString(new Date())) {
  const normalized = normalizeISODate(dateStr);
  if (!normalized) return false;
  const { minDate, maxDate } = getViewerLeaveWindow(todayStr);
  return normalized >= minDate && normalized <= maxDate;
}

/** Prefers `hire_date` over legacy `doj` to match Postgres COALESCE(hire_date, doj). */
export function getEmployeeJoiningDate(employee) {
  return normalizeISODate(employee?.hire_date || employee?.doj || null);
}

/** Resolves an employee's Date of Exit ('YYYY-MM-DD') or null. */
export function getEmployeeExitDate(employee) {
  return normalizeISODate(employee?.exit_date || null);
}

/** Latest effective start date (rejoin_date > hire_date > doj) used as min valid Date of Exit. */
export function getEmployeeEffectiveStartDate(employee) {
  return normalizeISODate(employee?.rejoin_date || employee?.hire_date || employee?.doj || null);
}

/** True when `shiftDate` is strictly before `joiningDate` (on-joining-date is allowed). */
export function isBeforeJoiningDate(shiftDate, joiningDate) {
  if (!shiftDate || !joiningDate) return false;
  return String(shiftDate).slice(0, 10) < String(joiningDate).slice(0, 10);
}

/** True when `shiftDate` is strictly after `exitDate` (Last Working Day is allowed). */
export function isAfterExitDate(shiftDate, exitDate) {
  if (!shiftDate || !exitDate) return false;
  return String(shiftDate).slice(0, 10) > String(exitDate).slice(0, 10);
}

export const ATTENDANCE_DATE_PRESETS = [
  { id: 'this-week', label: 'This Week' },
  { id: 'last-14', label: '14 Days' },
  { id: 'this-month', label: 'This Month' },
  { id: 'last-month', label: 'Last Month' },
];

/** Formats an ISO timestamp string to IST 'HH:MM' (24-hour) deterministically via UTC+5:30 math. */
export function formatISTTime(isoTimestamp) {
  if (!isoTimestamp) return '';
  const ms = Date.parse(isoTimestamp);
  if (Number.isNaN(ms)) return '';
  const ist = new Date(ms + IST_OFFSET_MS);
  return `${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')}`;
}

/** Formats a 'YYYY-MM-DD' date in UTC with en-IN short month format. */
export function formatReadableDate(dateStr, { day = '2-digit', fallback = '—' } = {}) {
  if (!dateStr || typeof dateStr !== 'string') return fallback;
  const parts = dateStr.slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n) || !n)) return dateStr;
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).toLocaleDateString('en-IN', {
    day,
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Concise joining-date display label (e.g. "1 Dec 2026"); empty string when missing. */
export function formatJoiningDateLabel(joiningDate) {
  return formatReadableDate(joiningDate, { day: 'numeric', fallback: '' });
}
