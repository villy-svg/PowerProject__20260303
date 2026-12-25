import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import UserList from './UserList';

const MASTER_ADMIN_A = {
  id: 'ma-1',
  name: 'Alice Master',
  email: 'alice@powerpod.in',
  role_id: 'master_admin',
  is_active: true,
  verticalPermissions: {},
};

const MASTER_ADMIN_B = {
  id: 'ma-2',
  name: 'Bob Master',
  email: 'bob@powerpod.in',
  role_id: 'master_admin',
  is_active: true,
  verticalPermissions: {},
};

const REGULAR_USER = {
  id: 'u-3',
  name: 'Charlie Ops',
  email: 'charlie@powerpod.in',
  role_id: 'vertical_editor',
  is_active: true,
  verticalPermissions: {},
};

describe('UserList deactivation safety guards', () => {
  it('disables deactivation for the currently logged-in Master Admin (self-deactivation guard)', () => {
    const onDeactivate = vi.fn();

    render(
      <UserList
        users={[MASTER_ADMIN_A, REGULAR_USER]}
        viewMode="list"
        onEdit={vi.fn()}
        onDeactivate={onDeactivate}
        onReactivate={vi.fn()}
        currentUserId="ma-1"
        activeMasterAdminCount={2}
      />
    );

    const selfBtn = screen.getByRole('button', {
      name: /cannot deactivate your own account/i,
    });
    expect(selfBtn).toHaveAttribute('type', 'button');
    expect(selfBtn).toHaveClass('icon-btn', 'icon-btn--danger');
    expect(selfBtn).toBeDisabled();
    fireEvent.click(selfBtn);
    expect(onDeactivate).not.toHaveBeenCalled();

    const otherBtn = screen.getByRole('button', { name: 'Deactivate Charlie Ops' });
    expect(otherBtn).toHaveAttribute('type', 'button');
    expect(otherBtn).toHaveClass('icon-btn', 'icon-btn--danger');
    expect(otherBtn).not.toBeDisabled();
    fireEvent.click(otherBtn);
    expect(onDeactivate).toHaveBeenCalledWith('u-3');
  });

  it('disables deactivation for the last active Master Admin', () => {
    const onDeactivate = vi.fn();

    render(
      <UserList
        users={[MASTER_ADMIN_B]}
        viewMode="grid"
        onEdit={vi.fn()}
        onDeactivate={onDeactivate}
        onReactivate={vi.fn()}
        currentUserId="other-admin"
        activeMasterAdminCount={1}
      />
    );

    const lastMasterBtn = screen.getByRole('button', {
      name: /cannot deactivate the last active Master Admin/i,
    });
    expect(lastMasterBtn).toBeDisabled();
    fireEvent.click(lastMasterBtn);
    expect(onDeactivate).not.toHaveBeenCalled();
  });
});
