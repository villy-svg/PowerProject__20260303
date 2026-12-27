import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import EmployeeForm from './EmployeeForm';

// Mock Supabase and dependent services so tests stay fast and deterministic
vi.mock('../../services/core/supabaseClient', () => {
  const makeQuery = () => {
    const q = {
      select: vi.fn(() => q),
      order: vi.fn(() => Promise.resolve({ data: [], error: null })),
    };
    return q;
  };
  return {
    supabase: {
      from: vi.fn(() => makeQuery()),
    },
  };
});

vi.mock('./EmployeeFormSections', () => ({
  BasicDetailsSection: ({ formData, onChange }) => (
    <div>
      <label htmlFor="emp-name-input">Full Name</label>
      <input
        id="emp-name-input"
        name="name"
        value={formData.name}
        onChange={onChange}
      />
    </div>
  ),
  CompanyDetailsSection: () => <div data-testid="company-section">Company Details</div>,
  BankDetailsSection: () => <div data-testid="bank-section">Bank Details</div>,
}));

vi.mock('./EmployeeDocumentSection', () => ({
  default: ({ title }) => <div data-testid="doc-section">{title}</div>,
}));

vi.mock('../../services/employees/profilePhotoService', () => ({
  uploadEmployeeProfilePhoto: vi.fn(),
  removeUploadedProfilePhoto: vi.fn(),
  hasPendingPhotoUpdateRequest: vi.fn(() => Promise.resolve(false)),
}));

vi.mock('../../services/employees/employeeRequestService', () => ({
  createPhotoUpdateRequest: vi.fn(),
}));

vi.mock('../../services/employees/employeeService', () => ({
  employeeService: {
    findMatchingEmployees: vi.fn(() => Promise.resolve([])),
  },
}));

vi.mock('../../services/employees/attendanceExemptionService', () => ({
  canManageAttendanceExemptions: vi.fn(() => false),
  setEmployeeAttendanceExempt: vi.fn(),
}));

const EXISTING_EMPLOYEE = {
  id: 'emp-1',
  name: 'Asha Sharma',
  contactNumber: '+919876543210',
  emailId: 'asha@example.test',
  status: 'Active',
  doj: '2026-01-10',
};

describe('EmployeeForm footer actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders a single primary halo-button CTA on Step 1 for a new employee', () => {
    const { container } = render(
      <EmployeeForm onSubmit={vi.fn()} onCancel={vi.fn()} loading={false} />
    );

    const footer = container.querySelector('.form-footer.sticky.page-controls');
    expect(footer).toBeInTheDocument();
    expect(footer.querySelectorAll('.halo-button')).toHaveLength(1);

    const continueBtn = screen.getByRole('button', { name: /Continue/i });
    expect(continueBtn).toHaveClass('halo-button', 'next-btn');
    expect(screen.queryByRole('button', { name: /^Back$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Close$/i })).not.toBeInTheDocument();
  });

  it('uses quiet sys-btn-ghost for Close and Save Changes while keeping only 1 halo-button primary CTA', async () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    const { container } = render(
      <EmployeeForm
        initialData={EXISTING_EMPLOYEE}
        onSubmit={onSubmit}
        onCancel={onCancel}
        loading={false}
      />
    );

    const footer = container.querySelector('.form-footer.sticky.page-controls');

    // Clean state on Step 1: Close is quiet ghost (and marked for phone suppression), Continue is primary halo
    const closeBtn = screen.getByRole('button', { name: /^Close$/i });
    expect(closeBtn).toHaveClass('sys-btn-ghost', 'close-btn', 'emp-footer-close-btn');
    expect(closeBtn).not.toHaveClass('halo-button');
    expect(footer.querySelectorAll('.halo-button')).toHaveLength(1);

    fireEvent.click(closeBtn);
    expect(onCancel).toHaveBeenCalledTimes(1);

    // Dirty state on Step 1: Save Changes replaces Close as quiet ghost, still max 1 halo-button
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Asha R. Sharma' } });
    const saveBtn = screen.getByRole('button', { name: /Save Changes/i });
    expect(saveBtn).toHaveClass('sys-btn-ghost', 'save-btn');
    expect(saveBtn).not.toHaveClass('halo-button');
    expect(footer.querySelectorAll('.halo-button')).toHaveLength(1);

    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Asha R. Sharma' })
      );
    });
  });

  it('uses quiet sys-btn-ghost for Back when navigating between wizard steps', () => {
    const { container } = render(
      <EmployeeForm
        initialData={EXISTING_EMPLOYEE}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        loading={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));
    expect(screen.getByTestId('company-section')).toBeInTheDocument();

    const footer = container.querySelector('.form-footer.sticky.page-controls');
    const backBtn = screen.getByRole('button', { name: /^Back$/i });
    expect(backBtn).toHaveClass('sys-btn-ghost', 'back-btn');
    expect(backBtn).not.toHaveClass('halo-button');
    expect(footer.querySelectorAll('.halo-button')).toHaveLength(1);

    fireEvent.click(backBtn);
    expect(screen.getByLabelText(/Full Name/i)).toBeInTheDocument();
  });

  it('renders Done as the single primary halo-button on Step 5 in view-only mode', () => {
    const onCancel = vi.fn();
    const { container } = render(
      <EmployeeForm
        initialData={EXISTING_EMPLOYEE}
        initialPage={5}
        isViewOnly={true}
        onSubmit={vi.fn()}
        onCancel={onCancel}
        loading={false}
      />
    );

    const footer = container.querySelector('.form-footer.sticky.page-controls');
    expect(footer.querySelectorAll('.halo-button')).toHaveLength(1);

    const backBtn = screen.getByRole('button', { name: /^Back$/i });
    const doneBtn = screen.getByRole('button', { name: /^Done$/i });
    expect(backBtn).toHaveClass('sys-btn-ghost');
    expect(doneBtn).toHaveClass('halo-button', 'close-btn');

    fireEvent.click(doneBtn);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
