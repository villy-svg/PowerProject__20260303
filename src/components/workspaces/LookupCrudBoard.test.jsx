import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../services/core/lookupCrudService', () => ({
  lookupCrudService: {
    list: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
    upsert: vi.fn(),
  },
}));

vi.mock('../layout/MasterPageHeader', () => ({
  default: ({ title, rightActions, expandedLeft }) => (
    <div>
      <h1>{title}</h1>
      <div>{expandedLeft}</div>
      <div>{rightActions}</div>
    </div>
  ),
}));

import { lookupCrudService } from '../../services/core/lookupCrudService';
import EmployeeRoleManagement from '../../verticals/Employees/EmployeeRoleManagement';

const SAMPLE_ROLES = [
  { id: 'r1', name: 'Site Manager', role_code: 'SM', seniority_level: 7, description: 'Leads site operations' },
  { id: 'r2', name: 'Operator', role_code: 'OP', seniority_level: 2, description: '' },
];

describe('LookupCrudBoard via EmployeeRoleManagement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lookupCrudService.list.mockResolvedValue(SAMPLE_ROLES);
    lookupCrudService.save.mockResolvedValue(undefined);
    lookupCrudService.remove.mockResolvedValue(undefined);
  });

  it('renders roles in grid and list views and enforces Viewer RBAC guards', async () => {
    const user = userEvent.setup();
    render(
      <EmployeeRoleManagement
        permissions={{ canCreate: false, canRead: true, canUpdate: false, canDelete: false }}
      />
    );

    expect(await screen.findByText('Site Manager')).toBeInTheDocument();
    expect(screen.getByText('Level 7')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /\+ New Role/i })).not.toBeInTheDocument();
    expect(screen.queryByTitle('Edit Role')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Delete Role')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'List' }));
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('SM')).toBeInTheDocument();
  });

  it('allows Master Admin to edit an existing role and submits updated values', async () => {
    const user = userEvent.setup();
    render(
      <EmployeeRoleManagement
        permissions={{ canCreate: true, canRead: true, canUpdate: true, canDelete: true }}
      />
    );

    expect(await screen.findByText('Site Manager')).toBeInTheDocument();
    const editButtons = screen.getAllByTitle('Edit Role');
    await user.click(editButtons[0]);

    expect(screen.getByRole('heading', { name: 'Edit Role' })).toBeInTheDocument();

    const nameInput = screen.getByLabelText('Role Name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Senior Site Manager');

    const seniorityInput = screen.getByLabelText('Seniority Level');
    await user.clear(seniorityInput);
    await user.type(seniorityInput, '8');

    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => {
      expect(lookupCrudService.save).toHaveBeenCalledWith(
        'employee_roles',
        expect.objectContaining({
          name: 'Senior Site Manager',
          role_code: 'SM',
          seniority_level: 8,
          description: 'Leads site operations',
        }),
        'r1'
      );
    });
    expect(await screen.findByText('Role updated successfully!')).toBeInTheDocument();
  });

  it('shows error message when save fails', async () => {
    const user = userEvent.setup();
    lookupCrudService.save.mockRejectedValueOnce(new Error('Duplicate role code'));

    render(
      <EmployeeRoleManagement
        permissions={{ canCreate: true, canRead: true, canUpdate: true, canDelete: true }}
      />
    );

    expect(await screen.findByText('Site Manager')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /\+ New Role/i }));
    await user.type(screen.getByLabelText('Role Name'), 'Duplicate Role');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByText('Error: Duplicate role code')).toBeInTheDocument();
  });

  it('renders empty state when no roles are returned', async () => {
    lookupCrudService.list.mockResolvedValueOnce([]);
    render(<EmployeeRoleManagement permissions={{ canRead: true }} />);

    expect(
      await screen.findByText('No roles found. Create your first employee role to get started!')
    ).toBeInTheDocument();
  });
});
