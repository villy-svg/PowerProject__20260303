import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MeterReadingsBoard from './MeterReadingsBoard';
import MeterSetupBoard from './MeterSetupBoard';
import BillingAccountsOverview from './BillingAccountsOverview';
import BillingSubSidebar from './BillingSubSidebar';
import WorkspaceSubSidebar from '../../app/shells/WorkspaceSubSidebar';
import VerticalWorkspace from '../../components/workspaces/VerticalWorkspace';
import { normalizeContextName } from '../../constants/rbacCatalog';
import { isFeatureLocked } from '../../constants/verticalFeatures';
import { isVerticalForceLocked } from '../../constants/verticals';
import { resolveVerticalLabels, resolveHeaderClickTarget } from '../../registry/verticalRegistry';
import { suggestPartnerCode, suggestWhatsappTag } from '../../services/billing/billingPartnerService';

const mockSetActiveVertical = vi.fn();
const mockMasterPageHeaderProps = vi.fn();
const mockCaptureProps = vi.fn();
const mockSetIsMobileMenuOpen = vi.fn();
const mockSetIsSearchOpen = vi.fn();
const mockLayoutShell = { isDesktop: true, isMobile: false };

vi.mock('../../app/contexts/AppNavigationContext', () => ({
  useAppNavigation: () => ({
    setActiveVertical: mockSetActiveVertical,
    activeVertical: 'meter_readings',
    isMobileMenuOpen: false,
    setIsMobileMenuOpen: mockSetIsMobileMenuOpen,
    setIsSearchOpen: mockSetIsSearchOpen,
  }),
}));

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => mockLayoutShell,
}));

vi.mock('../../app/contexts/WorkspaceFilterContext', () => ({
  useWorkspaceFilter: () => ({
    filters: {},
    setFilters: vi.fn(),
    handleFilterChange: vi.fn(),
    resetFilters: vi.fn(),
  }),
}));

vi.mock('../../components/layout/MasterPageHeader', () => ({
  default: (props) => {
    mockMasterPageHeaderProps(props);
    return (
      <header data-testid="master-page-header">
        <h1>{props.title}</h1>
        <p>{props.description}</p>
        {props.leftActions}
        {props.rightActions}
      </header>
    );
  },
}));

vi.mock('./MeterReadingsNavigator', () => ({
  default: ({ defaultLens }) => (
    <div data-testid={`meter-navigator-${defaultLens}`}>
      Navigator ({defaultLens})
    </div>
  ),
}));

vi.mock('./MeterReadingCapture', () => ({
  default: (props) => {
    mockCaptureProps(props);
    return <div data-testid="meter-capture-view">Operator Capture</div>;
  },
}));

vi.mock('./HubMetersSetup', () => ({
  default: () => <div data-testid="hub-meters-setup-view">Hub Meters Setup</div>,
}));

vi.mock('./BillingPartnerManagement', () => ({
  default: ({ embedded }) => (
    <div data-testid={embedded ? 'accounts-partner-directory' : 'partner-management-page'}>
      Accounts Partner Directory
    </div>
  ),
}));

vi.mock('../../components/ui/RBACManageButton', () => ({
  default: ({ label, featureId }) => (
    <button type="button" data-testid="rbac-manage-btn" data-feature-id={featureId || ''}>
      Manage Access: {label}
    </button>
  ),
}));

describe('Billing Accounts, Meter Readings & Sub-Sidebar Alignment', () => {
  it('unlocks BILLING vertical with Meter Readings and Meter Setup while keeping Zoho Draft Invoicing locked', () => {
    expect(isVerticalForceLocked('BILLING')).toBe(false);
    expect(isFeatureLocked('canAccessMeterReadings')).toBe(false);
    expect(isFeatureLocked('canAccessMeterSetup')).toBe(false);
    expect(isFeatureLocked('canAccessZohoInvoicing')).toBe(true);
  });

  it('uses "Accounts" as the Billing sub-sidebar header label and returns to root BILLING on header click', () => {
    const verticals = { BILLING: { id: 'BILLING', label: 'Billing' } };
    expect(resolveVerticalLabels('BILLING', verticals)).toEqual({
      label: 'Accounts',
      boardLabel: 'Accounts Overview',
    });
    expect(resolveVerticalLabels('meter_readings', verticals)).toEqual({
      label: 'Accounts',
      boardLabel: 'Meter Readings',
    });
    expect(resolveVerticalLabels('meter_setup', verticals)).toEqual({
      label: 'Accounts',
      boardLabel: 'Meter Setup',
    });
    expect(resolveHeaderClickTarget('meter_readings', verticals, {})).toBe('BILLING');
    expect(resolveHeaderClickTarget('meter_setup', verticals, {})).toBe('BILLING');
  });

  it('resolves Meter Readings, Meter Setup, and Billing in rbacCatalog without generic fallback', () => {
    expect(normalizeContextName('Meter Readings')).toBe('Meter Readings');
    expect(normalizeContextName('meter_readings')).toBe('Meter Readings');
    expect(normalizeContextName('Meter Setup')).toBe('Meter Setup');
    expect(normalizeContextName('meter_setup')).toBe('Meter Setup');
    expect(normalizeContextName('Billing')).toBe('Billing');
  });

  it('renders BillingAccountsOverview as the Accounts & Partners directory with Master Admin RBAC button', () => {
    render(
      <BillingAccountsOverview
        user={{ roleId: 'master_admin' }}
        permissions={{ canAccessMeterReadings: true, canAccessMeterSetup: true, canRead: true, canAccessConfig: true }}
        setActiveVertical={vi.fn()}
        verticals={{ BILLING: { id: 'BILLING' } }}
      />
    );
    expect(screen.getByText('Accounts')).toBeInTheDocument();
    expect(screen.getByTestId('accounts-partner-directory')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open Meter Readings' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Meter Setup' })).not.toBeInTheDocument();
    expect(screen.getByTestId('rbac-manage-btn')).toBeInTheDocument();
  });

  it('blocks unauthorized users on MeterReadingsBoard', () => {
    render(<MeterReadingsBoard permissions={{ canAccessMeterReadings: false, canRead: false }} />);
    expect(screen.getByText('Access Restricted')).toBeInTheDocument();
  });

  it('renders MeterReadingsBoard with Navigator view and Master Admin RBAC button inside the page header', () => {
    render(
      <MeterReadingsBoard
        user={{ roleId: 'master_admin' }}
        verticals={{ BILLING: { id: 'BILLING' } }}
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
    expect(screen.getByTestId('meter-navigator-by_hub')).toBeInTheDocument();
    expect(screen.getByTestId('rbac-manage-btn')).toHaveAttribute('data-feature-id', 'canAccessMeterReadings');
    // Export CSV & Bulk Import are consolidated inside the quiet Actions dropdown
    const actionsBtn = screen.getByRole('button', { name: /Actions/i });
    expect(actionsBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(actionsBtn);
    expect(actionsBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bulk Import' })).toBeInTheDocument();
  });

  it('aligns BillingSubSidebar with shared .sub-sidebar-nav-list, respects independent Meter Setup RBAC, and disables locked Zoho', () => {
    const setActiveVertical = vi.fn();
    const { rerender } = render(
      <BillingSubSidebar
        activeVertical="meter_readings"
        setActiveVertical={setActiveVertical}
        permissions={{
          canAccessMeterReadings: true,
          canAccessMeterSetup: true,
          canAccessZohoInvoicing: true,
        }}
      />
    );

    const meterBtn = screen.getByRole('button', { name: 'Meter Readings' });
    const setupBtn = screen.getByRole('button', { name: 'Meter Setup' });
    const zohoBtn = screen.getByRole('button', { name: 'Zoho Draft Invoicing' });

    expect(meterBtn).toBeEnabled();
    expect(meterBtn).toHaveClass('sub-sidebar-nav-btn', 'active');
    expect(setupBtn).toBeEnabled();
    expect(zohoBtn).toBeDisabled();
    expect(zohoBtn).toHaveClass('sub-sidebar-nav-btn', 'locked');
    expect(screen.queryByTestId('rbac-manage-btn')).not.toBeInTheDocument();

    rerender(
      <BillingSubSidebar
        activeVertical="meter_readings"
        setActiveVertical={setActiveVertical}
        permissions={{
          canAccessMeterReadings: true,
          canAccessMeterSetup: false,
          canAccessZohoInvoicing: true,
        }}
      />
    );
    expect(screen.queryByRole('button', { name: 'Meter Setup' })).not.toBeInTheDocument();
  });

  it('generates clean uppercase partner codes and WhatsApp-searchable hashtags', () => {
    expect(suggestPartnerCode('BluSmart Mobility Pvt. Ltd.')).toBe('BLUSMART_MOBILITY_PVT_LT');
    expect(suggestWhatsappTag('BluSmart Mobility')).toBe('#BluSmartMobility');
  });

  it('navigates back to BILLING Accounts when clicking the "Accounts" header button from Meter Readings', () => {
    const setActiveVertical = vi.fn();
    const verticals = { BILLING: { id: 'BILLING', label: 'Billing' } };
    const target = resolveHeaderClickTarget('meter_readings', verticals, {});

    render(
      <WorkspaceSubSidebar
        label="Accounts"
        isSubSidebarOpen={true}
        setIsSubSidebarOpen={vi.fn()}
        isTrayVisible={true}
        onHeaderClick={target ? () => setActiveVertical(target) : null}
        SidebarComponent={BillingSubSidebar}
        permissions={{ canAccessMeterReadings: true, canAccessZohoInvoicing: true }}
        activeVertical="meter_readings"
        setActiveVertical={setActiveVertical}
      />
    );

    const accountsBtn = screen.getByRole('button', { name: 'Accounts' });
    expect(accountsBtn).toHaveClass('navigable-header');
    fireEvent.click(accountsBtn);
    expect(setActiveVertical).toHaveBeenCalledWith('BILLING');
  });

  it('switches from MeterReadingsBoard back to BillingAccountsOverview when clicking Accounts inside VerticalWorkspace', () => {
    const verticals = { BILLING: { id: 'BILLING', label: 'Billing' } };
    const permissions = { scope: 'global', canAccessMeterReadings: true, canRead: true };

    const Harness = () => {
      const [active, setActive] = React.useState('BILLING');
      mockSetActiveVertical.mockImplementation((next) => setActive(next));
      const target = resolveHeaderClickTarget(active, verticals, permissions);
      const { label } = resolveVerticalLabels(active, verticals);
      return (
        <VerticalWorkspace
          label={label}
          activeVertical={active}
          isSubSidebarOpen={true}
          setIsSubSidebarOpen={vi.fn()}
          SidebarComponent={BillingSubSidebar}
          onHeaderClick={target ? () => setActive(target) : null}
          user={{ roleId: 'master_admin' }}
          permissions={permissions}
          verticals={verticals}
        >
          {active === 'BILLING' && (
            <BillingAccountsOverview
              user={{ roleId: 'master_admin' }}
              permissions={permissions}
              setActiveVertical={setActive}
              verticals={verticals}
            />
          )}
          {active === 'meter_readings' && (
            <MeterReadingsBoard
              user={{ roleId: 'master_admin' }}
              permissions={permissions}
              verticals={verticals}
            />
          )}
        </VerticalWorkspace>
      );
    };

    render(<Harness />);
    expect(screen.getByTestId('accounts-partner-directory')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Meter Readings' }));
    expect(screen.getByTestId('meter-navigator-by_hub')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Accounts' }));
    expect(screen.getByTestId('accounts-partner-directory')).toBeInTheDocument();
  });

  it('forwards mobile bottom-bar props to MasterPageHeader for both Accounts and Meter Readings', () => {
    const onShowBottomNav = vi.fn();
    const setActiveVertical = vi.fn();
    const verticals = { BILLING: { id: 'BILLING', label: 'Billing' } };
    const permissions = { scope: 'global', canAccessMeterReadings: true, canRead: true };
    const user = { roleId: 'master_admin' };

    mockMasterPageHeaderProps.mockClear();
    render(
      <BillingAccountsOverview
        user={user}
        permissions={permissions}
        verticals={verticals}
        activeVertical="BILLING"
        setActiveVertical={setActiveVertical}
        onShowBottomNav={onShowBottomNav}
      />
    );
    expect(mockMasterPageHeaderProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        onShowBottomNav,
        activeVertical: 'BILLING',
        setActiveVertical,
        verticals,
        permissions,
        user,
      })
    );

    mockMasterPageHeaderProps.mockClear();
    render(
      <MeterReadingsBoard
        user={user}
        permissions={permissions}
        verticals={verticals}
        activeVertical="meter_readings"
        setActiveVertical={setActiveVertical}
        onShowBottomNav={onShowBottomNav}
      />
    );
    expect(mockMasterPageHeaderProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        onShowBottomNav,
        activeVertical: 'meter_readings',
        setActiveVertical,
        verticals,
        permissions,
        user,
      })
    );
  });

  it('keeps Hub Meters Setup out of MeterReadingsBoard tabs for all roles and hides the task search bar', () => {
    mockMasterPageHeaderProps.mockClear();
    const { rerender } = render(
      <MeterReadingsBoard
        user={{ roleId: 'vertical_contributor' }}
        verticals={{ BILLING: { id: 'BILLING' } }}
        permissions={{
          canAccessMeterReadings: true,
          canRead: true,
          canCreateMeterReadings: true,
          canUpdateMeterReadings: false,
          canDeleteMeterReadings: false,
        }}
      />
    );
    expect(screen.queryByRole('button', { name: 'Hub Meters Setup' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Capture' })).toBeInTheDocument();
    expect(screen.getByTestId('meter-capture-view')).toBeInTheDocument();
    expect(mockMasterPageHeaderProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ hideSearchBar: true })
    );

    rerender(
      <MeterReadingsBoard
        user={{ roleId: 'vertical_editor' }}
        verticals={{ BILLING: { id: 'BILLING' } }}
        permissions={{
          canAccessMeterReadings: true,
          canRead: true,
          canCreateMeterReadings: true,
          canUpdateMeterReadings: true,
          canDeleteMeterReadings: false,
        }}
      />
    );
    expect(screen.queryByRole('button', { name: 'Hub Meters Setup' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Capture' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Navigator' })).toBeInTheDocument();
  });

  it('renders MeterSetupBoard with independent canAccessMeterSetup RBAC and hides task search bar', () => {
    const { rerender } = render(
      <MeterSetupBoard
        user={{ roleId: 'vertical_viewer' }}
        verticals={{ BILLING: { id: 'BILLING' } }}
        permissions={{ canAccessMeterSetup: false, canRead: true }}
      />
    );
    expect(screen.getByText('Access Restricted')).toBeInTheDocument();

    mockMasterPageHeaderProps.mockClear();
    rerender(
      <MeterSetupBoard
        user={{ roleId: 'vertical_viewer' }}
        verticals={{ BILLING: { id: 'BILLING' } }}
        permissions={{
          canAccessMeterSetup: true,
          canReadMeterSetup: true,
          canCreateMeterSetup: false,
          canUpdateMeterSetup: false,
        }}
      />
    );
    expect(screen.getByText('Meter Setup')).toBeInTheDocument();
    expect(screen.getByTestId('hub-meters-setup-view')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Meter/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Bulk Import/i })).not.toBeInTheDocument();
    expect(mockMasterPageHeaderProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ hideSearchBar: true, canAdd: false })
    );

    rerender(
      <MeterSetupBoard
        user={{ roleId: 'master_admin' }}
        verticals={{ BILLING: { id: 'BILLING' } }}
        permissions={{
          canAccessMeterSetup: true,
          canReadMeterSetup: true,
          canCreateMeterSetup: true,
          canUpdateMeterSetup: true,
        }}
      />
    );
    expect(screen.getByRole('button', { name: /Add Meter/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Bulk Import/i })).toBeInTheDocument();
    expect(screen.getByTestId('rbac-manage-btn')).toHaveAttribute('data-feature-id', 'canAccessMeterSetup');
  });

  it('hides Capture tab for Viewer role (read-only Navigator only)', () => {
    render(
      <MeterReadingsBoard
        user={{ roleId: 'vertical_viewer' }}
        verticals={{ BILLING: { id: 'BILLING' } }}
        permissions={{
          canAccessMeterReadings: true,
          canRead: true,
          canCreateMeterReadings: false,
          canUpdateMeterReadings: false,
          canDeleteMeterReadings: false,
        }}
      />
    );
    expect(screen.queryByRole('button', { name: 'Capture' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hub Meters Setup' })).not.toBeInTheDocument();
    expect(screen.getByTestId('meter-navigator-by_hub')).toBeInTheDocument();
  });

  it('hides Navigator and top toggle on phone for Contributors, while keeping blended InlineNavTray for Editors', () => {
    mockLayoutShell.isDesktop = false;
    mockLayoutShell.isMobile = true;
    mockCaptureProps.mockClear();
    mockMasterPageHeaderProps.mockClear();

    try {
      const { rerender } = render(
        <MeterReadingsBoard
          user={{ roleId: 'vertical_contributor' }}
          verticals={{ BILLING: { id: 'BILLING' } }}
          permissions={{
            canAccessMeterReadings: true,
            canRead: true,
            canCreateMeterReadings: true,
            canUpdateMeterReadings: false,
            canDeleteMeterReadings: false,
          }}
        />
      );
      expect(screen.getByTestId('meter-capture-view')).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: 'Navigator' })).not.toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: 'Capture' })).not.toBeInTheDocument();
      expect(mockCaptureProps).toHaveBeenLastCalledWith(
        expect.objectContaining({ canReview: false, hideInlineSearch: true })
      );
      expect(mockMasterPageHeaderProps).toHaveBeenLastCalledWith(
        expect.objectContaining({
          hasExternalMobileFilters: false,
          mobileSearch: expect.objectContaining({ ariaLabel: 'Search hub meters' }),
        })
      );

      rerender(
        <MeterReadingsBoard
          user={{ roleId: 'vertical_editor' }}
          verticals={{ BILLING: { id: 'BILLING' } }}
          permissions={{
            canAccessMeterReadings: true,
            canRead: true,
            canCreateMeterReadings: true,
            canUpdateMeterReadings: true,
            canDeleteMeterReadings: false,
          }}
        />
      );
      const navTab = screen.getByRole('tab', { name: 'Navigator' });
      expect(navTab).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Capture' })).toBeInTheDocument();

      fireEvent.click(navTab);
      expect(mockMasterPageHeaderProps).toHaveBeenLastCalledWith(
        expect.objectContaining({
          hasExternalMobileFilters: true,
          mobileSearch: null,
        })
      );
    } finally {
      mockLayoutShell.isDesktop = true;
      mockLayoutShell.isMobile = false;
    }
  });
});
