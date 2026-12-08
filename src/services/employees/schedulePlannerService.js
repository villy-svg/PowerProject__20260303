/**
 * schedulePlannerService.js
 *
 * Repository layer for fetching approved schedule entries from the
 * `vw_latest_approved_schedules` view for the Manager Attendance Board.
 *
 * Skill compliance:
 *   development-best-practices §10 (Zero raw fetching in components)
 *   database-migration-policy §5   (No direct schema changes — use migrations)
 */

import { supabase } from '../core/supabaseClient';

// ---------------------------------------------------------------------------
// MANAGER BOARD: Fetch Approved Schedules for a Date Range
//
// Queries the optimized Postgres View which automatically filters
// overlapping plans and returns only the single most recently approved
// entry per employee per date.
//
// @param {string} startDate - 'YYYY-MM-DD'
// @param {string} endDate   - 'YYYY-MM-DD'
// @returns {Promise<{ data: Array, error: object|null }>}
// ---------------------------------------------------------------------------
export async function fetchApprovedSchedulesForDateRange(startDate, endDate) {
  const { data, error } = await supabase
    .from('vw_latest_approved_schedules')
    .select('*')
    .gte('shift_date', startDate)
    .lte('shift_date', endDate);

  if (error) {
    console.error('[schedulePlannerService] fetchApprovedSchedules error:', error);
    return { data: null, error };
  }

  return { data: data || [], error: null };
}
