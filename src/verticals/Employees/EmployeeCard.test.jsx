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
});
