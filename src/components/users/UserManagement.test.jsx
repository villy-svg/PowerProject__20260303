import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockCreatePresetUser = vi.fn();
const mockFetchUsers = vi.fn();
const mockHandleMassSyncPermissions = vi.fn();

vi.mock('../../services/auth/userService', () => ({
  userService: {
    createPresetUser: (...args) => mockCreatePresetUser(...args),
  },
}));

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => ({ shellType: 'desktop' }),
}));

vi.mock('../../app/contexts/AppNavigationContext', () => ({
  useAppNavigation: () => ({ setIsMobileMenuOpen: vi.fn() }),
  useBackButtonClose: vi.fn(),
}));

vi.mock('../layout/MasterPageHeader', () => ({
  default: ({ title, rightActions, expandedLeft }) => (
    <div>
      <h1>{title}</h1>
      <div data-testid="right-actions">{rightActions}</div>
      <div data-testid="expanded-left">{expandedLeft}</div>
    </div>
  ),
}));

vi.mock('./useUserManagement', () => ({
  useUserManagement: () => ({
    users: [
      {
        id: 'u1',
        name: 'Aarav Sharma',
        email: 'aarav@powerpod.in',
        role_id: 'vertical_editor',
        is_active: true,
        linkedEmployee: { id: 'e1', full_name: 'Aarav Sharma', emp_code: 'EMP-002', status: 'Active', employee_roles: { role_code: 'SM', seniority_level: 7 } },
        verticalPermissions: { CHARGING_HUBS: { level: 'editor' } },
      },
      {
        id: 'p1',
        name: 'Preset: Site Manager',
        email: 'preset_sm@preset.local',
        role_id: 'vertical_editor',
        is_active: true,
        linkedEmployee: null,
        verticalPermissions: { CHARGING_HUBS: { level: 'editor' } },
      },
    ],
    loading: false,
    fetchUsers: mockFetchUsers,
    viewMode: 'list',
    setViewMode: vi.fn(),
    status: { type: '', text: '' },
    setStatus: vi.fn(),
    massSyncStatus: { isOpen: false, results: [], isComplete: false },
    setMassSyncStatus: vi.fn(),
    editingUser: null,
    openEditor: vi.fn(),
    closeEditor: vi.fn(),
    handleSyncPermissions: vi.fn(),
    handleMassSyncPermissions: mockHandleMassSyncPermissions,
    loadPresetPermissions: vi.fn(),
    handleDeactivate: vi.fn(),
    handleReactivate: vi.fn(),
    editRoleScope: 'vertical',
    setEditRoleScope: vi.fn(),
    editRoleLevel: 'viewer',
    handleLevelChange: vi.fn(),
    editVerticalPermissions: {},
    updateVerticalLevel: vi.fn(),
    updateFeatureLevel: vi.fn(),
    expandedFeatures: null,
    setExpandedFeatures: vi.fn(),
  }),
}));

import UserManagement from './UserManagement';

describe('UserManagement header, presets, and mass sync UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreatePresetUser.mockResolvedValue({ id: 'p2', name: 'Preset: Operator' });
    mockFetchUsers.mockResolvedValue(undefined);
  });

  it('surfaces Mass Sync and + Preset in rightActions on desktop', () => {
    render(<UserManagement currentUser={{ id: 'admin-1', roleId: 'master_admin' }} />);

    const rightActions = screen.getByTestId('right-actions');
    expect(rightActions).toHaveTextContent('Mass Sync');
    expect(rightActions).toHaveTextContent('+ Preset');
  });

  it('creates a preset in-place without reloading the page and renders dedicated Preset Profiles section', async () => {
    const user = userEvent.setup();
    render(<UserManagement currentUser={{ id: 'admin-1', roleId: 'master_admin' }} />);

    await user.click(screen.getByRole('button', { name: '+ Preset' }));
    expect(screen.getByRole('heading', { name: 'Create Preset Profile' })).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText(/Preset: Junior Operator/i), 'Preset: Operator');
    await user.click(screen.getByRole('button', { name: 'Create Preset' }));

    await waitFor(() => {
      expect(mockCreatePresetUser).toHaveBeenCalledWith('Preset: Operator');
      expect(mockFetchUsers).toHaveBeenCalledWith(false);
    });

    // Switches to Presets tab and shows Preset Profiles (not Unlinked Users)
    expect(await screen.findByText('Preset Profiles')).toBeInTheDocument();
    expect(screen.queryByText('Unlinked Users')).not.toBeInTheDocument();
    expect(screen.getByText('Preset: Site Manager')).toBeInTheDocument();
  });

  it('opens PermissionSyncModal and closes on Cancel', async () => {
    const user = userEvent.setup();
    render(<UserManagement currentUser={{ id: 'admin-1', roleId: 'master_admin' }} />);

    await user.click(screen.getByRole('button', { name: 'Mass Sync' }));
    expect(screen.getByRole('heading', { name: 'Clone Permissions' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: 'Clone Permissions' })).not.toBeInTheDocument();
  });
});
