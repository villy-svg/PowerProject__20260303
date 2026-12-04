/**
 * useLiveAttendance.js
 *
 * State management hook for the Live Attendance tab.
 * Polls for active sessions every 10 minutes, groups them by hub,
 * and computes live hours worked + overtime flag for each employee.
 *
 * Skill compliance:
 *   development-best-practices §2 (Isolated business logic)
 *   development-best-practices §3 (try/catch on all async, empty states)
 *   development-best-practices §11 (Local state only — not global context)
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { fetchLiveAttendance, isOpenSessionEntry } from '../services/employees/attendanceService';

// ---------------------------------------------------------------------------
// Standard shift length (hours) — raises overtime flag when exceeded
// ---------------------------------------------------------------------------
const STANDARD_SHIFT_HOURS = 11;

// ---------------------------------------------------------------------------
// Poll interval: 10 minutes (600000 ms)
// Android 8 (Chrome 64 WebView) fix: use plain integer — numeric separators
// (600_000) are ES2021 and unsupported on Android 8 WebView, causing a crash.
// ---------------------------------------------------------------------------
const POLL_INTERVAL_MS = 600000;

// ---------------------------------------------------------------------------
// Utility: Compute hours worked from a login_time ISO string to now.
// Returns a decimal (e.g. 1.5 = 1h 30m).
// ---------------------------------------------------------------------------
function computeHoursWorked(loginTimeIso) {
  if (!loginTimeIso) return 0;
  const loginMs = new Date(loginTimeIso).getTime();
  const nowMs = Date.now();
  const diffMs = nowMs - loginMs;
  if (diffMs < 0) return 0;
  return diffMs / (1000 * 60 * 60);
}

// ---------------------------------------------------------------------------
// Utility: Group raw attendance records by hub
// Returns: Array of { hub: { id, name, hub_code }, sessions: [...] }
// Each session: { employeeId, empCode, fullName, loginTime, hoursWorked, isOvertime }
// ---------------------------------------------------------------------------
function groupByHub(records, allHubsMap) {
  const hubMap = new Map(); // hub_id → { hub, sessions }

  records.forEach(record => {
    let sessions = record?.session_logs_data || [];
    if (typeof sessions === 'string') {
      try { sessions = JSON.parse(sessions); } catch(e) { sessions = []; }
    }

    // Get the open session (handles both null and Capacitor Android "null" string)
    const openSession = Array.isArray(sessions) ? sessions.find(isOpenSessionEntry) : null;
    if (!openSession) return; // Already checked out — skip

    // Use the session's hub_id (selected in UI), OR fallback to generic
    const sessionHubId = openSession.hub_id;
    const hub = allHubsMap.get(sessionHubId) || { 
      id: sessionHubId || 'unassigned-hub', 
      name: 'Other / Floating', 
      hub_code: 'UNASSIGNED' 
    };

    const loginTime = openSession.login_time || record.first_login_time;
    const hoursWorked = computeHoursWorked(loginTime);

    const entry = {
      recordId:    record.id,
      employeeId:  record.employee_id,
      empCode:     record.employees?.emp_code || '—',
      fullName:    record.employees?.full_name || 'Unknown',
      phone:       record.employees?.phone || null,
      shiftType:   record.shift_type,
      loginTime,
      hoursWorked,
      isOvertime:  hoursWorked >= STANDARD_SHIFT_HOURS,
      sessions:    sessions,
    };

    if (!hubMap.has(hub.id)) {
      hubMap.set(hub.id, { hub, sessions: [] });
    }
    hubMap.get(hub.id).sessions.push(entry);
  });

  // Sort sessions within each hub alphabetically by name
  const hubGroups = Array.from(hubMap.values());
  hubGroups.forEach(group => {
    group.sessions.sort((a, b) => a.fullName.localeCompare(b.fullName));
  });

  // Sort hubs alphabetically by hub name
  hubGroups.sort((a, b) => a.hub.name.localeCompare(b.hub.name));

  return hubGroups;
}

export function useLiveAttendance() {
  const [hubGroups, setHubGroups] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [lastRefresh, setLastRefresh] = useState(null);
  const pollTimerRef = useRef(null);
  const isMountedRef = useRef(true);
  // Cache static hubs lookup map across polls to avoid redundant hubs queries
  const hubsMapRef = useRef(null);

  // ---------------------------------------------------------------------------
  // Fetch and process live attendance data
  // ---------------------------------------------------------------------------
  const refresh = useCallback(async () => {
    if (!isMountedRef.current) return;
    setError(null);
    try {
      const needsHubs = !hubsMapRef.current;
      let attendanceRes;
      let hubsRes = null;

      if (needsHubs) {
        const { supabase } = await import('../services/core/supabaseClient');
        [attendanceRes, hubsRes] = await Promise.all([
          fetchLiveAttendance(),
          supabase.from('hubs').select('id, name, hub_code'),
        ]);
      } else {
        attendanceRes = await fetchLiveAttendance();
      }

      if (!isMountedRef.current) return;
      if (attendanceRes.error) throw attendanceRes.error;
      if (hubsRes?.error) throw hubsRes.error;

      if (needsHubs) {
        const loadedMap = new Map();
        (hubsRes?.data || []).forEach(h => loadedMap.set(h.id, h));
        hubsMapRef.current = loadedMap;
      }

      const grouped = groupByHub(attendanceRes.data || [], hubsMapRef.current || new Map());
      setHubGroups(grouped);
      setLastRefresh(new Date());
    } catch (err) {
      if (!isMountedRef.current) return;
      console.error('[useLiveAttendance] refresh error:', err);
      setError(err?.message || 'Failed to load live attendance data.');
    } finally {
      if (isMountedRef.current) setIsLoading(false);
    }
  }, []);

  // ---------------------------------------------------------------------------
  // On mount: initial fetch + set up poll every 10 minutes (paused when tab is hidden)
  // ---------------------------------------------------------------------------
  useEffect(() => {
    isMountedRef.current = true;
    refresh();

    const startPolling = () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      pollTimerRef.current = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
          refresh();
        }
      }, POLL_INTERVAL_MS);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    };

    startPolling();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      isMountedRef.current = false;
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [refresh]);

  // ---------------------------------------------------------------------------
  // Derived: total count of currently logged-in employees
  // ---------------------------------------------------------------------------
  const totalActive = hubGroups.reduce((sum, g) => sum + g.sessions.length, 0);

  return {
    hubGroups,
    totalActive,
    isLoading,
    error,
    lastRefresh,
    refresh,
    STANDARD_SHIFT_HOURS,
  };
}
