import React from 'react';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import MobileHeader from './MobileHeader';
import MobileBottomNav from './MobileBottomNav';
import MobileSidebar from './MobileSidebar';
import ConfigBottomNav from '../../components/layout/ConfigBottomNav';

const mockNavState = {
  isMobileMenuOpen: false,
  setIsMobileMenuOpen: vi.fn(),
  isMobileBoardSubTrayOpen: false,
  setIsMobileBoardSubTrayOpen: vi.fn(),
  showBottomNavOverlay: false,
  searchProps: null,
  isSearchOpen: false,
  setIsSearchOpen: vi.fn(),
  activeVertical: 'EMPLOYEES',
  setActiveVertical: vi.fn(),
};

vi.mock('../contexts/AppNavigationContext', () => ({
  useAppNavigation: () => mockNavState,
  useBackButtonClose: vi.fn(),
}));

vi.mock('../contexts/TaskBoardContext', () => ({
  useTaskBoard: () => ({ tasks: [] }),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u-1', roleId: 'master_admin', seniority: 100 } }),
}));

vi.mock('../../hooks/useScrollDirection', () => ({
  useScrollDirection: () => true,
}));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.clearAllMocks();
});

const sampleEmployees = [
  { id: 'emp-1', full_name: 'Asha Verma', badge_id: 'PP-001', role_code: 'MGR' },
  { id: 'emp-2', full_name: 'Ravi Kumar', badge_id: 'PP-002', role_code: 'EXE' },
];

describe('MobileHeader inline SearchBar', () => {
  it('renders SearchBar in records mode and wires select, edit, and goto callbacks', () => {
    const onSearchSelect = vi.fn();
    const onSearchEdit = vi.fn();
    const onSearchGoTo = vi.fn();

    render(
      <MobileHeader
        title="Employee Records Manager"
        isScrollVisible={true}
        activeVertical="EMPLOYEES"
        verticals={{ EMPLOYEES: { id: 'EMPLOYEES' } }}
        permissions={{ canAccessEmployees: true }}
        searchRecords={sampleEmployees}
        recordType="Employees"
        onSearchSelect={onSearchSelect}
        onSearchEdit={onSearchEdit}
        onSearchGoTo={onSearchGoTo}
      />
    );

    const input = screen.getByPlaceholderText(/search employees records/i);
    expect(input).toBeInTheDocument();

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Asha' } });
    act(() => {
      vi.advanceTimersByTime(300);
    });

    expect(screen.getByText('PP-001')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Go to Card' }));
    expect(onSearchGoTo).toHaveBeenCalledWith(sampleEmployees[0]);

    // Re-open search to test Edit callback
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Ravi' } });
    act(() => {
      vi.advanceTimersByTime(300);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Edit Record' }));
    expect(onSearchEdit).toHaveBeenCalledWith(sampleEmployees[1]);
  });

  it('omits SearchBar when hideSearchBar is true', () => {
    render(
      <MobileHeader
        title="Employee Rules"
        isScrollVisible={true}
        hideSearchBar={true}
        activeVertical="employee_rules_board"
        verticals={{ EMPLOYEES: { id: 'EMPLOYEES' } }}
      />
    );

    expect(screen.queryByRole('search')).not.toBeInTheDocument();
  });

  it('calls onAddClick directly when tapping +Add in bottom bar without opening a Quick Actions menu', () => {
    const onAddClick = vi.fn();

    render(
      <MobileHeader
        title="Hub Task Board"
        isScrollVisible={true}
        canAdd={true}
        onAddClick={onAddClick}
        addLabel="Add Task"
        activeVertical="hub_tasks"
        verticals={{ CHARGING_HUBS: { id: 'CHARGING_HUBS' } }}
        expandedRight={<button type="button">Export Tasks</button>}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /add/i }));

    expect(onAddClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Quick Actions')).not.toBeInTheDocument();
    expect(screen.queryByText('Data Operations')).not.toBeInTheDocument();
  });

  it('opens Filters in a global BottomSheet for boards with filter controls', () => {
    mockNavState.isMobileMenuOpen = true;
    try {
      render(
        <MobileHeader
          title="Hub Task Board"
          isScrollVisible={true}
          hideSearchBar={true}
          activeVertical="hub_tasks"
          verticals={{ CHARGING_HUBS: { id: 'CHARGING_HUBS' } }}
          expandedLeft={<button type="button">Active Filter Pill</button>}
        />
      );

      expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument();
      const sheet = screen.getByRole('dialog', { name: 'Filters' });
      expect(sheet).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Active Filter Pill' })).toBeInTheDocument();
    } finally {
      mockNavState.isMobileMenuOpen = false;
    }
  });

  it('replaces Filters with Search in the bottom bar when a board provides mobileSearch without filters', () => {
    const onChange = vi.fn();
    mockNavState.isSearchOpen = false;

    const { rerender } = render(
      <MobileHeader
        title="Meter Readings"
        isScrollVisible={true}
        hideSearchBar={true}
        activeVertical="meter_readings"
        verticals={{ BILLING: { id: 'BILLING' } }}
        mobileSearch={{
          value: '',
          onChange,
          placeholder: 'Search meter or partner…',
          ariaLabel: 'Search hub meters',
        }}
      />
    );

    expect(screen.queryByRole('button', { name: /filters/i })).not.toBeInTheDocument();
    const searchBtn = screen.getByRole('button', { name: /search/i });
    fireEvent.click(searchBtn);
    expect(mockNavState.setIsSearchOpen).toHaveBeenCalledWith(true);

    mockNavState.isSearchOpen = true;
    try {
      rerender(
        <MobileHeader
          title="Meter Readings"
          isScrollVisible={true}
          hideSearchBar={true}
          activeVertical="meter_readings"
          verticals={{ BILLING: { id: 'BILLING' } }}
          mobileSearch={{
            value: '',
            onChange,
            placeholder: 'Search meter or partner…',
            ariaLabel: 'Search hub meters',
          }}
        />
      );

      const input = screen.getByLabelText('Search hub meters');
      fireEvent.change(input, { target: { value: 'YuMa' } });
      expect(onChange).toHaveBeenCalledWith('YuMa');
    } finally {
      mockNavState.isSearchOpen = false;
    }
  });
});

describe('MobileBottomNav Billing & tray routing', () => {
  it('replaces Search with Billing on Dashboard and keeps Billing in vertical overlay mode', () => {
    const { rerender } = render(
      <MobileBottomNav
        activeVertical={null}
        setActiveVertical={vi.fn()}
        onMenuClick={vi.fn()}
        showOverlay={false}
        user={{ roleId: 'master_admin' }}
        permissions={{ scope: 'global', canUpdate: true, canDelete: true }}
      />
    );

    expect(screen.getByText('Billing')).toBeInTheDocument();
    expect(screen.queryByText('Search')).not.toBeInTheDocument();

    rerender(
      <MobileBottomNav
        activeVertical="meter_readings"
        setActiveVertical={vi.fn()}
        onMenuClick={vi.fn()}
        showOverlay={true}
        onCloseOverlay={vi.fn()}
        user={{ roleId: 'master_admin' }}
        permissions={{ scope: 'global', canUpdate: true, canDelete: true }}
      />
    );

    const billingBtn = screen.getByRole('button', { name: /billing/i });
    expect(billingBtn).toBeInTheDocument();
    expect(billingBtn).toHaveClass('active');
    expect(screen.queryByText('Search')).not.toBeInTheDocument();
  });

  it('opens Meter Readings directly for all roles with access on phone (contributors, editors, master admins)', () => {
    const setActiveVertical = vi.fn();
    const onCloseOverlay = vi.fn();

    const { rerender } = render(
      <MobileBottomNav
        activeVertical={null}
        setActiveVertical={setActiveVertical}
        onMenuClick={vi.fn()}
        onCloseOverlay={onCloseOverlay}
        user={{
          roleId: 'vertical_contributor',
          assignedVerticals: ['BILLING'],
          verticalPermissions: { BILLING: { level: 'contributor', features: {} } },
        }}
        permissions={{ scope: 'assigned', canRead: true, canCreate: true, canUpdate: false, canDelete: false }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /billing/i }));
    expect(setActiveVertical).toHaveBeenLastCalledWith('meter_readings');
    expect(onCloseOverlay).toHaveBeenCalledTimes(1);

    rerender(
      <MobileBottomNav
        activeVertical={null}
        setActiveVertical={setActiveVertical}
        onMenuClick={vi.fn()}
        user={{
          roleId: 'vertical_editor',
          assignedVerticals: ['BILLING'],
          verticalPermissions: { BILLING: { level: 'editor', features: {} } },
        }}
        permissions={{ scope: 'assigned', canRead: false, canUpdate: false, canDelete: false }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /billing/i }));
    expect(setActiveVertical).toHaveBeenLastCalledWith('meter_readings');

    rerender(
      <MobileBottomNav
        activeVertical={null}
        setActiveVertical={setActiveVertical}
        onMenuClick={vi.fn()}
        user={{ roleId: 'master_admin' }}
        permissions={{ scope: 'global', canRead: true, canUpdate: true, canDelete: true }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /billing/i }));
    expect(setActiveVertical).toHaveBeenLastCalledWith('meter_readings');
  });

  it('falls back to Billing Accounts overview on phone when Meter Readings access is explicitly revoked', () => {
    const setActiveVertical = vi.fn();

    render(
      <MobileBottomNav
        activeVertical={null}
        setActiveVertical={setActiveVertical}
        onMenuClick={vi.fn()}
        user={{
          roleId: 'vertical_editor',
          assignedVerticals: ['BILLING'],
          verticalPermissions: {
            BILLING: { level: 'editor', features: { canAccessMeterReadings: 'none' } },
          },
        }}
        permissions={{ scope: 'assigned', canRead: true, canUpdate: true }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /billing/i }));
    expect(setActiveVertical).toHaveBeenLastCalledWith('BILLING');
  });

  it('hides Billing when locked or unassigned', () => {
    const { rerender } = render(
      <MobileBottomNav
        activeVertical={null}
        setActiveVertical={vi.fn()}
        onMenuClick={vi.fn()}
        verticals={{ BILLING: { id: 'BILLING', locked: true } }}
        permissions={{ scope: 'global' }}
      />
    );

    expect(screen.queryByText('Billing')).not.toBeInTheDocument();

    rerender(
      <MobileBottomNav
        activeVertical={null}
        setActiveVertical={vi.fn()}
        onMenuClick={vi.fn()}
        verticals={{ BILLING: { id: 'BILLING', locked: false } }}
        user={{ roleId: 'vertical_contributor', assignedVerticals: ['CHARGING_HUBS'] }}
        permissions={{ scope: 'assigned' }}
      />
    );

    expect(screen.queryByText('Billing')).not.toBeInTheDocument();
  });
});

describe('Associated mobile trays (MobileSidebar & ConfigBottomNav)', () => {
  it('excludes unlocked Billing from MobileSidebar Apps while keeping Partners in Management', () => {
    render(
      <MobileSidebar
        isOpen={true}
        onClose={vi.fn()}
        activeVertical={null}
        setActiveVertical={vi.fn()}
        user={{ roleId: 'master_admin', assignedVerticals: ['CHARGING_HUBS', 'EMPLOYEES', 'BILLING'] }}
        permissions={{ scope: 'global', canAccessConfig: true, canManageRoles: true }}
        verticalList={[
          { id: 'CHARGING_HUBS', label: 'Hubs' },
          { id: 'EMPLOYEES', label: 'Employees' },
          { id: 'BILLING', label: 'Billing' },
          { id: 'DATA_MANAGER', label: 'Data', locked: true },
        ]}
      />
    );

    expect(screen.queryByRole('button', { name: 'Billing' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Partners' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hub Admin' })).toBeInTheDocument();
  });

  it('labels the Billing config tab as Billing in ConfigBottomNav', () => {
    const setActiveSection = vi.fn();
    render(
      <ConfigBottomNav
        activeSection="partners"
        setActiveSection={setActiveSection}
        user={{ assignedVerticals: ['BILLING'] }}
        permissions={{ scope: 'assigned' }}
        verticals={{ BILLING: { id: 'BILLING', locked: false } }}
      />
    );

    const billingTab = screen.getByRole('button', { name: 'Billing' });
    expect(billingTab).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Partners' })).not.toBeInTheDocument();
    fireEvent.click(billingTab);
    expect(setActiveSection).toHaveBeenCalledWith('partners');
  });
});
