import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { BasicDetailsSection, CompanyDetailsSection } from './EmployeeFormSections';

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

describe('BasicDetailsSection — single-border inputs & interactive DOM checks', () => {
  it('renders Contact Number, Email ID, Gender, and Date of Birth interactively inside single .form-input-container wrappers', () => {
    const onChange = vi.fn();
    const { container } = render(
      <BasicDetailsSection
        formData={{
          name: '',
          contactNumber: '',
          emailId: '',
          gender: '',
          dob: '',
        }}
        onChange={onChange}
      />
    );

    const nameInput = screen.getByPlaceholderText('e.g. John Doe');
    const phoneInput = screen.getByPlaceholderText('e.g. +91 9876543210');
    const emailInput = screen.getByPlaceholderText('e.g. john.doe@example.com');
    const dobInput = container.querySelector('input[name="dob"]');

    // Every input sits inside exactly one .form-input-container (no nested double boxes)
    for (const input of [nameInput, phoneInput, emailInput, dobInput]) {
      expect(input).not.toBeNull();
      const box = input.closest('.form-input-container');
      expect(box).not.toBeNull();
      expect(box.parentElement.closest('.form-input-container')).toBeNull();
    }

    // Inputs remain fully interactive and emit change events
    fireEvent.change(phoneInput, { target: { name: 'contactNumber', value: '+91 9876543210' } });
    fireEvent.change(emailInput, { target: { name: 'emailId', value: 'riya@example.com' } });
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('disables all basic detail inputs in view-only mode', () => {
    const { container } = render(
      <BasicDetailsSection
        formData={{
          name: 'Riya',
          contactNumber: '+91 9876543210',
          emailId: 'riya@example.com',
          gender: 'Female',
          dob: '1998-05-12',
        }}
        onChange={vi.fn()}
        isViewOnly={true}
      />
    );

    for (const input of container.querySelectorAll('.form-input-container input')) {
      expect(input).toBeDisabled();
    }
  });
});
