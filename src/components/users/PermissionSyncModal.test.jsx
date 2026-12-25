import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => ({ isMobile: false, shellType: 'desktop' }),
}));

vi.mock('../../app/contexts/AppNavigationContext', () => ({
  useBackButtonClose: vi.fn(),
}));

import PermissionSyncModal from './PermissionSyncModal';

const SAMPLE_USERS = [
  {
    id: 'u-op-1',
    name: 'Ravi Kumar',
    email: 'ravi@powerpod.in',
    linkedEmployee: { employee_roles: { role_code: 'hub_operator', seniority_level: 2 } },
  },
  {
    id: 'u-sm-1',
    name: 'Aarav Sharma',
    email: 'aarav@powerpod.in',
    linkedEmployee: { employee_roles: { role_code: 'site_manager', seniority_level: 7 } },
  },
  {
    id: 'u-sm-2',
    name: 'Meera Nair',
    email: 'meera@powerpod.in',
    linkedEmployee: { employee_roles: { role_code: 'site_manager', seniority_level: 7 } },
  },
  {
    id: 'u-unassigned',
    name: 'External Consultant',
    email: 'ext@agency.in',
    linkedEmployee: null,
  },
  {
    id: 'p-1',
    name: 'Preset: Site Manager',
    email: 'preset_sm@preset.local',
    linkedEmployee: null,
  },
];

describe('PermissionSyncModal desktop inline target directory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('orders targets by job role seniority inline on desktop, supports per-role Select Role, search, and submit', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();

    render(<PermissionSyncModal users={SAMPLE_USERS} onClose={vi.fn()} onSave={onSave} loading={false} />);

    // 1. Pick source preset
    await user.click(screen.getByText('Select a preset or source user...'));
    const sourceHeaders = document.querySelectorAll('.bd-option-group-title');
    expect(sourceHeaders[0].textContent).toContain('Preset Profiles');
    await user.click(screen.getByText('Preset: Site Manager'));

    // 2. Inline target directory appears immediately without opening a second popup
    const roleSections = Array.from(document.querySelectorAll('.sync-role-section'));
    const roleTitles = roleSections.map((s) => s.querySelector('.sync-role-title').textContent);
    expect(roleTitles[0]).toContain('Site Manager');
    expect(roleTitles[1]).toContain('Hub Operator');
    expect(roleTitles[2]).toContain('Unassigned / No Role');

    // 3. Click per-role "Select Role" on Site Manager -> selects both Site Managers & shows top pills
    await user.click(within(roleSections[0]).getByRole('button', { name: 'Select Role' }));
    expect(screen.getByText('2 / 4 selected')).toBeInTheDocument();
    const pillBar = screen.getByLabelText('Selected target users');
    expect(within(pillBar).getByText('Aarav Sharma')).toBeInTheDocument();
    expect(within(pillBar).getByText('Meera Nair')).toBeInTheDocument();

    // Remove one via its pill remove button
    await user.click(within(pillBar).getByRole('button', { name: 'Remove Meera Nair' }));
    expect(screen.getByText('1 / 4 selected')).toBeInTheDocument();

    // 4. Filter by role/name — Aarav stays in top pills, hidden from listbox options
    await user.type(screen.getByLabelText('Filter target users'), 'operator');
    expect(within(screen.getByRole('listbox')).queryByText('Aarav Sharma')).not.toBeInTheDocument();
    expect(within(pillBar).getByText('Aarav Sharma')).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: /Ravi Kumar/i }));
    expect(screen.getByText('2 / 4 selected')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sync to 2 User(s)' }));
    expect(onSave).toHaveBeenCalledWith('p-1', ['u-sm-1', 'u-op-1']);
  });
});
