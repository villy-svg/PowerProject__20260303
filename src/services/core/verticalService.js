/**
 * Vertical Service
 * Handles fetching dynamic vertical configurations from the backend.
 *
 * Canonical location: src/services/core/verticalService.js
 */
import { supabase } from './supabaseClient';
import { isVerticalForceLocked } from '../../constants/verticals';

/**
 * Applies frontend lock overrides to a vertical payload (fresh or cached)
 * so UI-locked verticals remain locked regardless of DB or localStorage state.
 */
const applyLockOverrides = (result) => {
  if (!result || !Array.isArray(result.list)) return result;

  const list = result.list.map(v => ({
    ...v,
    locked: !!v.locked || isVerticalForceLocked(v.id),
  }));

  const map = {};
  list.forEach(v => {
    const existing = result.map?.[v.id] || {};
    map[v.id] = {
      ...existing,
      ...v,
      locked: !!v.locked,
    };
  });

  return { list, map };
};

const VERTICALS_CACHE_KEY = 'power_project_cache_verticals';
const VERTICALS_CACHE_TS_KEY = 'power_project_cache_verticals_ts';
export const VERTICALS_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export const verticalService = {
  /**
   * Synchronously reads cached vertical configurations from localStorage
   * with frontend lock overrides applied, enabling non-blocking app boot.
   * Returns null if no valid cache exists.
   */
  getCachedVerticals() {
    try {
      const cached = localStorage.getItem(VERTICALS_CACHE_KEY);
      if (!cached) return null;
      const parsed = JSON.parse(cached);
      if (!parsed || !Array.isArray(parsed.list) || parsed.list.length === 0) return null;
      return applyLockOverrides(parsed);
    } catch (err) {
      console.warn('[verticalService] Failed to parse cached verticals:', err);
      return null;
    }
  },

  /**
   * Returns true if cached verticals exist and are within the 6-hour TTL.
   */
  isCacheFresh(ttlMs = VERTICALS_CACHE_TTL_MS) {
    try {
      const ts = parseInt(localStorage.getItem(VERTICALS_CACHE_TS_KEY) || '0', 10);
      if (!ts) return false;
      return (Date.now() - ts) < ttlMs && !!this.getCachedVerticals();
    } catch {
      return false;
    }
  },

  /**
   * Fetches all verticals from the database.
   * Sorts by display_order to ensure consistent sidebar rendering.
   */
  async getVerticals() {
    try {
      // -------------------------------------------------------------------------
      // OFFLINE BYPASS: Immediate cache retrieval
      // -------------------------------------------------------------------------
      if (import.meta.env.DEV && import.meta.env.VITE_OFFLINE_BYPASS === 'true') {
        const cached = localStorage.getItem('power_project_cache_verticals');
        if (cached) {
          console.warn('PowerProject: Using cached vertical configurations.');
          return applyLockOverrides(JSON.parse(cached));
        }
      }

      const { data, error } = await supabase
        .from('verticals')
        .select('*')
        .order('order', { ascending: true });

      if (error) throw error;

      // Convert array to a lookup object indexed by ID (matches frontend VERTICALS constant)
      const verticalMap = {};
      (data || []).forEach(v => {
        const isLocked = !!v.locked || isVerticalForceLocked(v.id);
        verticalMap[v.id] = {
          id: v.id,
          label: v.label,
          locked: isLocked,
          order: v.order
        };
      });

      const result = {
        list: (data || []).map(v => ({
          id: v.id,
          label: v.label,
          locked: !!v.locked || isVerticalForceLocked(v.id)
        })),
        map: verticalMap
      };

      // -------------------------------------------------------------------------
      // CACHE PERSISTENCE: Save for offline use & 6-hour TTL boot skip
      // -------------------------------------------------------------------------
      localStorage.setItem(VERTICALS_CACHE_KEY, JSON.stringify(result));
      localStorage.setItem(VERTICALS_CACHE_TS_KEY, String(Date.now()));

      return result;
    } catch (err) {
      console.error('VerticalService Error:', err);
      // Fallback to cache on any error if we have it
      const cached = localStorage.getItem('power_project_cache_verticals');
      if (cached) return applyLockOverrides(JSON.parse(cached));
      throw err;
    }
  }
};
