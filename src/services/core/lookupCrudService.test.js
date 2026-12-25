import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFrom = vi.fn();
const mockIsOfflineBypassEnv = vi.fn(() => false);

vi.mock('./supabaseClient', () => ({
  supabase: {
    from: (...args) => mockFrom(...args),
  },
}));

vi.mock('./offlineSnapshotService', () => ({
  isOfflineBypassEnv: () => mockIsOfflineBypassEnv(),
}));

import { lookupCrudService } from './lookupCrudService';

describe('lookupCrudService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsOfflineBypassEnv.mockReturnValue(false);
    localStorage.clear();
  });

  it('lists records with default ordering and returns empty array on null data', async () => {
    const order = vi.fn().mockResolvedValue({ data: [{ id: '1', name: 'Admin' }], error: null });
    const select = vi.fn().mockReturnValue({ order });
    mockFrom.mockReturnValue({ select });

    const rows = await lookupCrudService.list('employee_roles');
    expect(mockFrom).toHaveBeenCalledWith('employee_roles');
    expect(select).toHaveBeenCalledWith('*');
    expect(order).toHaveBeenCalledWith('name', { ascending: true });
    expect(rows).toEqual([{ id: '1', name: 'Admin' }]);
  });

  it('lists records without ordering when orderBy is null', async () => {
    const select = vi.fn().mockResolvedValue({ data: null, error: null });
    mockFrom.mockReturnValue({ select });

    const rows = await lookupCrudService.list('departments', { select: 'id, name', orderBy: null });
    expect(select).toHaveBeenCalledWith('id, name');
    expect(rows).toEqual([]);
  });

  it('inserts a new record with updated_at when id is omitted', async () => {
    const insert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ insert });

    await lookupCrudService.save('employee_roles', { name: 'Lead', role_code: 'LD' });
    expect(insert).toHaveBeenCalledTimes(1);
    const [insertedRows] = insert.mock.calls[0];
    expect(insertedRows[0]).toMatchObject({ name: 'Lead', role_code: 'LD' });
    expect(insertedRows[0].updated_at).toBeTruthy();
  });

  it('updates an existing record when id is provided', async () => {
    const eq = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn().mockReturnValue({ eq });
    mockFrom.mockReturnValue({ update });

    await lookupCrudService.save('employee_roles', { name: 'Senior Lead' }, 'role-42');
    expect(update).toHaveBeenCalledTimes(1);
    expect(eq).toHaveBeenCalledWith('id', 'role-42');
  });

  it('deletes a record by id and throws on Supabase error', async () => {
    const eq = vi.fn().mockResolvedValue({ error: new Error('RLS denied') });
    const del = vi.fn().mockReturnValue({ eq });
    mockFrom.mockReturnValue({ delete: del });

    await expect(lookupCrudService.remove('employee_roles', 'role-1')).rejects.toThrow('RLS denied');
  });

  it('upserts records with onConflict option', async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert });

    await lookupCrudService.upsert('hub_functions', [{ name: 'Cleaning' }], { onConflict: 'name' });
    expect(upsert).toHaveBeenCalledWith([{ name: 'Cleaning' }], { onConflict: 'name' });
  });

  it('reads and writes employee_roles locally when offline bypass is active', async () => {
    mockIsOfflineBypassEnv.mockReturnValue(true);

    const initial = await lookupCrudService.list('employee_roles');
    expect(initial.length).toBeGreaterThan(0);
    expect(mockFrom).not.toHaveBeenCalled();

    await lookupCrudService.save('employee_roles', { name: 'Auditor', role_code: 'AUD', seniority_level: 5 });
    const afterCreate = await lookupCrudService.list('employee_roles');
    const created = afterCreate.find((r) => r.role_code === 'AUD');
    expect(created).toBeDefined();

    await lookupCrudService.save('employee_roles', { name: 'Lead Auditor', role_code: 'AUD', seniority_level: 6 }, created.id);
    const afterUpdate = await lookupCrudService.list('employee_roles');
    expect(afterUpdate.find((r) => r.id === created.id).name).toBe('Lead Auditor');

    await lookupCrudService.remove('employee_roles', created.id);
    const afterDelete = await lookupCrudService.list('employee_roles');
    expect(afterDelete.some((r) => r.id === created.id)).toBe(false);
  });
});
