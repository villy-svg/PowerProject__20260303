import { supabase } from './supabaseClient';
import { isOfflineBypassEnv } from './offlineSnapshotService';
import {
  getOfflineEmployeeRoles,
  setOfflineEmployeeRoles,
} from '../auth/userManagementOfflineStore';

const makeLocalId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `offline-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const sortRows = (rows, orderBy, ascending) => {
  if (!orderBy) return rows;
  return [...rows].sort((a, b) => {
    const cmp = String(a?.[orderBy] ?? '').localeCompare(String(b?.[orderBy] ?? ''));
    return ascending ? cmp : -cmp;
  });
};

/**
 * Generic CRUD service for lookup/configuration tables
 * (e.g. employee_roles, departments, hub_functions).
 */
export const lookupCrudService = {
  async list(table, { select = '*', orderBy = 'name', ascending = true } = {}) {
    if (isOfflineBypassEnv() && table === 'employee_roles') {
      return sortRows(getOfflineEmployeeRoles(), orderBy, ascending);
    }

    let query = supabase.from(table).select(select);
    if (orderBy) {
      query = query.order(orderBy, { ascending });
    }
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  },

  async save(table, payload, id = null) {
    const record = {
      ...payload,
      updated_at: new Date().toISOString(),
    };

    if (isOfflineBypassEnv() && table === 'employee_roles') {
      const current = getOfflineEmployeeRoles();
      const next = id
        ? current.map((r) => (r.id === id ? { ...r, ...record } : r))
        : [...current, { id: makeLocalId(), ...record }];
      setOfflineEmployeeRoles(next);
      return;
    }

    const { error } = id
      ? await supabase.from(table).update(record).eq('id', id)
      : await supabase.from(table).insert([record]);

    if (error) throw error;
  },

  async remove(table, id) {
    if (isOfflineBypassEnv() && table === 'employee_roles') {
      setOfflineEmployeeRoles(getOfflineEmployeeRoles().filter((r) => r.id !== id));
      return;
    }

    const { error } = await supabase.from(table).delete().eq('id', id);
    if (error) throw error;
  },

  async upsert(table, records, { onConflict = 'id' } = {}) {
    if (isOfflineBypassEnv() && table === 'employee_roles') {
      const byKey = new Map(getOfflineEmployeeRoles().map((r) => [r[onConflict], r]));
      records.forEach((rec) => {
        const key = rec[onConflict] || makeLocalId();
        byKey.set(key, { ...(byKey.get(key) || {}), ...rec, id: rec.id || key });
      });
      setOfflineEmployeeRoles(Array.from(byKey.values()));
      return;
    }

    const { error } = await supabase
      .from(table)
      .upsert(records, { onConflict });

    if (error) throw error;
  },
};
