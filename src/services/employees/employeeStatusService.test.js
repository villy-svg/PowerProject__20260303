import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  DEFAULT_EMPLOYEE_STATUS_DEFINITIONS,
  fetchEmployeeStatusDefinitions,
  buildStatusMap,
  getStatusDefinition,
  getStatusBadgeVariant,
  statusTracksAttendance,
  statusCanBeManager,
  statusCanBeTaskAssignee,
  statusIsDefaultVisible,
  getStatusTransitionEffects,
} from './employeeStatusService';

const mockOrder2 = vi.fn();
const mockOrder1 = vi.fn(() => ({ order: mockOrder2 }));
const mockSelect = vi.fn(() => ({ order: mockOrder1 }));
const mockFrom = vi.fn(() => ({ select: mockSelect }));

vi.mock('../core/supabaseClient', () => ({
  supabase: {
    from: (...args) => mockFrom(...args),
  },
}));

describe('employeeStatusService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetches status definitions from Supabase when available', async () => {
    const customDefs = [
      ...DEFAULT_EMPLOYEE_STATUS_DEFINITIONS,
      {
        code: 'Sabbatical',
        label: 'Sabbatical',
        allows_login: false,
        wipes_access_grants: false,
        tracks_attendance: false,
        accrues_leave: false,
        reassigns_reportees: false,
        can_be_manager: false,
        can_be_task_assignee: false,
        badge_variant: 'neutral',
        sort_order: 25,
        is_default_visible: true,
      },
    ];
    mockOrder2.mockResolvedValueOnce({ data: customDefs, error: null });

    const result = await fetchEmployeeStatusDefinitions();
    expect(mockFrom).toHaveBeenCalledWith('employee_status_definitions');
    expect(result).toHaveLength(DEFAULT_EMPLOYEE_STATUS_DEFINITIONS.length + 1);
    expect(result[result.length - 1].code).toBe('Sabbatical');
  });

  it('falls back safely to DEFAULT_EMPLOYEE_STATUS_DEFINITIONS on DB error', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockOrder2.mockResolvedValueOnce({ data: null, error: { message: 'relation does not exist' } });

    const result = await fetchEmployeeStatusDefinitions();
    expect(result).toEqual(DEFAULT_EMPLOYEE_STATUS_DEFINITIONS);
    warnSpy.mockRestore();
  });

  it('resolves On Hold capability flags accurately', () => {
    const map = buildStatusMap(DEFAULT_EMPLOYEE_STATUS_DEFINITIONS);

    expect(getStatusBadgeVariant('Pre-Joining', map)).toBe('neutral');
    expect(getStatusBadgeVariant('Active', map)).toBe('success');
    expect(getStatusBadgeVariant('On Hold', map)).toBe('warning');
    expect(getStatusBadgeVariant('Inactive', map)).toBe('danger');
    expect(getStatusBadgeVariant('UnknownState', map)).toBe('neutral');

    // Pre-Joining: login, attendance, leave, manager & assignee all disabled; visible by default
    expect(getStatusDefinition('Pre-Joining', map).allows_login).toBe(false);
    expect(statusTracksAttendance('Pre-Joining', map)).toBe(false);
    expect(statusCanBeManager('Pre-Joining', map)).toBe(false);
    expect(statusCanBeTaskAssignee('Pre-Joining', map)).toBe(false);
    expect(statusIsDefaultVisible('Pre-Joining', map)).toBe(true);

    // On Hold: login & hierarchy intact, attendance & leave paused
    expect(getStatusDefinition('On Hold', map).allows_login).toBe(true);
    expect(getStatusDefinition('On Hold', map).wipes_access_grants).toBe(false);
    expect(statusTracksAttendance('On Hold', map)).toBe(false);
    expect(statusCanBeManager('On Hold', map)).toBe(true);
    expect(statusCanBeTaskAssignee('On Hold', map)).toBe(true);
    expect(statusIsDefaultVisible('On Hold', map)).toBe(true);

    // Active vs Inactive checks
    expect(statusTracksAttendance('Active', map)).toBe(true);
    expect(statusTracksAttendance('Inactive', map)).toBe(false);
    expect(statusCanBeManager('Inactive', map)).toBe(false);
    expect(statusIsDefaultVisible('Inactive', map)).toBe(false);
  });

  it('describes absolute destination-state effects for any-to-any transitions', () => {
    const map = buildStatusMap(DEFAULT_EMPLOYEE_STATUS_DEFINITIONS);

    const activeToHold = getStatusTransitionEffects('Active', 'On Hold', map).join(' ');
    expect(activeToHold).toContain('Keeps app login');
    expect(activeToHold).toContain('auto-deprioritizes open unmarked attendance tasks');
    expect(activeToHold).toContain('Pauses monthly leave accrual');
    expect(activeToHold).toContain('Keeps reporting hierarchy');

    const holdToInactive = getStatusTransitionEffects('On Hold', 'Inactive', map).join(' ');
    expect(holdToInactive).toContain('Disables app login');
    expect(holdToInactive).toContain('wipes vertical/feature permissions');
    expect(holdToInactive).toContain('Reassigns all direct reportees upward');

    const inactiveToHold = getStatusTransitionEffects('Inactive', 'On Hold', map).join(' ');
    expect(inactiveToHold).toContain('Re-enables app login');
    expect(inactiveToHold).toContain('re-grant vertical/feature permissions');
    expect(inactiveToHold).toContain('Pauses monthly leave accrual');
  });
});
