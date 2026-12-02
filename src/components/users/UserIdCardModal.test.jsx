import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockFetchUserIdCardDetails = vi.fn();
const mockHasPendingPhotoUpdateRequest = vi.fn().mockResolvedValue(false);

vi.mock('../../services/employees/employeeIdCardService', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    fetchUserIdCardDetails: (...args) => mockFetchUserIdCardDetails(...args),
  };
});

vi.mock('../../services/employees/profilePhotoService', () => ({
  uploadEmployeeProfilePhoto: vi.fn(),
  hasPendingPhotoUpdateRequest: (...args) => mockHasPendingPhotoUpdateRequest(...args),
}));

vi.mock('../../services/employees/employeeRequestService', () => ({
  createPhotoUpdateRequest: vi.fn(),
}));

import UserIdCardModal from './UserIdCardModal';

const sampleEmployeeCard = {
  fullName: 'Priya Sharma',
  email: 'priya@powerpod.in',
  phone: '+91 9876543210',
  empCode: 'PP9921',
  badgeId: '2625OPS007',
  status: 'Active',
  hireDate: '2025-01-15',
  roleName: 'Site Manager',
  roleCode: 'SM',
  departmentName: 'Operations',
  departmentCode: 'OPS',
  hubName: 'Koramangala Hub',
  hubCode: 'BLR-01',
  hubCity: 'Bengaluru',
  userId: 'user-42',
  employeeId: 'emp-42',
  hasEmployeeRecord: true,
};

describe('UserIdCardModal', () => {
  let container;
  let root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = '';
  });

  it('renders complete employee digital ID card with QR code and identifiers', () => {
    act(() => {
      root.render(
        <UserIdCardModal
          user={{ id: 'user-42', name: 'Priya Sharma', employeeId: 'emp-42' }}
          onClose={vi.fn()}
          initialData={sampleEmployeeCard}
        />
      );
    });

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('PowerPod');
    expect(dialog.textContent).toContain('DIGITAL ID');
    expect(dialog.textContent).toContain('Priya Sharma');
    expect(dialog.textContent).toContain('PS');
    expect(dialog.textContent).toContain('Site Manager');
    expect(dialog.textContent).toContain('2625OPS007');
    expect(dialog.textContent).toContain('PP9921');
    expect(dialog.textContent).toContain('Koramangala Hub (Bengaluru)');
    expect(dialog.textContent).toContain('Operations');
    expect(dialog.textContent).toContain('+91 9876543210');
    expect(dialog.textContent).toContain('priya@powerpod.in');
    expect(dialog.textContent).toContain('Scan to verify employee details');
    expect(dialog.querySelector('.id-card-status--success')).not.toBeNull();
    expect(dialog.querySelector('.id-card-qr-frame svg')).not.toBeNull();
    // Shows orange (warning) PRO NA badge when avatarUrl is empty
    const proNaBadge = dialog.querySelector('.badge-warning');
    expect(proNaBadge).not.toBeNull();
    expect(proNaBadge.textContent.trim()).toBe('PRO NA');
    expect(dialog.querySelector('.badge-danger')).toBeNull();
    expect(dialog.textContent).toContain('Upload Picture');
  });

  it('renders uploaded avatar image and hides PRO NA badge when avatarUrl is present', () => {
    act(() => {
      root.render(
        <UserIdCardModal
          user={{ id: 'user-42', name: 'Priya Sharma', employeeId: 'emp-42' }}
          onClose={vi.fn()}
          initialData={{ ...sampleEmployeeCard, avatarUrl: 'https://example.com/priya.jpg' }}
        />
      );
    });

    const dialog = document.body.querySelector('[role="dialog"]');
    const avatarImg = dialog.querySelector('.id-card-avatar-img');
    expect(avatarImg).not.toBeNull();
    expect(avatarImg.getAttribute('src')).toBe('https://example.com/priya.jpg');
    expect(dialog.textContent).not.toContain('PRO NA');
    expect(dialog.textContent).toContain('Change Picture');
  });

  it('renders clean fallback for non-employee accounts and handles null user safely', () => {
    act(() => {
      root.render(
        <UserIdCardModal
          user={{ id: 'u-1', name: 'Admin User', email: 'admin@powerpod.in', roleId: 'master_admin' }}
          onClose={vi.fn()}
        />
      );
    });

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain('Admin User');
    expect(dialog.textContent).toContain('Master Admin');
    expect(dialog.textContent).toContain('App profile — no linked employee record');
    expect(dialog.textContent).toContain('—');

    act(() => {
      root.render(<UserIdCardModal user={null} onClose={vi.fn()} />);
    });
    expect(document.body.querySelector('[role="dialog"]').textContent).toContain('PowerPod User');
  });

  it('applies semantic status classes for Inactive and On Hold employees', () => {
    act(() => {
      root.render(
        <UserIdCardModal
          user={{ id: 'u-2', name: 'Inactive User' }}
          onClose={vi.fn()}
          initialData={{ ...sampleEmployeeCard, status: 'Inactive' }}
        />
      );
    });
    expect(document.body.querySelector('.id-card-status--danger')).not.toBeNull();

    act(() => {
      root.render(
        <UserIdCardModal
          user={{ id: 'u-3', name: 'Hold User' }}
          onClose={vi.fn()}
          initialData={{ ...sampleEmployeeCard, status: 'On Hold' }}
        />
      );
    });
    expect(document.body.querySelector('.id-card-status--warning')).not.toBeNull();
  });

  it('fetches employee details on mount, shows error banner on failure, and supports close interactions', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onClose = vi.fn();
    mockFetchUserIdCardDetails.mockRejectedValueOnce(new Error('Network offline'));

    await act(async () => {
      root.render(
        <UserIdCardModal
          user={{ id: 'u-4', name: 'Kiran Nair', email: 'kiran@powerpod.in', employeeId: 'emp-9' }}
          onClose={onClose}
        />
      );
    });

    expect(mockFetchUserIdCardDetails).toHaveBeenCalledTimes(1);
    const alertEl = document.body.querySelector('[role="alert"]');
    expect(alertEl).not.toBeNull();
    expect(alertEl.textContent).toContain('Could not load full employee details');

    // Retry succeeds and clears error
    mockFetchUserIdCardDetails.mockResolvedValueOnce(sampleEmployeeCard);
    const retryBtn = document.body.querySelector('.id-card-retry-btn');
    await act(async () => {
      retryBtn.click();
    });
    expect(document.body.querySelector('[role="alert"]')).toBeNull();
    expect(document.body.querySelector('[role="dialog"]').textContent).toContain('2625OPS007');

    // Escape key closes modal
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Close button closes modal
    const closeBtn = document.body.querySelector('.id-card-close-btn');
    act(() => {
      closeBtn.click();
    });
    expect(onClose).toHaveBeenCalledTimes(2);

    consoleErrorSpy.mockRestore();
  });
});
