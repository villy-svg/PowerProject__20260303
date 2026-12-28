// Service layer for Roster Manager (approved roster template prefill, atomic publish,
// and 6-hour cached employee self-read for the 7-day upcoming roster strip).

import { supabase } from '../core/supabaseClient';
import { getTodayISTString } from '../../verticals/Employees/attendance/utils/attendanceDateUtils';

const LEGACY_UPCOMING_ROSTER_CACHE_PREFIXES = [
  'power_project_cache_upcoming_roster_v1_',
  'power_project_cache_upcoming_roster_v2_',
];
const UPCOMING_ROSTER_CACHE_PREFIX = 'power_project_cache_upcoming_roster_v3_';
export const DEFAULT_UPCOMING_ROSTER_DAYS = 7;
export const UPCOMING_ROSTER_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

const inFlightUpcomingMap = new Map();

function buildCacheKey(userId, days = DEFAULT_UPCOMING_ROSTER_DAYS) {
  return `${UPCOMING_ROSTER_CACHE_PREFIX}${userId}_${days}`;
}

export function readCachedUpcomingRoster(
  userId,
  todayStr = getTodayISTString(),
  nowMs = Date.now(),
  days = DEFAULT_UPCOMING_ROSTER_DAYS
) {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(buildCacheKey(userId, days));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.data) || typeof parsed.fetchedAt !== 'number') {
      return null;
    }
    // Invalidate on IST day rollover or after 6-hour TTL
    if (parsed.cachedDate !== todayStr) return null;
    if (nowMs - parsed.fetchedAt >= UPCOMING_ROSTER_CACHE_TTL_MS) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export function writeCachedUpcomingRoster(
  userId,
  data,
  todayStr = getTodayISTString(),
  nowMs = Date.now(),
  days = DEFAULT_UPCOMING_ROSTER_DAYS
) {
  if (!userId || !Array.isArray(data)) return;
  try {
    localStorage.setItem(
      buildCacheKey(userId, days),
      JSON.stringify({ data, cachedDate: todayStr, fetchedAt: nowMs })
    );
  } catch {
    // Ignore storage quota or private-mode failures
  }
}

export function clearCachedUpcomingRoster(userId) {
  try {
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (userId) {
        if (
          k.startsWith(`${UPCOMING_ROSTER_CACHE_PREFIX}${userId}_`) ||
          LEGACY_UPCOMING_ROSTER_CACHE_PREFIXES.some(
            (p) => k === `${p}${userId}` || k.startsWith(`${p}${userId}_`)
          )
        ) {
          localStorage.removeItem(k);
        }
      } else if (
        k.startsWith(UPCOMING_ROSTER_CACHE_PREFIX) ||
        LEGACY_UPCOMING_ROSTER_CACHE_PREFIXES.some((p) => k.startsWith(p))
      ) {
        localStorage.removeItem(k);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Fetches latest approved schedule entries for [startDate, endDate] to pre-fill
 * existing assignments when downloading a roster template.
 * Returns Map<`${employee_id}_${shift_date}`, row>. Fails soft to an empty Map.
 */
export async function fetchApprovedRosterMap(startDate, endDate) {
  const map = new Map();
  if (!startDate || !endDate) return map;

  try {
    const { data, error } = await supabase
      .from('vw_latest_approved_schedules')
      .select('employee_id, shift_date, attendance_status, shift_type, hub_id, shift_meta')
      .gte('shift_date', startDate)
      .lte('shift_date', endDate);

    if (error || !Array.isArray(data)) {
      if (error) console.warn('[rosterService] fetchApprovedRosterMap skipped:', error.message);
      return map;
    }

    data.forEach((row) => {
      if (row?.employee_id && row?.shift_date) {
        map.set(`${row.employee_id}_${row.shift_date}`, row);
      }
    });
  } catch (err) {
    console.warn('[rosterService] fetchApprovedRosterMap error:', err);
  }

  return map;
}

/**
 * Publishes an approved roster plan atomically via rpc_publish_roster_plan.
 * Pre-marks WO and Leave for today/future dates without overwriting real check-ins.
 */
export async function publishRosterPlan({ dateFrom, dateTo, entries = [], reviewNote = null }) {
  if (!dateFrom || !dateTo || !Array.isArray(entries) || entries.length === 0) {
    throw new Error('Cannot publish an empty roster.');
  }

  const sanitizedEntries = entries.map((entry) => ({
    employee_id: entry.employee_id,
    shift_date: entry.shift_date,
    attendance_status: entry.attendance_status,
    shift_type: entry.shift_type || null,
    hub_id: entry.hub_id || null,
    shift_meta: entry.shift_meta && typeof entry.shift_meta === 'object' ? entry.shift_meta : {},
  }));

  const { data, error } = await supabase.rpc('rpc_publish_roster_plan', {
    p_date_from: dateFrom,
    p_date_to: dateTo,
    p_entries: sanitizedEntries,
    p_review_note: reviewNote?.trim() || null,
  });

  if (error) {
    throw new Error(error.message || 'Failed to publish roster.');
  }

  // Bust local browser cache so any self-service preview immediately reflects the new upload
  clearCachedUpcomingRoster();
  return data;
}

/**
 * Fetches the logged-in employee's upcoming roster (today + next `days` days)
 * with a 6-hour localStorage cache (invalidated on IST date rollover).
 * Strictly fail-safe: never throws so check-in UX is never disrupted.
 */
export async function fetchMyUpcomingRoster({
  userId,
  days = DEFAULT_UPCOMING_ROSTER_DAYS,
  forceRefresh = false,
} = {}) {
  if (!userId) return [];
  const todayStr = getTodayISTString();

  if (!forceRefresh) {
    const cached = readCachedUpcomingRoster(userId, todayStr, Date.now(), days);
    if (cached !== null) return cached;
  }

  const flightKey = `${userId}_${todayStr}_${days}`;
  if (inFlightUpcomingMap.has(flightKey)) {
    return inFlightUpcomingMap.get(flightKey);
  }

  const requestPromise = (async () => {
    try {
      const { data, error } = await supabase.rpc('rpc_get_my_upcoming_roster', {
        p_days: days,
      });
      if (error) {
        console.warn('[rosterService] fetchMyUpcomingRoster error:', error.message);
        return [];
      }
      const rows = Array.isArray(data) ? data : [];
      // Only cache non-empty roster responses so employees never get stuck on
      // "Not Set" for 6 hours after a Master Admin publishes a new roster.
      if (rows.length > 0) {
        writeCachedUpcomingRoster(userId, rows, todayStr, Date.now(), days);
      } else {
        clearCachedUpcomingRoster(userId);
      }
      return rows;
    } catch (err) {
      console.warn('[rosterService] fetchMyUpcomingRoster exception:', err);
      return [];
    } finally {
      inFlightUpcomingMap.delete(flightKey);
    }
  })();

  inFlightUpcomingMap.set(flightKey, requestPromise);
  return requestPromise;
}
