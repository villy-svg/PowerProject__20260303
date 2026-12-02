// attendanceDateUtils.js

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000; // Asia/Kolkata (UTC+5:30)

/**
 * Returns a 'YYYY-MM-DD' string in Asia/Kolkata (IST, UTC+5:30).
 *
 * Uses a fixed UTC+5:30 offset instead of Intl.DateTimeFormat('en-CA')
 * because Android 8 (Chrome 64 WebView) has incomplete Intl locale data.
 */
export function toISTDateString(date) {
  const istDate = new Date(date.getTime() + IST_OFFSET_MS);
  return istDate.toISOString().slice(0, 10);
}

/**
 * Parses a 'YYYY-MM-DD' string into a UTC-midnight Date (timezone-independent).
 */
function parseISODateUTC(dateStr) {
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatUTCDateString(utcDate) {
  return utcDate.toISOString().slice(0, 10);
}

/**
 * Builds an inclusive array of 'YYYY-MM-DD' strings between startDate and endDate.
 */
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

/**
 * Returns the default Mon–Sun week range around today in IST.
 */
export function getDefaultWeekRange() {
  const todayIST = parseISODateUTC(toISTDateString(new Date()));
  const dayOfWeek = todayIST.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(todayIST.getTime());
  monday.setUTCDate(todayIST.getUTCDate() + diffToMonday);
  const sunday = new Date(monday.getTime());
  sunday.setUTCDate(monday.getUTCDate() + 6);

  return {
    startDate: formatUTCDateString(monday),
    endDate: formatUTCDateString(sunday),
  };
}

/**
 * Shifts a 'YYYY-MM-DD' date string by `deltaDays` days (timezone-independent).
 */
export function shiftDateString(dateStr, deltaDays) {
  const d = parseISODateUTC(dateStr);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return formatUTCDateString(d);
}

/**
 * Resolves quick preset keys ('this-week' | 'last-14' | 'this-month' | 'last-month')
 * into an IST { startDate, endDate } pair.
 */
export function getPresetDateRange(preset) {
  const todayStr = toISTDateString(new Date());
  const todayUTC = parseISODateUTC(todayStr);

  if (preset === 'this-week') {
    return getDefaultWeekRange();
  }
  if (preset === 'last-14') {
    return { startDate: shiftDateString(todayStr, -13), endDate: todayStr };
  }
  if (preset === 'this-month') {
    const first = new Date(Date.UTC(todayUTC.getUTCFullYear(), todayUTC.getUTCMonth(), 1));
    const last = new Date(Date.UTC(todayUTC.getUTCFullYear(), todayUTC.getUTCMonth() + 1, 0));
    return { startDate: formatUTCDateString(first), endDate: formatUTCDateString(last) };
  }
  if (preset === 'last-month') {
    const first = new Date(Date.UTC(todayUTC.getUTCFullYear(), todayUTC.getUTCMonth() - 1, 1));
    const last = new Date(Date.UTC(todayUTC.getUTCFullYear(), todayUTC.getUTCMonth(), 0));
    return { startDate: formatUTCDateString(first), endDate: formatUTCDateString(last) };
  }
  return { startDate: '', endDate: '' };
}

/**
 * Computes default IST login/logout timestamps for 'present' edit requests.
 */
export function buildDefaultShiftTimes(date, status, shiftType) {
  if (status !== 'present') {
    return { loginTime: null, logoutTime: null };
  }
  if (shiftType === 'day') {
    return {
      loginTime: `${date}T10:00:00+05:30`,
      logoutTime: `${date}T20:00:00+05:30`,
    };
  }
  if (shiftType === 'night') {
    const nextDateStr = shiftDateString(date, 1);
    return {
      loginTime: `${date}T22:00:00+05:30`,
      logoutTime: `${nextDateStr}T08:00:00+05:30`,
    };
  }
  return { loginTime: null, logoutTime: null };
}

/**
 * Returns an ISO-8601 week string (e.g., '2026-W01') for a given date in IST.
 */
export function getWeekStringFromDate(dateInput) {
  const dateObj = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const utc = parseISODateUTC(toISTDateString(dateObj));
  const dayNum = utc.getUTCDay() || 7; // Mon=1 .. Sun=7
  // Shift to Thursday of the same ISO week to get canonical ISO week-year
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const isoYear = utc.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNumber = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
  return `${isoYear}-W${String(weekNumber).padStart(2, '0')}`;
}

/**
 * Returns the current week string.
 */
export function getCurrentWeekString() {
  return getWeekStringFromDate(new Date());
}

/**
 * Returns the Mon–Sun from and to dates (YYYY-MM-DD) for an ISO-8601 week string.
 */
export function getDatesFromWeekString(weekStr) {
  if (!weekStr) return { from: '', to: '' };
  const [yearPart, weekPart] = String(weekStr).split('-W');
  const year = Number(yearPart);
  const week = Number(weekPart);
  if (!Number.isFinite(year) || !Number.isFinite(week)) return { from: '', to: '' };

  // ISO-8601: Jan 4 is always in Week 1
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7; // Mon=1 .. Sun=7
  const week1Monday = new Date(jan4.getTime());
  week1Monday.setUTCDate(jan4.getUTCDate() - (jan4Day - 1));

  const monday = new Date(week1Monday.getTime());
  monday.setUTCDate(week1Monday.getUTCDate() + (week - 1) * 7);

  const sunday = new Date(monday.getTime());
  sunday.setUTCDate(monday.getUTCDate() + 6);

  return {
    from: formatUTCDateString(monday),
    to: formatUTCDateString(sunday),
  };
}

/**
 * Returns today's calendar date ('YYYY-MM-DD') in Asia/Kolkata (IST).
 */
export function getTodayISTString(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

/**
 * Returns true when `dateStr` ('YYYY-MM-DD') is strictly in the future relative to today IST.
 */
export function isFutureDateIST(dateStr, now = new Date()) {
  if (!dateStr || typeof dateStr !== 'string') return false;
  const normalized = dateStr.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return false;
  return normalized > getTodayISTString(now);
}

/**
 * Resolves an employee's canonical Joining Date ('YYYY-MM-DD') or null.
 * Prefers actively maintained `hire_date` over legacy `doj` (matches Postgres
 * COALESCE(hire_date, doj) in attendance RPCs).
 */
export function getEmployeeJoiningDate(employee) {
  const raw = employee?.hire_date || employee?.doj || null;
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

/**
 * Resolves an employee's Date of Exit ('YYYY-MM-DD') or null.
 */
export function getEmployeeExitDate(employee) {
  const raw = employee?.exit_date || null;
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

/**
 * Resolves an employee's latest effective start date (rejoin_date > hire_date > doj)
 * used as the minimum valid Date of Exit.
 */
export function getEmployeeEffectiveStartDate(employee) {
  const raw = employee?.rejoin_date || employee?.hire_date || employee?.doj || null;
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

/**
 * Returns true when `shiftDate` ('YYYY-MM-DD') is strictly before `joiningDate`.
 * Returns false if either date is missing (unconstrained fallback for legacy profiles)
 * or if `shiftDate >= joiningDate` (attendance on the joining date itself is allowed).
 */
export function isBeforeJoiningDate(shiftDate, joiningDate) {
  if (!shiftDate || !joiningDate) return false;
  return String(shiftDate).slice(0, 10) < String(joiningDate).slice(0, 10);
}

/**
 * Returns true when `shiftDate` ('YYYY-MM-DD') is strictly after `exitDate`.
 * Returns false if either date is missing or if `shiftDate <= exitDate`
 * (attendance ON the exit date / Last Working Day is allowed).
 */
export function isAfterExitDate(shiftDate, exitDate) {
  if (!shiftDate || !exitDate) return false;
  return String(shiftDate).slice(0, 10) > String(exitDate).slice(0, 10);
}

/**
 * Formats an ISO 'YYYY-MM-DD' date into a concise display label (e.g. "1 Dec 2026").
 */
export function formatJoiningDateLabel(joiningDate) {
  if (!joiningDate) return '';
  const parts = String(joiningDate).slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return joiningDate;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return dt.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
