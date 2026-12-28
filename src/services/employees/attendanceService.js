// @prod-critical
/**
 * attendanceService.js
 * Repository layer for all attendance data access (no React component queries daily_attendances directly).
 */

import { supabase } from '../core/supabaseClient';
import { fetchEmployeeStatusDefinitions } from './employeeStatusService';
import { toISTDateString } from '../../verticals/Employees/attendance/utils/attendanceDateUtils';
import { parseSessionLogs as parseSessions } from '../../verticals/Employees/attendance/utils/attendanceDistanceUtils';

const PAGE_SIZE = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function fail(fnName, error) {
  console.error(`[attendanceService] ${fnName} error:`, error);
  return { data: null, error };
}

function getDaysAgoIST(days = 3) {
  return toISTDateString(new Date(Date.now() - days * DAY_MS));
}

function extractWorkedHubIds(rawSessions) {
  const seen = new Set();
  const ids = [];
  parseSessions(rawSessions).forEach((s) => {
    if (!s?.hub_id) return;
    const idStr = String(s.hub_id);
    if (!seen.has(idStr)) {
      seen.add(idStr);
      ids.push(idStr);
    }
  });
  return ids;
}

/** Paginates PostgREST queries in 1,000-row chunks to avoid silent default-cap truncation. */
async function fetchAllPages(buildQuery) {
  const allRows = [];
  let offset = 0;

  while (true) {
    const { data, error } = await buildQuery().range(offset, offset + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    if (!data || data.length === 0) break;
    allRows.push(...data);
    if (data.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return { data: allRows, error: null };
}

/** Detects open session entries (Capacitor Android native HTTP may deserialize JSONB null as "null"). */
export function isOpenSessionEntry(session) {
  return session?.logout_time === null || session?.logout_time === 'null';
}

/** Manager board: fetches attendance rows with `has_pending_edit` & deduplicated `worked_hub_ids` (drops raw GPS JSONB). */
export async function fetchAttendanceForDateRange(startDate, endDate) {
  const { data, error } = await fetchAllPages(() =>
    supabase
      .from('daily_attendances')
      .select(`
        id,
        employee_id,
        shift_date,
        attendance_status,
        shift_type,
        first_login_time,
        logout_time,
        marked_source,
        marked_by,
        approved_by,
        updated_at,
        session_logs_data,
        attendance_edit_requests (
          id,
          request_status
        )
      `)
      .gte('shift_date', startDate)
      .lte('shift_date', endDate)
      .order('shift_date', { ascending: true })
      .order('id', { ascending: true })
  );

  if (error) return fail('fetchAttendanceForDateRange', error);

  const annotated = (data || []).map(({ session_logs_data: rawSessions, ...rest }) => ({
    ...rest,
    worked_hub_ids: extractWorkedHubIds(rawSessions),
    has_pending_edit: (rest.attendance_edit_requests || []).some(
      (req) => req.request_status === 'pending'
    ),
  }));
  return { data: annotated, error: null };
}

/** On-demand geolocation & session logs for Excel export (keeps normal board browsing lean). */
export async function fetchAttendanceGeoForDateRange(startDate, endDate, employeeIds = null) {
  const safeIds = Array.isArray(employeeIds) && employeeIds.length > 0 ? employeeIds : null;

  const { data, error } = await fetchAllPages(() => {
    let query = supabase
      .from('daily_attendances')
      .select(`
        id,
        employee_id,
        shift_date,
        first_login_time,
        logout_time,
        login_geolocation,
        logout_geolocation,
        session_logs_data
      `)
      .gte('shift_date', startDate)
      .lte('shift_date', endDate)
      .order('shift_date', { ascending: true })
      .order('id', { ascending: true });

    // Avoid oversized URL query strings for org-wide exports (>150 IDs); RLS scopes anyway
    if (safeIds && safeIds.length <= 150) {
      query = query.in('employee_id', safeIds);
    }
    return query;
  });

  if (error) return fail('fetchAttendanceGeoForDateRange', error);

  const geoMap = new Map();
  (data || []).forEach((row) => {
    geoMap.set(`${row.employee_id}_${row.shift_date}`, row);
  });
  return { data: geoMap, error: null };
}

/** Lightweight hubs lookup for non-native shift badges and Haversine export distance calculations. */
export async function fetchAllHubsLookup() {
  const { data, error } = await supabase
    .from('hubs')
    .select('id, name, hub_code, city, lat, lng, status');

  if (error) return fail('fetchAllHubsLookup', error);
  return { data: data || [], error: null };
}

/** Fetches all attendance-tracked employees (unpaginated) for board rendering and search. */
export async function fetchAllEmployeesForAttendanceSearch(filters = {}) {
  const statusDefs = await fetchEmployeeStatusDefinitions();
  const trackedCodes = statusDefs.filter((def) => def.tracks_attendance).map((def) => def.code);

  let query = supabase
    .from('employees')
    .select(`
      id,
      full_name,
      emp_code,
      status,
      hire_date,
      doj,
      exit_date,
      rejoin_date,
      hub_id,
      hubs ( id, name, hub_code ),
      departments ( id, name, dept_code ),
      employee_roles ( id, role_code, name )
    `)
    .in('status', trackedCodes.length > 0 ? trackedCodes : ['Active'])
    .order('full_name', { ascending: true });

  if (filters.hubIds?.length > 0) {
    query = query.in('hub_id', filters.hubIds);
  }
  if (Array.isArray(filters.employeeIds) && filters.employeeIds.length > 0) {
    query = query.in('id', filters.employeeIds);
  } else if (filters.employeeId) {
    query = query.eq('id', filters.employeeId);
  }

  const { data, error } = await query;
  if (error) return fail('fetchAllEmployeesForAttendanceSearch', error);
  return { data: data || [], error: null };
}

/** Self-service check-in via SECURITY DEFINER RPC (allows non-editor employees to create records). */
export async function employeeCheckIn({ shiftType, hubId, deviceId, geolocation }) {
  const { data, error } = await supabase
    .rpc('rpc_employee_checkin', {
      p_shift_type: shiftType,
      p_hub_id: hubId,
      p_device_id: deviceId,
      p_geolocation: geolocation,
    })
    .select('*, employees ( id, full_name, emp_code, hub_id, hubs ( id, name, hub_code ) )')
    .maybeSingle();

  if (error) return fail('employeeCheckIn', error);
  return { data, error: null };
}

/** Self-service check-out via SECURITY DEFINER RPC. */
export async function employeeCheckOut({ deviceId, geolocation }) {
  const { data, error } = await supabase
    .rpc('rpc_employee_checkout', {
      p_device_id: deviceId,
      p_geolocation: geolocation,
    })
    .select('*, employees ( id, full_name, emp_code, hub_id, hubs ( id, name, hub_code ) )')
    .maybeSingle();

  if (error) return fail('employeeCheckOut', error);
  return { data, error: null };
}

/**
 * Fetches current/open shift (last 3 days) for the logged-in employee.
 * Relies on session_logs_data rather than top-level logout_time to avoid stale state or PostgREST JSONB null quirks.
 */
export async function fetchMyTodayAttendance(userId) {
  const today = toISTDateString(new Date());
  const threeDaysAgo = getDaysAgoIST(3);

  let targetUserId = userId;
  if (!targetUserId) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { data: null, error: new Error('User not authenticated') };
    targetUserId = user.id;
  }
  if (targetUserId === 'dev-bypass-user-id') return { data: null, error: null };

  const { data: profile, error: profileError } = await supabase
    .from('user_profiles')
    .select('employee_id')
    .eq('id', targetUserId)
    .maybeSingle();

  if (profileError) return fail('fetchMyTodayAttendance profile lookup', profileError);
  if (!profile?.employee_id) return { data: null, error: null };

  const { data: recentRecords, error: recentError } = await supabase
    .from('daily_attendances')
    .select(`
      id,
      shift_date,
      attendance_status,
      shift_type,
      first_login_time,
      logout_time,
      session_logs_data,
      employees ( id, full_name, emp_code, hub_id, hubs ( id, name, hub_code ) )
    `)
    .eq('employee_id', profile.employee_id)
    .gte('shift_date', threeDaysAgo)
    .order('shift_date', { ascending: false });

  if (recentError) return fail('fetchMyTodayAttendance', recentError);
  if (!recentRecords?.length) return { data: null, error: null };

  // Prioritize any open session over today's already-completed record (handles night-shift crossover)
  const matched =
    recentRecords.find((r) => parseSessions(r.session_logs_data).some(isOpenSessionEntry)) ||
    recentRecords.find((r) => r.shift_date === today);

  if (!matched) return { data: null, error: null };
  matched.session_logs_data = parseSessions(matched.session_logs_data);
  return { data: matched, error: null };
}

/**
 * Fetches employees with an open session across the last 3 days (night shifts & stale sessions).
 * Stale cleanup (>3 days) runs via pg_cron (`auto_checkout_stale_sessions_cron`), not client polling.
 */
export async function fetchLiveAttendance() {
  const threeDaysAgo = getDaysAgoIST(3);

  const { data, error } = await fetchAllPages(() =>
    supabase
      .from('daily_attendances')
      .select(`
        id,
        employee_id,
        shift_type,
        first_login_time,
        session_logs_data,
        employees (
          id,
          full_name,
          emp_code,
          phone,
          hub_id
        )
      `)
      .gte('shift_date', threeDaysAgo)
      .order('id', { ascending: true })
  );

  if (error) return fail('fetchLiveAttendance', error);

  const liveRecords = (data || []).filter((record) =>
    parseSessions(record?.session_logs_data).some(isOpenSessionEntry)
  );
  return { data: liveRecords, error: null };
}

/** Admin force checkout (11-hour auto-fallback cap) + best-effort "Logout Not Done" remark task. */
export async function adminForceCheckout(recordId, currentSessions) {
  const openSession = currentSessions.find(isOpenSessionEntry);
  const forcedLogoutTimeIso = openSession?.login_time
    ? new Date(Math.min(new Date(openSession.login_time).getTime() + 11 * 60 * 60 * 1000, Date.now())).toISOString()
    : new Date().toISOString();
  const forceNote = { note: 'Forced by admin (auto 11-hour fallback)' };

  const updatedSessions = currentSessions.map((s) =>
    isOpenSessionEntry(s) ? { ...s, logout_time: forcedLogoutTimeIso, logout_geolocation: forceNote } : s
  );

  const { data, error } = await supabase
    .from('daily_attendances')
    .update({
      logout_time: forcedLogoutTimeIso,
      logout_geolocation: forceNote,
      session_logs_data: updatedSessions,
      updated_at: new Date().toISOString(),
    })
    .eq('id', recordId)
    .select('employee_id, shift_date')
    .single();

  if (error) return fail('adminForceCheckout', error);

  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData?.user) {
    console.warn('[attendanceService] adminForceCheckout: could not create remark — auth user not found:', authError);
    return { data, error: null };
  }

  const timeStr = new Date(forcedLogoutTimeIso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  // tasks.assigned_to references public.employees(id), NOT user_profiles.id
  const { error: insertError } = await supabase.from('tasks').insert({
    text: 'Logout Not Done',
    description: `You have missed logging out from your shift on ${data.shift_date}, ${timeStr}. Please ensure you Login/Logout on time.`,
    vertical_id: 'EMPLOYEES',
    stage_id: 'BACKLOG',
    priority: 'Low',
    assigned_to: data.employee_id,
    created_by: authData.user.id,
    task_board: ['Employees'],
    metadata: { type: 'force_end_remark' },
  });

  if (insertError) {
    console.warn('[attendanceService] adminForceCheckout: remark task insert failed:', insertError);
  }
  return { data, error: null };
}

/** Checks if previous shift day is unmarked (respects 05:00 AM IST night-shift boundary server-side). */
export async function getUnmarkedPreviousShiftDay() {
  const { data, error } = await supabase.rpc('rpc_get_unmarked_previous_shift_day');
  if (error) return fail('getUnmarkedPreviousShiftDay', error);
  return { data: data || null, error: null };
}

/** Claims previous shift day as Week-Off (auto-saves non-consecutive; escalates consecutive to Task Board). */
export async function claimYesterdayWeekOff(targetDate) {
  const { data, error } = await supabase.rpc('rpc_claim_yesterday_weekoff', {
    p_target_date: targetDate,
  });
  if (error) return fail('claimYesterdayWeekOff', error);
  return { data: data || null, error: null };
}
