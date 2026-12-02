import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import { CompanyDetailsSection } from './EmployeeFormSections';

vi.mock('../../components/ui/CustomSelect', () => ({
  default: ({ value }) => <select defaultValue={value || ''} />,
}));

const baseProps = {
  formData: {
    id: 'emp-1',
    emp_code: 'PP-001',
    badge_id: '2626MGR001',
    doj: '2026-01-10',
    hub_id: 'hub-1',
    role_id: 'role-1',
    department_id: 'dept-1',
    manager_id: '',
  },
  onChange: vi.fn(),
  hubs: [{ id: 'hub-1', hub_code: 'BLR', name: 'Bengaluru' }],
  departments: [{ id: 'dept-1', dept_code: 'OPS', name: 'Operations' }],
  roles: [{ id: 'role-1', role_code: 'MGR', name: 'Manager' }],
  employees: [],
};

describe('CompanyDetailsSection — attendance exemption switch', () => {
  it('renders interactive role="switch" when admin can manage attendance exemptions', () => {
    const html = renderToStaticMarkup(
      <CompanyDetailsSection
        {...baseProps}
        canManageAttendanceExempt={true}
        attendanceExempt={true}
        onToggleAttendanceExempt={vi.fn()}
      />
    );

    expect(html).toContain('Exclude from Unmarked Attendance Tasks');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
  });

  it('hides toggle for non-admin when employee is not exempt, and shows read-only badge when exempt', () => {
    const hiddenHtml = renderToStaticMarkup(
      <CompanyDetailsSection
        {...baseProps}
        canManageAttendanceExempt={false}
        attendanceExempt={false}
      />
    );
    expect(hiddenHtml).not.toContain('role="switch"');
    expect(hiddenHtml).not.toContain('Exclude from Unmarked Attendance Tasks');

    const readonlyHtml = renderToStaticMarkup(
      <CompanyDetailsSection
        {...baseProps}
        canManageAttendanceExempt={false}
        attendanceExempt={true}
      />
    );
    expect(readonlyHtml).not.toContain('role="switch"');
    expect(readonlyHtml).toContain('EXEMPT');
  });

  it('renders error alert when exemption update fails', () => {
    const html = renderToStaticMarkup(
      <CompanyDetailsSection
        {...baseProps}
        canManageAttendanceExempt={true}
        attendanceExempt={false}
        exemptError="Forbidden: only Master Admin or Employees Admin can change attendance_exempt."
      />
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Forbidden');
  });
});
