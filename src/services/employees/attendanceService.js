/**
 * attendanceService.js
 *
 * Repository layer for all attendance-related data access.
 * NO React component should call supabase.from('daily_attendances') directly.
 * All Supabase calls for attendance live here.
 *
 * Skill compliance:
 *   development-best-practices §10 (Zero raw fetching in components)
 *   development-best-practices §6 (Strict equality, camelCase/snake_case matching)
 *   safe-code-modification §1C (Documentation for all logic blocks)
 */

import { supabase } from '../core/supabaseClient';
import { fetchEmployeeStatusDefinitions } from './employeeStatusService';
import { toISTDateString } from '../../verticals/Employees/attendance/utils/attendanceDateUtils';
import { parseSessionLogs as parseSessions } from '../../verticals/Employees/attendance/utils/attendanceDistanceUtils';

const PAGE_SIZE = 1000;

/**
 * Paginates a PostgREST query in chunks of 1,000 rows to prevent silent truncation
 * when employee count × date range exceeds PostgREST's default 1,000-row cap.
 */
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

// ---------------------------------------------------------------------------
// Utility: Detect open (unchecked-out) session entry.
// Capacitor Android native HTTP can deserialize JSONB null as the string "null".
// ---------------------------------------------------------------------------
export function isOpenSessionEntry(session) {
  return session?.logout_time === null || session?.logout_time === 'null';
}

// ---------------------------------------------------------------------------
// MANAGER BOARD: Fetch attendance records for a date range
//
// Joins with attendance_edit_requests to include a `has_pending_edit` flag
// per record so the UI can render the ⚠️ indicator on grid cells.
//
// @param {string} startDate - 'YYYY-MM-DD'
// @param {string} endDate   - 'YYYY-MM-DD'
// @returns {Promise<{ data: Array, error: object|null }>}
// ---------------------------------------------------------------------------
export async function fetchAttendanceForDateRange(startDate, endDate) {
  // Selects session_logs_data only to extract lightweight worked_hub_ids[],
  // then omits the raw geolocation JSONB from returned records to keep React state lean.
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

  if (error) {
    console.error('[attendanceService] fetchAttendanceForDateRange error:', error);
    return { data: null, error };
  }

  // Annotate each record with `has_pending_edit` and deduplicated `worked_hub_ids`
  const annotated = (data || []).map((record) => {
    const { session_logs_data: rawSessions, ...rest } = record;
    const sessions = parseSessions(rawSessions);

    const seenHubs = new Set();
    const workedHubIds = [];
    sessions.forEach((s) => {
      if (s?.hub_id) {
        const idStr = String(s.hub_id);
        if (!seenHubs.has(idStr)) {
          seenHubs.add(idStr);
          workedHubIds.push(idStr);
        }
      }
    });

    return {
      ...rest,
      worked_hub_ids: workedHubIds,
      has_pending_edit: (record.attendance_edit_requests || []).some(
        (req) => req.request_status === 'pending'
      ),
    };
  });

  return { data: annotated, error: null };
}

// ---------------------------------------------------------------------------
// MANAGER BOARD EXPORT: On-demand geolocation & session logs for Excel export
//
// Fetched strictly when a user confirms an attendance download so normal board
// browsing stays lightweight without carrying raw GPS JSONB in React state.
//
// @param {string} startDate - 'YYYY-MM-DD'
// @param {string} endDate   - 'YYYY-MM-DD'
// @param {Array<string>} [employeeIds] - Optional subset filter (e.g. hub/search)
// @returns {Promise<{ data: Map<string, object>|null, error: object|null }>}
// ---------------------------------------------------------------------------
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

    // Avoid oversized URL query strings when exporting org-wide (>200 employees); RLS scopes anyway
    if (safeIds && safeIds.length <= 150) {
      query = query.in('employee_id', safeIds);
    }

    return query;
  });

  if (error) {
    console.error('[attendanceService] fetchAttendanceGeoForDateRange error:', error);
    return { data: null, error };
  }

  const geoMap = new Map();
  (data || []).forEach((row) => {
    geoMap.set(`${row.employee_id}_${row.shift_date}`, row);
  });

  return { data: geoMap, error: null };
}

// ---------------------------------------------------------------------------
// MANAGER BOARD: Lightweight hubs lookup (id -> hub_code, name, city, lat, lng)
// Used to resolve non-native / multi-hub shift badges and compute Haversine
// distances from hub during attendance exports.
// ---------------------------------------------------------------------------
export async function fetchAllHubsLookup() {
  const { data, error } = await supabase
    .from('hubs')
    .select('id, name, hub_code, city, lat, lng');

  if (error) {
    console.error('[attendanceService] fetchAllHubsLookup error:', error);
    return { data: null, error };
  }

  return { data: data || [], error: null };
}

// Dead code removed (2026-11-20): fetchEmployeesForAttendance() was superseded by
// fetchAllEmployeesForAttendanceSearch() + client-side pagination in useAttendanceBoard.js.

// ---------------------------------------------------------------------------
// MANAGER BOARD: Fetch all active employees (unpaginated) for board & search
// ---------------------------------------------------------------------------
export async function fetchAllEmployeesForAttendanceSearch(filters = {}) {
  // Resolve attendance-tracked employee statuses dynamically from employee_status_definitions
  const statusDefs = await fetchEmployeeStatusDefinitions();
  const trackedCodes = statusDefs
    .filter((def) => def.tracks_attendance)
    .map((def) => def.code);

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
      departments ( id, name, dept_code )
    `)
    .in('status', trackedCodes.length > 0 ? trackedCodes : ['Active'])
    .order('full_name', { ascending: true });

  if (filters.hubIds && filters.hubIds.length > 0) {
    query = query.in('hub_id', filters.hubIds);
  }

  // Support downward reporting tree scoping (multiple employee IDs) alongside single-employee fallback
  if (Array.isArray(filters.employeeIds) && filters.employeeIds.length > 0) {
    query = query.in('id', filters.employeeIds);
  } else if (filters.employeeId) {
    query = query.eq('id', filters.employeeId);
  }

  const { data, error } = await query;

  if (error) {
    console.error('[attendanceService] fetchAllEmployeesForAttendanceSearch error:', error);
    return { data: null, error };
  }

  return { data: data || [], error: null };
}

// ---------------------------------------------------------------------------
// EMPLOYEE SELF-SERVICE: Check In (Start Shift)
//
// Calls the `rpc_employee_checkin` database function (SECURITY DEFINER).
// This allows employees without 'editor' RLS access to create their record.
//
// @param {object} params
//   @param {string} params.shiftType     - 'day' | 'night'
//   @param {string} params.hubId         - UUID of selected hub
//   @param {string} params.deviceId      - Device identifier string
//   @param {object} params.geolocation   - { lat, lng, accuracy }
// @returns {Promise<{ data: object|null, error: object|null }>}
// ---------------------------------------------------------------------------
export async function employeeCheckIn({ shiftType, hubId, deviceId, geolocation }) {
  const { data, error } = await supabase.rpc('rpc_employee_checkin', {
    p_shift_type:   shiftType,
    p_hub_id:       hubId,
    p_device_id:    deviceId,
    p_geolocation:  geolocation,
  })
    .select('*, employees ( id, full_name, emp_code, hub_id, hubs ( id, name, hub_code ) )')
    .maybeSingle();

  if (error) {
    console.error('[attendanceService] employeeCheckIn error:', error);
    return { data: null, error };
  }

  return { data, error: null };
}

// ---------------------------------------------------------------------------
// EMPLOYEE SELF-SERVICE: Check Out (End Shift)
//
// @param {object} params
//   @param {string} params.deviceId      - Device identifier string
//   @param {object} params.geolocation   - { lat, lng, accuracy }
// @returns {Promise<{ data: object|null, error: object|null }>}
// ---------------------------------------------------------------------------
export async function employeeCheckOut({ deviceId, geolocation }) {
  const { data, error } = await supabase.rpc('rpc_employee_checkout', {
    p_device_id:    deviceId,
    p_geolocation:  geolocation,
  })
    .select('*, employees ( id, full_name, emp_code, hub_id, hubs ( id, name, hub_code ) )')
    .maybeSingle();

  if (error) {
    console.error('[attendanceService] employeeCheckOut error:', error);
    return { data: null, error };
  }

  return { data, error: null };
}

// ---------------------------------------------------------------------------
// EMPLOYEE SELF-SERVICE: Fetch current day's record for the logged-in employee
//
// Uses two targeted queries rather than a fragile JSONB containment filter:
//
//   Query A: .is('logout_time', null) — finds any open (unchecked-out) shift.
//            This uses the top-level indexed timestamptz column, which
//            rpc_employee_checkout always sets when a shift ends. It is far
//            more reliable than PostgREST .cs JSONB containment on null values.
//
//   Query B: .eq('shift_date', today) — fallback for a shift that was already
//            closed today. Lets the UI show a "you already clocked out" state.
//
// A 3-day window guard on Query A prevents zombie records (left open by error)
// from being surfaced to the employee self-service screen.
//
// @param {string} userId - UUID from auth context
// @returns {Promise<{ data: object|null, error: object|null }>}
// ---------------------------------------------------------------------------
export async function fetchMyTodayAttendance(userId) {
  // toISTDateString() produces YYYY-MM-DD in IST — locale-independent (Android 8 safe).
  const today = toISTDateString(new Date());

  // 3-day safety window — catches night-shift crossover without surfacing stale zombies.
  const threeDaysAgoMs = Date.now() - (3 * 24 * 60 * 60 * 1000);
  const threeDaysAgo = toISTDateString(new Date(threeDaysAgoMs));

  // -------------------------------------------------------------------------
  // Step 1: Resolve the caller's employee_id from their profile.
  // -------------------------------------------------------------------------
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

  if (profileError) {
    console.error('[attendanceService] fetchMyTodayAttendance profile lookup error:', profileError);
    return { data: null, error: profileError };
  }

  // No employee linked to this user account — treat as "no record" cleanly.
  if (!profile?.employee_id) return { data: null, error: null };

  // -------------------------------------------------------------------------
  // Shared select columns for both queries below.
  // -------------------------------------------------------------------------
  const SHARED_SELECT = `
    id,
    shift_date,
    attendance_status,
    shift_type,
    first_login_time,
    logout_time,
    session_logs_data,
    employees ( id, full_name, emp_code, hub_id, hubs ( id, name, hub_code ) )
  `;

  // -------------------------------------------------------------------------
  // Fetch last 3 days of records (usually 3-4 rows max).
  // This is highly robust: it avoids PostgREST JSONB encoding quirks,
  // and completely ignores the top-level `logout_time` column which could
  // be out of sync. If the session logs say it's open, it's open.
  // -------------------------------------------------------------------------
  const { data: recentRecords, error: recentError } = await supabase
    .from('daily_attendances')
    .select(SHARED_SELECT)
    .eq('employee_id', profile.employee_id)
    .gte('shift_date', threeDaysAgo)
    .order('shift_date', { ascending: false });

  if (recentError) {
    console.error('[attendanceService] fetchMyTodayAttendance error:', recentError);
    return { data: null, error: recentError };
  }

  if (!recentRecords || recentRecords.length === 0) {
    return { data: null, error: null };
  }

  // 1. Prioritize ANY record in the last 3 days that has an open session
  const openRecord = recentRecords.find(record =>
    parseSessions(record.session_logs_data).some(isOpenSessionEntry)
  );

  if (openRecord) {
    openRecord.session_logs_data = parseSessions(openRecord.session_logs_data);
    return { data: openRecord, error: null };
  }

  // 2. Fallback to today's completed record (if it exists)
  const todayRecord = recentRecords.find(r => r.shift_date === today);
  if (todayRecord) {
    todayRecord.session_logs_data = parseSessions(todayRecord.session_logs_data);
    return { data: todayRecord, error: null };
  }

  // 3. No open shift, and no shift today
  return { data: null, error: null };
}


// ---------------------------------------------------------------------------
// LIVE ATTENDANCE TAB: Fetch all employees with an active (open) session today
//
// An active session is one where the session_logs_data array contains an entry
// with logout_time === null. We fetch today's records with session data and
// filter out hubs coded 'ALL' or 'MULTI' (aggregate hubs).
//
// Returns raw records; the hook (useLiveAttendance) does the grouping.
//
// @returns {Promise<{ data: Array, error: object|null }>}
// ---------------------------------------------------------------------------
export async function fetchLiveAttendance() {
  // Look back 3 days. This ensures we catch night-shift workers and extreme
  // overtime cases (or sessions left open by mistake) which will be flagged
  // on the frontend. The JS-side filter ensures we only show records with an
  // open session.
  // NOTE: Stale session cleanup (>3 days old) is handled by pg_cron
  // (`auto_checkout_stale_sessions_cron`) instead of per-client polling.
  const today = new Date();
  const threeDaysAgoMs = today.getTime() - (3 * 24 * 60 * 60 * 1000);
  // toISTDateString() is locale-independent — safe on Android 8 Chrome 64 WebView.
  const threeDaysAgo = toISTDateString(new Date(threeDaysAgoMs));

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
      // Include the last 3 days to safely catch old unclosed sessions
      .gte('shift_date', threeDaysAgo)
      .order('id', { ascending: true })
  );

  if (error) {
    console.error('[attendanceService] fetchLiveAttendance error:', error);
    return { data: null, error };
  }

  const liveRecords = (data || []).filter(record =>
    parseSessions(record?.session_logs_data).some(isOpenSessionEntry)
  );

  return { data: liveRecords, error: null };
}

// ---------------------------------------------------------------------------
// LIVE ATTENDANCE TAB: Admin Force Checkout
//
// Closes the open session and the main shift record for an employee.
// Requires admin privileges (enforced by RLS UPDATE policy).
// ---------------------------------------------------------------------------
export async function adminForceCheckout(recordId, currentSessions) {
  // Find the open session to calculate the 11-hour auto-fallback
  const openSession = currentSessions.find(isOpenSessionEntry);
  
  let forcedLogoutTimeIso = new Date().toISOString();
  if (openSession && openSession.login_time) {
    const loginTimeMs = new Date(openSession.login_time).getTime();
    const elevenHourCapMs = loginTimeMs + 11 * 60 * 60 * 1000;
    forcedLogoutTimeIso = new Date(Math.min(elevenHourCapMs, Date.now())).toISOString();
  }
  
  // Update the open session(s)
  const updatedSessions = currentSessions.map(s => {
    if (isOpenSessionEntry(s)) {
      return { 
        ...s, 
        logout_time: forcedLogoutTimeIso, 
        logout_geolocation: { note: 'Forced by admin (auto 11-hour fallback)' } 
      };
    }
    return s;
  });

  const { data, error } = await supabase
    .from('daily_attendances')
    .update({
      logout_time: forcedLogoutTimeIso,
      logout_geolocation: { note: 'Forced by admin (auto 11-hour fallback)' },
      session_logs_data: updatedSessions,
      updated_at: new Date().toISOString()
    })
    .eq('id', recordId)
    .select('employee_id, shift_date')
    .single();

  if (error) {
    console.error('[attendanceService] adminForceCheckout error:', error);
    return { data: null, error };
  }

  // Auto-allocate a "Logout Not Done" remark to the employee (best-effort — force checkout already succeeded).
  const { data: authData, error: authError } = await supabase.auth.getUser();

  if (authError || !authData?.user) {
    console.warn('[attendanceService] adminForceCheckout: could not create remark — auth user not found:', authError);
    return { data, error: null };
  }

  const adminId = authData.user.id;
  const shiftDateStr = data.shift_date;
  const timeStr = new Date(forcedLogoutTimeIso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

  // tasks.assigned_to references public.employees(id) (NOT user_profiles.id)
  const { error: insertError } = await supabase.from('tasks').insert({
    text: 'Logout Not Done',
    description: `You have missed logging out from your shift on ${shiftDateStr}, ${timeStr}. Please ensure you Login/Logout on time.`,
    vertical_id: 'EMPLOYEES',
    stage_id: 'BACKLOG',
    priority: 'Low',
    assigned_to: data.employee_id,
    created_by: adminId,
    task_board: ['Employees'],
    metadata: { type: 'force_end_remark' }
  });

  if (insertError) {
    console.warn('[attendanceService] adminForceCheckout: remark task insert failed:', insertError);
  }

  return { data, error: null };
}

// ---------------------------------------------------------------------------
// EMPLOYEE SELF-SERVICE (Phase 2): Check if previous shift day is unmarked
// Respects the 05:00 AM IST night-shift boundary server-side.
// @returns {Promise<{ data: { target_date: string, is_unmarked: boolean, already_escalated: boolean, previous_day_was_weekoff: boolean }|null, error: object|null }>}
// ---------------------------------------------------------------------------
export async function getUnmarkedPreviousShiftDay() {
  const { data, error } = await supabase.rpc('rpc_get_unmarked_previous_shift_day');

  if (error) {
    console.error('[attendanceService] getUnmarkedPreviousShiftDay error:', error);
    return { data: null, error };
  }

  return { data: data || null, error: null };
}

// ---------------------------------------------------------------------------
// EMPLOYEE SELF-SERVICE (Phase 2): Claim previous shift day as Week-Off
// Non-consecutive: auto-saves week-off. Consecutive: escalates to Task Board.
// @param {string} targetDate - YYYY-MM-DD returned by getUnmarkedPreviousShiftDay
// @returns {Promise<{ data: { status: 'marked'|'escalated'|'already_marked', shift_date?: string, task_id?: string }|null, error: object|null }>}
// ---------------------------------------------------------------------------
export async function claimYesterdayWeekOff(targetDate) {
  const { data, error } = await supabase.rpc('rpc_claim_yesterday_weekoff', {
    p_target_date: targetDate,
  });

  if (error) {
    console.error('[attendanceService] claimYesterdayWeekOff error:', error);
    return { data: null, error };
  }

  return { data: data || null, error: null };
}
