import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import EmployeeTree from './EmployeeTree';
import EmployeeTreeCard from './EmployeeTreeCard';

const sampleEmployees = [
  {
    id: 'ceo-1',
    full_name: 'Asha CEO',
    email: 'ceo@example.com',
    user_id: 'u-ceo',
    status: 'Active',
    manager_id: null,
    role_code: 'CEO',
    hub_code: 'HQ',
    dept_code: 'EXEC',
  },
  {
    id: 'mgr-1',
    full_name: 'Ravi Manager',
    email: 'ravi@example.com',
    user_id: 'u-ravi',
    status: 'Active',
    manager_id: 'ceo-1',
    role_code: 'MGR',
    hub_code: 'BLR',
    dept_code: 'OPS',
  },
  {
    id: 'mgr-2',
    full_name: 'Meera Sibling',
    email: 'meera@example.com',
    user_id: 'u-meera',
    status: 'Active',
    manager_id: 'ceo-1',
    role_code: 'MGR',
    hub_code: 'DEL',
    dept_code: 'OPS',
  },
  {
    id: 'inactive-1',
    full_name: 'Former Staff',
    email: 'former@example.com',
    user_id: 'u-former',
    status: 'Inactive',
    manager_id: 'ceo-1',
    role_code: 'EXE',
    hub_code: 'BLR',
  },
];

describe('EmployeeTree', () => {
  it('renders empty state when there are no active employees', () => {
    const html = renderToStaticMarkup(
      <EmployeeTree
        employees={[sampleEmployees[3]]}
        user={{ id: 'u-ravi', email: 'ravi@example.com' }}
      />
    );
    expect(html).toContain('No active employees found.');
  });

  it('renders toolbar summary, Expand All / Collapse All buttons, and root nodes while excluding inactive staff', () => {
    const html = renderToStaticMarkup(
      <EmployeeTree
        employees={sampleEmployees}
        user={{ id: 'u-ravi', email: 'ravi@example.com' }}
        permissions={{ canUpdate: true, canDelete: false }}
      />
    );

    expect(html).toContain('3 active · 1 top-level');
    expect(html).toContain('Expand All');
    expect(html).toContain('Collapse All');
    expect(html).toContain('Asha CEO');
    expect(html).not.toContain('Former Staff');
  });
});

describe('EmployeeTreeCard', () => {
  it('renders current-user badge, reportee count, metadata badges, and parent toggle button', () => {
    const html = renderToStaticMarkup(
      <EmployeeTreeCard
        emp={{ ...sampleEmployees[0], children: [sampleEmployees[1], sampleEmployees[2]] }}
        user={{ id: 'u-ceo', email: 'ceo@example.com' }}
        hasChildren={true}
        isExpanded={true}
        onToggle={vi.fn()}
        onSelect={vi.fn()}
        permissions={{ canUpdate: true, canDelete: true }}
      />
    );

    expect(html).toContain('is-current-user');
    expect(html).toContain('YOU');
    expect(html).toContain('reportee-count-badge');
    expect(html).toContain('EXEC');
    expect(html).toContain('CEO');
    expect(html).toContain('HQ');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-label="Edit Asha CEO"');
    expect(html).toContain('aria-label="Delete Asha CEO"');
  });

  it('renders aligned leaf spacer and enforces RBAC guards when permissions are absent', () => {
    const html = renderToStaticMarkup(
      <EmployeeTreeCard
        emp={sampleEmployees[1]}
        user={{ id: 'u-ceo', email: 'ceo@example.com' }}
        hasChildren={false}
        isExpanded={false}
        onToggle={vi.fn()}
        permissions={{ canUpdate: false, canCreate: false, canDelete: false }}
      />
    );

    expect(html).toContain('tree-toggle-spacer');
    expect(html).not.toContain('tree-toggle-btn');
    expect(html).not.toContain('Edit Ravi Manager');
    expect(html).not.toContain('Delete Ravi Manager');
  });
});
