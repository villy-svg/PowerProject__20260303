import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import MeterReadingsBoard from './MeterReadingsBoard';
import BillingSubSidebar from './BillingSubSidebar';
import { normalizeContextName } from '../../constants/rbacCatalog';
import { isFeatureLocked } from '../../constants/verticalFeatures';
import { isVerticalForceLocked } from '../../constants/verticals';

vi.mock('../../components/layout/MasterPageHeader', () => ({
  default: ({ title, description }) => (
    <header data-testid="master-page-header">
      <h1>{title}</h1>
      <p>{description}</p>
    </header>
  ),
}));

vi.mock('../../components/ui/RBACManageButton', () => ({
  default: ({ label, featureId }) => (
    <button type="button" data-testid="rbac-manage-btn" data-feature-id={featureId}>
      Manage Access: {label}
    </button>
  ),
}));

describe('Sub-Runbook 1A — Meter Readings Foundation & Zoho Lockout', () => {
  it('unlocks BILLING vertical while keeping Zoho Draft Invoicing locked', () => {
    expect(isVerticalForceLocked('BILLING')).toBe(false);
    expect(isFeatureLocked('canAccessMeterReadings')).toBe(false);
    expect(isFeatureLocked('canAccessZohoInvoicing')).toBe(true);
  });

  it('resolves Meter Readings and Billing in rbacCatalog without generic fallback', () => {
    expect(normalizeContextName('Meter Readings')).toBe('Meter Readings');
    expect(normalizeContextName('meter_readings')).toBe('Meter Readings');
    expect(normalizeContextName('Billing')).toBe('Billing');
  });

  it('blocks unauthorized users on MeterReadingsBoard', () => {
    render(<MeterReadingsBoard permissions={{ canAccessMeterReadings: false, canRead: false }} />);
    expect(screen.getByText('Access Restricted')).toBeInTheDocument();
  });

  it('renders MeterReadingsBoard for authorized users with role summary', () => {
    render(
      <MeterReadingsBoard
        permissions={{
          canAccessMeterReadings: true,
          canRead: true,
          canCreateMeterReadings: true,
          canUpdateMeterReadings: false,
          canDeleteMeterReadings: false,
        }}
      />
    );
    expect(screen.getByText('Meter Readings')).toBeInTheDocument();
    expect(screen.getByText(/Contributor \/ Maker/i)).toBeInTheDocument();
  });

  it('renders only Meter Readings in BillingSubSidebar and keeps locked Zoho Draft Invoicing hidden', () => {
    const setActiveVertical = vi.fn();
    render(
      <BillingSubSidebar
        activeVertical="BILLING"
        setActiveVertical={setActiveVertical}
        permissions={{ canAccessMeterReadings: true, canAccessZohoInvoicing: true }}
        verticals={{ BILLING: { id: 'BILLING', label: 'Billing' } }}
        user={{ roleId: 'master_admin' }}
      />
    );

    expect(screen.getByRole('button', { name: 'Meter Readings' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Zoho Draft Invoicing' })).not.toBeInTheDocument();
    expect(screen.getByTestId('rbac-manage-btn')).toHaveAttribute('data-feature-id', 'canAccessMeterReadings');
  });
});
