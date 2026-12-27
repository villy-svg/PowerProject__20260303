import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, afterEach } from 'vitest';
import EmployeeCard from './EmployeeCard';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const baseEmployee = {
  id: 'emp-1',
  full_name: 'Asha Verma',
  badge_id: 'PP-001',
  phone: '9876543210',
  email: 'asha@powerpod.in',
  status: 'Active',
  dept_code: 'OPS',
  hub_code: 'BLR',
  hub_id: 'hub-1',
  role_code: 'MGR',
  is_app_user: true,
  account_number: '123456',
  ifsc_code: 'HDFC0001',
  account_name: 'Asha Verma',
  pan_number: 'ABCDE1234F',
  declaration_uploaded: true,
  avatar_url: 'https://example.com/a.png',
};

describe('EmployeeCard', () => {
  it('toggles is-expanded on card tap in uncontrolled mode and ignores action button clicks', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const onUpload = vi.fn();

    const { container } = render(
      <EmployeeCard
        emp={baseEmployee}
        onEdit={onEdit}
        onUpload={onUpload}
        onView={vi.fn()}
        onDelete={vi.fn()}
        onToggleStatus={vi.fn()}
        permissions={{ canCreate: true, canUpdate: true, canDelete: true }}
      />
    );

    const card = container.querySelector('#emp-card-emp-1');
    expect(card).not.toHaveClass('is-expanded');

    // Tap card name/body -> expands
    await user.click(screen.getByText('Asha Verma'));
    expect(card).toHaveClass('is-expanded');

    // Clicking Edit button triggers onEdit without collapsing the card
    await user.click(screen.getByTitle('Edit Employee'));
    expect(onEdit).toHaveBeenCalledWith(baseEmployee);
    expect(card).toHaveClass('is-expanded');

    // Clicking Upload button triggers onUpload without collapsing the card
    await user.click(screen.getByTitle('Upload Documents'));
    expect(onUpload).toHaveBeenCalledWith(baseEmployee);
    expect(card).toHaveClass('is-expanded');

    // Second tap on card body -> collapses
    await user.click(screen.getByText('Asha Verma'));
    expect(card).not.toHaveClass('is-expanded');
  });

  it('respects controlled isExpanded and invokes onToggleExpand', async () => {
    const user = userEvent.setup();
    const onToggleExpand = vi.fn();

    const { container, rerender } = render(
      <EmployeeCard
        emp={baseEmployee}
        isExpanded={false}
        onToggleExpand={onToggleExpand}
        permissions={{ canUpdate: true }}
      />
    );

    const card = container.querySelector('#emp-card-emp-1');
    expect(card).not.toHaveClass('is-expanded');

    await user.click(screen.getByText('Asha Verma'));
    expect(onToggleExpand).toHaveBeenCalledTimes(1);

    rerender(
      <EmployeeCard
        emp={baseEmployee}
        isExpanded={true}
        onToggleExpand={onToggleExpand}
        permissions={{ canUpdate: true }}
      />
    );
    expect(card).toHaveClass('is-expanded');
  });

  it('enforces RBAC by hiding mutating action buttons for read-only viewers', () => {
    render(
      <EmployeeCard
        emp={baseEmployee}
        isExpanded={true}
        permissions={{ canCreate: false, canUpdate: false, canDelete: false }}
      />
    );

    expect(screen.queryByTitle('Edit Employee')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Upload Documents')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Change Employee Status')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Delete')).not.toBeInTheDocument();
    expect(screen.getByTitle('Toggle Remarks summary')).toBeInTheDocument();
  });

  it('keeps manager outside the collapsible contact details drawer while grouping ID, joined date, phone, and email inside it', () => {
    const { container } = render(
      <EmployeeCard
        emp={{
          ...baseEmployee,
          hire_date: '2023-03-01',
          manager_name: 'Villy Gohil',
        }}
        permissions={{ canUpdate: true }}
      />
    );

    const detailsDrawer = container.querySelector('.employee-card-details');
    const managerEl = container.querySelector('.manager-info');

    expect(detailsDrawer).toBeInTheDocument();
    expect(managerEl).toBeInTheDocument();
    expect(managerEl).toHaveTextContent('Mgr: Villy Gohil');
    expect(detailsDrawer).not.toContainElement(managerEl);

    expect(detailsDrawer).toHaveTextContent('ID: PP-001');
    expect(detailsDrawer).toHaveTextContent('Joined:');
    expect(detailsDrawer).toHaveTextContent('9876543210');
    expect(detailsDrawer).toHaveTextContent('asha@powerpod.in');
  });

  it('omits manager row when manager_name is missing or None and toggles remarks without collapsing', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <EmployeeCard
        emp={{ ...baseEmployee, manager_name: 'None', email: null }}
        remarks={[{ id: 'r-1', text: 'Pending KYC follow-up', priority: 'High', stageId: 'BACKLOG' }]}
        permissions={{ canUpdate: true }}
      />
    );

    expect(container.querySelector('.manager-info')).not.toBeInTheDocument();
    expect(container.querySelector('.employee-card-email')).not.toBeInTheDocument();

    const card = container.querySelector('#emp-card-emp-1');
    await user.click(screen.getByText('Asha Verma'));
    expect(card).toHaveClass('is-expanded');

    await user.click(screen.getByRole('button', { name: 'Remarks (1)' }));
    expect(screen.getByText('Pending KYC follow-up')).toBeInTheDocument();
    expect(card).toHaveClass('is-expanded');

    await user.click(screen.getByRole('button', { name: 'Hide Remarks' }));
    expect(screen.queryByText('Pending KYC follow-up')).not.toBeInTheDocument();
    expect(card).toHaveClass('is-expanded');
  });
});
