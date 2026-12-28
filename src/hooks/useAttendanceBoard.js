// @prod-critical
/**
 * useAttendanceBoard.js
 * State hook for the Manager's Attendance Board (date range, employee scoping, grid cell merge).
 */

import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  fetchAttendanceForDateRange,
  fetchAllEmployeesForAttendanceSearch,
  fetchAllHubsLookup,
} from '../services/employees/attendanceService';
import { fetchApprovedSchedulesForDateRange } from '../services/employees/schedulePlannerService';
import { fetchPendingRequests } from '../services/employees/editRequestService';
import {
  buildDateRange,
  getDefaultWeekRange,
  getTodayISTString,
} from '../verticals/Employees/attendance/utils/attendanceDateUtils';
import { getMinLevel } from '../constants/roles';

const PAGE_SIZE = 50;

/**
 * Resolves RBAC-only employee query filters for the Attendance Board (seniority threshold removed):
 * - Global non-viewer roles & effective Attendance Board admin/editor see all active employees.
 * - Effective Attendance Board viewer/none & master_viewer are restricted to self-only (matches RLS).
 * - Effective Attendance Board contributor managers see their downward reporting tree (fallback: self-only).
 */
export function resolveAttendanceEmployeeFilters(user) {
  if (!user) return { skip: true, filters: {} };

  const roleId = user?.roleId || '';
  const empPerm = user?.verticalPermissions?.['EMPLOYEES'];
  const empVerticalLevel = empPerm?.level || 'none';
  const rawFeatLevel = empPerm?.features?.['canAccessEmployeeAttendanceBoard'];
  const effectiveLevel = rawFeatLevel !== undefined && rawFeatLevel !== null
    ? getMinLevel(empVerticalLevel, rawFeatLevel)
    : empVerticalLevel;

  const isMasterNonViewer = roleId.startsWith('master_') && roleId !== 'master_viewer';
  const isViewer =
    roleId === 'master_viewer' ||
    (!isMasterNonViewer && (effectiveLevel === 'viewer' || effectiveLevel === 'none'));
  const hasOrgWideScope =
    isMasterNonViewer || effectiveLevel === 'admin' || effectiveLevel === 'editor';

  if (isViewer) {
    return user?.employeeId
      ? { skip: false, filters: { employeeId: user.employeeId } }
      : { skip: true, filters: {} };
  }
  if (hasOrgWideScope) {
    return { skip: false, filters: {} };
  }

  const treeIds = Array.isArray(user?.reporteeEmployeeIds)
    ? user.reporteeEmployeeIds.filter(Boolean)
    : [];
  if (treeIds.length > 0) return { skip: false, filters: { employeeIds: treeIds } };
  if (user?.employeeId) return { skip: false, filters: { employeeId: user.employeeId } };
  return { skip: true, filters: {} };
}

/**
 * Pure cell-resolution rule for Attendance Board:
 *   1) Actual live daily_attendances record always wins.
 *   2) Approved schedule fallback:
 *      - 'week-off' & 'leave' render in normal UI (never marked is_planned_shift).
 *      - 'present' (Day/Night) renders in faded planned UI (is_planned_shift: true) ONLY for
 *        today & future dates (date >= todayStr in IST), so past missed shifts stay unmarked ('null').
 *   3) Otherwise returns an unmarked ('null') shell.
 */
export function resolveBoardCellData({
  employeeId,
  date,
  live = null,
  scheduled = null,
  hasPendingFromQueue = false,
  defaultStatus = null,
  todayStr = getTodayISTString(),
}) {
  if (
    live &&
    (live.first_login_time ||
      live.attendance_status !== 'absent' ||
      live.marked_source ||
      live.marked_by ||
      live.approved_by)
  ) {
    return hasPendingFromQueue && !live.has_pending_edit
      ? { ...live, has_pending_edit: true }
      : live;
  }

  if (
    scheduled &&
    (scheduled.attendance_status === 'week-off' || scheduled.attendance_status === 'leave')
  ) {
    return {
      employee_id: employeeId,
      shift_date: date,
      attendance_status: scheduled.attendance_status,
      hub_id: scheduled.hub_id,
      is_scheduled_only: true,
      has_pending_edit: hasPendingFromQueue,
    };
  }

  const normalizedDate = date ? String(date).slice(0, 10) : '';
  const normalizedToday = todayStr ? String(todayStr).slice(0, 10) : '';
  if (
    scheduled &&
    scheduled.attendance_status === 'present' &&
    normalizedDate &&
    normalizedToday &&
    normalizedDate >= normalizedToday
  ) {
    return {
      employee_id: employeeId,
      shift_date: date,
      attendance_status: 'present',
      shift_type: scheduled.shift_type || 'day',
      hub_id: scheduled.hub_id || null,
      shift_meta: scheduled.shift_meta || null,
      is_scheduled_only: true,
      is_planned_shift: true,
      has_pending_edit: hasPendingFromQueue,
    };
  }

  return {
    employee_id: employeeId,
    shift_date: date,
    attendance_status: defaultStatus || 'null',
    has_pending_edit: hasPendingFromQueue,
  };
}

export function useAttendanceBoard(user, defaultStatus = null) {
  const { startDate: defaultStart, endDate: defaultEnd } = getDefaultWeekRange();

  const [startDate, setStartDate] = useState(defaultStart);
  const [endDate, setEndDate] = useState(defaultEnd);
  const [page, setPage] = useState(1);

  const [allEmployees, setAllEmployees] = useState([]);
  const [hubsLookup, setHubsLookup] = useState([]);
  const [attendanceRecords, setAttendanceRecords] = useState([]);
  const [scheduledRecords, setScheduledRecords] = useState([]);
  const [pendingRequests, setPendingRequests] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);

  const hubMap = useMemo(() => {
    const map = new Map();
    (hubsLookup || []).forEach((h) => {
      if (h?.id) map.set(String(h.id), h);
    });
    return map;
  }, [hubsLookup]);

  const dateRange = useMemo(() => buildDateRange(startDate, endDate), [startDate, endDate]);

  // Client-side slice avoids redundant paginated DB queries
  const employees = useMemo(() => {
    const startIdx = (page - 1) * PAGE_SIZE;
    return allEmployees.slice(startIdx, startIdx + PAGE_SIZE);
  }, [allEmployees, page]);

  const hasMore = page * PAGE_SIZE < allEmployees.length;

  const loadEmployees = useCallback(async () => {
    const { skip, filters } = resolveAttendanceEmployeeFilters(user);
    if (skip) {
      if (user) setAllEmployees([]);
      return;
    }

    const [empRes, hubsRes] = await Promise.all([
      fetchAllEmployeesForAttendanceSearch(filters),
      fetchAllHubsLookup(),
    ]);
    if (empRes.error) throw empRes.error;
    setAllEmployees(empRes.data || []);
    // Hubs lookup failure is non-fatal — board still renders without non-native badges
    if (!hubsRes.error) setHubsLookup(hubsRes.data || []);
  }, [user]);

  useEffect(() => {
    let isCancelled = false;
    loadEmployees().catch((err) => {
      if (!isCancelled) {
        console.error('[useAttendanceBoard] loadEmployees error:', err);
        setError(err?.message || 'Failed to load employees.');
      }
    });
    return () => { isCancelled = true; };
  }, [loadEmployees]);

  const fetchBoardData = useCallback(async () => {
    if (!startDate || !endDate) return;
    setIsLoading(true);
    setError(null);

    try {
      const [attendanceResult, pendingResult, schedulesResult] = await Promise.all([
        fetchAttendanceForDateRange(startDate, endDate),
        fetchPendingRequests(),
        fetchApprovedSchedulesForDateRange(startDate, endDate),
      ]);

      if (attendanceResult.error) throw attendanceResult.error;
      if (schedulesResult.error) throw schedulesResult.error;
      // Non-fatal: non-editors may lack access to pending requests
      if (pendingResult.error) {
        console.warn('[useAttendanceBoard] Could not fetch pending requests:', pendingResult.error);
      }

      setAttendanceRecords(attendanceResult.data || []);
      setScheduledRecords(schedulesResult.data || []);
      setPendingRequests(pendingResult.data || []);
    } catch (err) {
      console.error('[useAttendanceBoard] fetchBoardData error:', err);
      setError(err?.message || 'Failed to load attendance board data.');
    } finally {
      setIsLoading(false);
    }
  }, [startDate, endDate]);

  useEffect(() => {
    fetchBoardData();
  }, [fetchBoardData]);

  const liveMap = useMemo(() => {
    const map = {};
    attendanceRecords.forEach((record) => {
      map[`${record.employee_id}_${record.shift_date}`] = record;
    });
    return map;
  }, [attendanceRecords]);

  const scheduleMap = useMemo(() => {
    const map = {};
    scheduledRecords.forEach((record) => {
      const key = `${record.employee_id}_${record.shift_date}`;
      // Query orders by updated_at DESC — first encountered is most recently approved
      if (!map[key]) map[key] = record;
    });
    return map;
  }, [scheduledRecords]);

  const pendingMap = useMemo(() => {
    const map = {};
    (pendingRequests || []).forEach((req) => {
      const empId = req?.employee_id || req?.employees?.id;
      if (empId && req?.shift_date) {
        map[`${empId}_${req.shift_date}`] = req;
      }
    });
    return map;
  }, [pendingRequests]);

  const todayStr = useMemo(() => getTodayISTString(), []);

  // Priority: 1. valid live record (incl. manually marked/approved absent) →
  //           2. approved WO/Leave (normal) or today/future planned D/N (faded) → 3. default shell
  // Merges pendingRequests so future dates without a daily_attendances row still display has_pending_edit.
  const getCellData = useCallback((employeeId, date) => {
    const key = `${employeeId}_${date}`;
    return resolveBoardCellData({
      employeeId,
      date,
      live: liveMap[key],
      scheduled: scheduleMap[key],
      hasPendingFromQueue: Boolean(pendingMap[key]),
      defaultStatus,
      todayStr,
    });
  }, [liveMap, scheduleMap, pendingMap, defaultStatus, todayStr]);

  return {
    employees,
    allEmployees,
    hubMap,
    dateRange,
    pendingRequests,
    pendingMap,
    page,
    setPage,
    hasMore,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    isLoading,
    error,
    refreshBoard: fetchBoardData,
    getCellData,
  };
}
