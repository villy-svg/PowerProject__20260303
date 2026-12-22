import React from 'react';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import MobileHeader from './MobileHeader';
import MobileBottomNav from './MobileBottomNav';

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
});

describe('MobileBottomNav Search trigger', () => {
  it('shows Search trigger on Dashboard and hides it in vertical overlay mode', () => {
    const { rerender } = render(
      <MobileBottomNav
        activeVertical={null}
        setActiveVertical={vi.fn()}
        onMenuClick={vi.fn()}
        showOverlay={false}
        permissions={{ scope: 'global' }}
      />
    );

    expect(screen.getByText('Search')).toBeInTheDocument();

    rerender(
      <MobileBottomNav
        activeVertical="EMPLOYEES"
        setActiveVertical={vi.fn()}
        onMenuClick={vi.fn()}
        showOverlay={true}
        onCloseOverlay={vi.fn()}
        permissions={{ scope: 'global' }}
      />
    );

    expect(screen.queryByText('Search')).not.toBeInTheDocument();
  });
});
