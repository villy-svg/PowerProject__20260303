import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import EmployeeStatusChangeModal from './EmployeeStatusChangeModal';
import { DEFAULT_EMPLOYEE_STATUS_DEFINITIONS } from '../../services/employees/employeeStatusService';

const sampleEmployee = {
  id: 'emp-1',
  full_name: 'Priya Sharma',
  emp_code: 'PP-101',
  status: 'Active',
};

describe('EmployeeStatusChangeModal', () => {
  it('renders nothing when closed or employee is null', () => {
    const closedHtml = renderToStaticMarkup(
      <EmployeeStatusChangeModal
        isOpen={false}
        employee={sampleEmployee}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />
    );
    expect(closedHtml).toBe('');

    const nullEmpHtml = renderToStaticMarkup(
      <EmployeeStatusChangeModal
        isOpen={true}
        employee={null}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />
    );
    expect(nullEmpHtml).toBe('');
  });

  it('lists all non-current statuses and enforces Maker-Checker-only UI for non-master users', () => {
    const html = renderToStaticMarkup(
      <EmployeeStatusChangeModal
        isOpen={true}
        employee={sampleEmployee}
        statuses={DEFAULT_EMPLOYEE_STATUS_DEFINITIONS}
        isMasterAdmin={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />
    );

    expect(html).toContain('Current: Active');
    expect(html).toContain('On Hold');
    expect(html).toContain('Inactive');
    expect(html).toContain('Requires Maker-Checker approval');
    expect(html).toContain('Submit for Approval');
    expect(html).not.toContain('Apply On Hold');
    expect(html).not.toContain('Apply Inactive');
  });

  it('shows Master Admin both Request Approval and direct Apply actions (Decision 1B)', () => {
    const html = renderToStaticMarkup(
      <EmployeeStatusChangeModal
        isOpen={true}
        employee={sampleEmployee}
        statuses={DEFAULT_EMPLOYEE_STATUS_DEFINITIONS}
        isMasterAdmin={true}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />
    );

    expect(html).toContain('Request Approval');
    expect(html).toContain('Apply ');
    expect(html).not.toContain('Requires Maker-Checker approval');
  });
});
