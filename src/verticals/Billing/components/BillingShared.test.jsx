import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, renderHook, waitFor } from '@testing-library/react';
import BillingSearchInput from './BillingSearchInput';
import MappedMachinesBadges from './MappedMachinesBadges';
import ReadingStatusBadge from './ReadingStatusBadge';
import {
  formatCurrency,
  buildActivePartnerOptions,
  canManageBillingPartners,
  canAccessMeterSetup,
  canCreateMeters,
  canUpdateMeters,
} from '../utils/billingFormatters';
import { useSignedMeterPhoto } from '../hooks/useSignedMeterPhoto';

const mockResolvePhotoUrl = vi.fn();

vi.mock('../../../services/billing/billingMeterReadingsService', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    billingMeterReadingsService: {
      ...actual.billingMeterReadingsService,
      resolvePhotoUrl: (...args) => mockResolvePhotoUrl(...args),
    },
  };
});

describe('billingFormatters', () => {
  it('formats INR and fallback currency values cleanly', () => {
    expect(formatCurrency(1180, 'INR')).toMatch(/1,180/);
    expect(formatCurrency(0)).toMatch(/0/);
    expect(formatCurrency(42.5, 'INVALID_CODE')).toBe('INVALID_CODE 42.50');
  });

  it('builds active partner dropdown options across label modes and leading options', () => {
    const partners = [
      { id: 'p1', partner_name: 'BluSmart', partner_code: 'BLU', is_active: true },
      { id: 'p2', partner_name: 'Archived Co', partner_code: 'ARC', is_active: false },
      { id: 'p3', partner_name: 'No Code Co' },
    ];

    expect(
      buildActivePartnerOptions(partners, { includeNoneLabel: 'None' })
    ).toEqual([
      { value: '', label: 'None' },
      { value: 'p1', label: 'BluSmart (BLU)' },
      { value: 'p3', label: 'No Code Co' },
    ]);

    expect(
      buildActivePartnerOptions(partners, {
        includeAllLabel: 'All Partners',
        allValue: '__all__',
        includeUnassignedLabel: 'Unassigned',
        labelMode: 'name',
      })
    ).toEqual([
      { value: '__all__', label: 'All Partners' },
      { value: '__unassigned__', label: 'Unassigned' },
      { value: 'p1', label: 'BluSmart' },
      { value: 'p3', label: 'No Code Co' },
    ]);

    expect(
      buildActivePartnerOptions(partners, { includeNoneLabel: 'None', labelMode: 'code' })
    ).toEqual([
      { value: '', label: 'None' },
      { value: 'p1', label: 'BLU' },
      { value: 'p3', label: 'No Code Co' },
    ]);
  });

  it('evaluates Billing RBAC helpers consistently for viewers, contributors, editors, and master_admin', () => {
    const viewerPerms = {
      canAccessConfig: false,
      canAccessMeterSetup: true,
      canReadMeterSetup: true,
      canCreateMeterSetup: false,
      canUpdateMeterSetup: false,
    };
    const adminUser = { roleId: 'master_admin' };
    const viewerUser = { roleId: 'vertical_viewer' };

    expect(canManageBillingPartners(viewerPerms, viewerUser)).toBe(false);
    expect(canManageBillingPartners({ canDeleteMeterSetup: true }, viewerUser)).toBe(true);
    expect(canManageBillingPartners(viewerPerms, adminUser)).toBe(true);

    expect(canAccessMeterSetup({ canAccessMeterSetup: false, canRead: true })).toBe(false);
    expect(canAccessMeterSetup(viewerPerms)).toBe(true);

    expect(canCreateMeters(viewerPerms, viewerUser)).toBe(false);
    expect(canCreateMeters(viewerPerms, adminUser)).toBe(true);
    expect(canUpdateMeters({ canUpdateMeterSetup: true }, viewerUser)).toBe(true);
    expect(canUpdateMeters(viewerPerms, viewerUser)).toBe(false);
  });
});

describe('Billing shared UI primitives', () => {
  it('renders BillingSearchInput with focus state and clear button', () => {
    const handleChange = vi.fn();
    const { container, rerender } = render(
      <BillingSearchInput
        value=""
        onChange={handleChange}
        placeholder="Search meters..."
        ariaLabel="Search meters"
        className="custom-pill"
      />
    );

    const input = screen.getByLabelText('Search meters');
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();

    fireEvent.focus(input);
    expect(container.firstChild).toHaveClass('search-input-pill', 'custom-pill', 'pill-focused');

    fireEvent.change(input, { target: { value: 'MTR01' } });
    expect(handleChange).toHaveBeenCalledWith('MTR01');

    rerender(
      <BillingSearchInput
        value="MTR01"
        onChange={handleChange}
        ariaLabel="Search meters"
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(handleChange).toHaveBeenCalledWith('');
  });

  it('renders MappedMachinesBadges from machines prop or meter object and returns null when empty', () => {
    const { container, rerender } = render(<MappedMachinesBadges machines={[]} />);
    expect(container).toBeEmptyDOMElement();

    rerender(
      <MappedMachinesBadges
        meter={{ extra_data: { mapped_machines: ['CHG-01', 'CHG-02'] } }}
      />
    );
    expect(screen.getByText('CHG-01')).toHaveClass('badge-base');
    expect(screen.getByText('CHG-02')).toHaveClass('badge-base');
    expect(container.firstChild).toHaveClass('u-flex-wrap-gap-8');

    rerender(<MappedMachinesBadges machines={['SWAP-01']} inline />);
    expect(container.firstChild).toHaveClass('badge-base');
  });

  it('renders ReadingStatusBadge in badge and dot variants with fallback support', () => {
    const { rerender } = render(<ReadingStatusBadge status="approved" />);
    expect(screen.getByText('Approved')).toHaveClass('badge-base', 'badge-success');

    rerender(<ReadingStatusBadge status="pending_approval" variant="dot" />);
    expect(screen.getByText('pending')).toHaveClass(
      'meter-nav-status-dot',
      'meter-nav-status-dot--warning'
    );

    rerender(<ReadingStatusBadge status={null} fallbackLabel="Missing" />);
    expect(screen.getByText('Missing')).toHaveClass('badge-base');
  });
});

describe('useSignedMeterPhoto', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('resolves, caches, and does not loop on null or errored links', async () => {
    mockResolvePhotoUrl.mockResolvedValueOnce('https://cdn.example/photo1.jpg');

    const link1 = { path: 'p/1.jpg', tier: 'hot' };
    const { result, rerender } = renderHook(({ link }) => useSignedMeterPhoto(link), {
      initialProps: { link: link1 },
    });

    await waitFor(() => {
      expect(result.current.url).toBe('https://cdn.example/photo1.jpg');
      expect(result.current.loading).toBe(false);
      expect(result.current.error).toBe('');
    });
    expect(mockResolvePhotoUrl).toHaveBeenCalledTimes(1);

    // Rerender with same link hits cache (0 extra calls)
    rerender({ link: { path: 'p/1.jpg', tier: 'hot' } });
    expect(mockResolvePhotoUrl).toHaveBeenCalledTimes(1);

    // Null resolution (offline mode) is cached and does not loop
    mockResolvePhotoUrl.mockResolvedValueOnce(null);
    rerender({ link: { path: 'p/offline.jpg', tier: 'hot' } });
    await waitFor(() => {
      expect(mockResolvePhotoUrl).toHaveBeenCalledTimes(2);
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.url).toBeNull();
    expect(result.current.error).toBe('');

    // Error outcome is preserved without infinite re-fetching
    mockResolvePhotoUrl.mockRejectedValueOnce(new Error('Bucket offline'));
    rerender({ link: { path: 'p/broken.jpg', tier: 'hot' } });
    await waitFor(() => {
      expect(result.current.error).toBe('Bucket offline');
      expect(result.current.loading).toBe(false);
    });
    expect(mockResolvePhotoUrl).toHaveBeenCalledTimes(3);
  });
});
