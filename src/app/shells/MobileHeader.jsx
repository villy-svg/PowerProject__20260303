/**
 * MobileHeader.jsx
 *
 * Mobile-only header component. Features:
 * - Sticky scroll-aware show/hide (Chrome-style)
 * - Mobile Action Tray (bottom pill bar with Home, Board Switcher, Filters/Menu, Add)
 * - Body scroll lock when menu is open
 * - Full-screen overlay menu (slides down from top)
 * - Custom Board Switcher Sub-Tray directly above the tray
 * - Unified Filters overlay rendering the vertical's column checkboxes
 *
 * DOES NOT INCLUDE:
 * - Inline menu row (that's desktop-only)
 * - Description text (hidden on mobile for space)
 *
 * Skill compliance:
 * - adaptive-ui-strategy §4 Mobile Interactions (Touch)
 * - adaptive-ui-strategy §5 Mobile Layout
 * - master-header-system §1-5
 */

import React from 'react';
import {
  IconHome,
  IconPlus,
  IconBoards,
  IconFilter,
  IconSearch,
  IconLock,
} from '../../components/ui/Icons';
import MasterHeaderMenu from '../../components/layout/MasterHeaderMenu';
import MobileFilterSheet from '../../components/ui/MobileFilterSheet';
import SearchBar from '../../components/ui/SearchBar';
import '../../components/layout/BottomNav.css';
import { useAppNavigation } from '../contexts/AppNavigationContext';
import { EMPLOYEE_NAV_ITEMS, HUB_NAV_ITEMS, BILLING_NAV_ITEMS } from '../../constants/verticalFeatures';

const MobileHeader = ({
  title,
  expandedLeft,
  expandedRight,
  isScrollVisible,
  isSubSidebarOpen,
  onSidebarToggle,
  canAdd,
  onAddClick,
  addLabel,
  isTaskModalOpen,
  onShowBottomNav,
  hideMenuClose,
  isSidebarOpen,
  // New props forwarded from MasterPageHeader
  SidebarComponent,
  onFilterChange,
  onReset,
  onBatchFilter,
  filters,
  tasks,
  setActiveVertical,
  activeVertical,
  permissions,
  user,
  verticals,
  // Optional records-mode props
  searchRecords,
  recordType,
  searchPlaceholder,
  searchScopeLabel,
  onSearchSelect,
  onSearchEdit,
  onSearchGoTo,
  onSearchQueryChange,
  hideSearchBar,
  // Global mobile bottom-sheet Filters / Search props
  mobileSearch = null,
  mobileFilterContent = null,
  mobileFilterCount = 0,
  hasExternalMobileFilters = false,
  mobileBottomAction = 'auto',
}) => {
  const hasInlineExpandedMenu = !!(expandedLeft || expandedRight || SidebarComponent);
  const hasInternalFilters = hasInlineExpandedMenu || Boolean(mobileFilterContent);
  const hasFilterAction = hasInternalFilters || Boolean(hasExternalMobileFilters);
  const hasMobileSearch = Boolean(mobileSearch);
  const useSearchBottomAction =
    mobileBottomAction === 'search' ||
    (mobileBottomAction === 'auto' && !hasFilterAction && hasMobileSearch);
  const hasThirdAction = useSearchBottomAction ? hasMobileSearch : hasFilterAction;

  // Overlay states lifted to AppNavigationContext so Android hardware back dismisses them.
  const {
    isMobileMenuOpen: isMenuOpen,
    setIsMobileMenuOpen: setIsMenuOpen,
    isMobileBoardSubTrayOpen: isBoardSubTrayOpen,
    setIsMobileBoardSubTrayOpen: setIsBoardSubTrayOpen,
    isSearchOpen,
    setIsSearchOpen,
    showBottomNavOverlay,
  } = useAppNavigation();

  const hasActiveSearchQuery = Boolean(mobileSearch?.value && String(mobileSearch.value).trim());
  const isFilterBtnActive =
    isMenuOpen || mobileFilterCount > 0 || (hasFilterAction && hasActiveSearchQuery);
  const isSearchBtnActive = isSearchOpen || hasActiveSearchQuery;

  // No-op body scroll lock: Mobile menu is now inline and scrolls naturally with the page.

  // ─── Compute available boards for active vertical ─────────────────
  const hubId = verticals?.CHARGING_HUBS?.id || 'CHARGING_HUBS';
  const getBoardsForActiveVertical = () => {
    const empId = verticals?.EMPLOYEES?.id || 'EMPLOYEES';
    const billingId = verticals?.BILLING?.id || 'BILLING';
    const clientId = verticals?.CLIENTS?.id || 'CLIENTS';

    const isHub = activeVertical === hubId || ['hub_tasks', 'daily_hub_tasks', 'daily_task_templates', 'escalation_tasks'].includes(activeVertical);
    const isEmp = activeVertical === empId || ['employee_tasks', 'employee_rules_board', 'employee_attendance_board', 'employee_leave_wallet', 'attendance_self_service'].includes(activeVertical);
    const isBilling = activeVertical === billingId || BILLING_NAV_ITEMS.some((item) => item.id === activeVertical);
    const isClient = activeVertical === clientId || ['client_tasks', 'leads_funnel'].includes(activeVertical);

    const list = [];
    if (isHub) {
      HUB_NAV_ITEMS.forEach(({ id, label, permissionKey, locked }) => {
        if (permissions?.[permissionKey] !== false) {
          list.push({ id, label, locked: Boolean(locked) });
        }
      });
    } else if (isEmp) {
      // Match desktop sub-sidebar order: Employees Records Manager first, then EMPLOYEE_NAV_ITEMS
      if (permissions?.canAccessEmployees !== false) {
        list.push({ id: empId, label: 'Employees' });
      }
      EMPLOYEE_NAV_ITEMS.forEach(({ id, label, permissionKey, locked }) => {
        if (permissions?.[permissionKey] !== false) {
          list.push({ id, label, locked: Boolean(locked) });
        }
      });
    } else if (isBilling) {
      // Match desktop sub-sidebar order: Accounts overview first, then BILLING_NAV_ITEMS
      list.push({ id: billingId, label: 'Accounts' });
      BILLING_NAV_ITEMS.forEach(({ id, label, permissionKey, locked }) => {
        if (permissions?.[permissionKey] !== false) {
          list.push({ id, label, locked: Boolean(locked) });
        }
      });
    } else if (isClient) {
      if (permissions?.canAccessClientTasks !== false) {
        list.push({ id: 'client_tasks', label: 'Client Tasks' });
      }
      if (permissions?.canAccessLeadsFunnel !== false) {
        list.push({ id: 'leads_funnel', label: 'Leads Funnel' });
      }
      if (permissions?.canAccessClients !== false) {
        list.push({ id: clientId, label: 'Clients List' });
      }
    }
    return list;
  };

  const boards = getBoardsForActiveVertical();

  // ─── Compute header visibility ────────────────────────────────────
  const isHeaderHidden = !isScrollVisible && !isMenuOpen && !isSearchOpen && !isSubSidebarOpen && !isSidebarOpen && !isBoardSubTrayOpen;

  return (
    <>
      <header className={`master-page-header mobile-header-shell ${isHeaderHidden ? 'header-hidden' : ''}`}>
        {/* Row 1: Title (compact on mobile) */}
        <div className="header-row-1">
          <h1>{title}</h1>
        </div>

        {/* Row 2: Description — HIDDEN on mobile (adaptive-ui-strategy §6) */}

        {/* Row 2.5: Search Bar — inline below title so it stays clear of the soft keyboard */}
        {!hideSearchBar && (
          <SearchBar
            context="board"
            records={searchRecords}
            recordType={recordType}
            placeholder={searchPlaceholder}
            scopeLabel={searchScopeLabel}
            onSelect={onSearchSelect}
            onEdit={onSearchEdit}
            onGoTo={onSearchGoTo}
            onQueryChange={onSearchQueryChange}
          />
        )}
      </header>

      {/* Global Filters Bottom Sheet (opens from bottom like MobileProfileSheet across all boards) */}
      {hasInternalFilters && (
        <MobileFilterSheet
          isOpen={isMenuOpen}
          onClose={() => setIsMenuOpen(false)}
          title={hasMobileSearch ? 'Search & Filters' : 'Filters'}
          search={mobileSearch}
        >
          {mobileFilterContent}
          {hasInlineExpandedMenu && (
            <MasterHeaderMenu
              expandedLeft={expandedLeft}
              expandedRight={expandedRight}
              onClose={() => setIsMenuOpen(false)}
              hideCloseButton={true}
              isVisible={isMenuOpen}
              SidebarComponent={SidebarComponent}
              onFilterChange={onFilterChange}
              onReset={onReset}
              onBatchFilter={onBatchFilter}
              filters={filters}
              tasks={tasks}
              permissions={permissions}
              user={user}
              activeVertical={activeVertical}
              setActiveVertical={setActiveVertical}
            />
          )}
        </MobileFilterSheet>
      )}

      {/* Global Bottom Search Sheet (for boards whose 3rd bottom-bar action is Search) */}
      {useSearchBottomAction && hasMobileSearch && (
        <MobileFilterSheet
          isOpen={isSearchOpen}
          onClose={() => setIsSearchOpen(false)}
          title="Search"
          search={mobileSearch}
          autoFocusSearch={true}
        />
      )}

      {/* SUB-TRAY BACKDROP MASK */}
      {isBoardSubTrayOpen && boards.length > 0 && (
        <div
          className="sub-tray-backdrop"
          onClick={() => setIsBoardSubTrayOpen(false)}
        />
      )}

      {/* BOARD SWITCHER FLOATING SUB-TRAY SHEET */}
      {isBoardSubTrayOpen && boards.length > 0 && (
        <div className={`mobile-board-sub-tray ${isHeaderHidden ? 'tray-hidden' : ''}`}>
          <div className="mobile-board-sub-tray-header">
            <h4>Select Task Board</h4>
            <button 
              className="sub-tray-close-btn"
              onClick={() => setIsBoardSubTrayOpen(false)}
              title="Close Board Switcher"
            >
              ✕
            </button>
          </div>
          <div className="mobile-board-sub-tray-content custom-scrollbar">
            {boards.map(board => {
              const isLocked = Boolean(board.locked);
              const isActive = !isLocked && (
                activeVertical === board.id ||
                (board.id === 'hub_tasks' && activeVertical === hubId)
              );
              return (
                <button
                  key={board.id}
                  type="button"
                  disabled={isLocked}
                  aria-disabled={isLocked}
                  title={isLocked ? 'Coming Soon / Locked' : undefined}
                  className={`sub-tray-option-btn ${isActive ? 'active' : ''} ${isLocked ? 'locked' : ''}`}
                  onClick={() => {
                    if (isLocked) return;
                    setActiveVertical(board.id);
                    setIsBoardSubTrayOpen(false);
                  }}
                >
                  <span className="option-label">{board.label}</span>
                  {isLocked ? (
                    <IconLock className="sub-tray-lock-icon" size={14} />
                  ) : (
                    isActive && <span className="active-dot" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* MOBILE ACTION TRAY (bottom pill bar) */}
      <div className={`mobile-action-tray ${isHeaderHidden ? 'tray-hidden' : ''}`}>
        <div className="bottom-nav-container mobile-action-tray-container">
          {/* Home / Switch Vertical */}
          <button
            className={`nav-item mobile-tray-btn ${showBottomNavOverlay ? 'active' : ''}`}
            title="Switch Vertical"
            onClick={() => { 
              if (onShowBottomNav) onShowBottomNav(); 
              setIsBoardSubTrayOpen(false);
              setIsMenuOpen(false);
              setIsSearchOpen?.(false);
            }}
          >
            <div className="icon-wrapper">
              <IconHome size={16} strokeWidth={showBottomNavOverlay ? 2.2 : 1.8} />
            </div>
            <span className="nav-label">Switch</span>
          </button>

          {/* Board Switcher Toggle (Icon 1) */}
          <button
            className={`nav-item mobile-tray-btn ${isBoardSubTrayOpen ? 'active' : ''} ${boards.length === 0 ? 'disabled' : ''}`}
            onClick={() => {
              if (boards.length === 0) return;
              const nextState = !isBoardSubTrayOpen;
              setIsBoardSubTrayOpen(nextState);
              if (nextState) {
                setIsMenuOpen(false);
                setIsSearchOpen?.(false);
              }
            }}
            title="Select Board"
          >
            <div className="icon-wrapper">
              <IconBoards size={16} strokeWidth={isBoardSubTrayOpen ? 2.2 : 1.8} />
            </div>
            <span className="nav-label">Boards</span>
          </button>

          {/* Contextual 3rd Action: Filters Bottom Sheet OR Search Bottom Sheet */}
          {useSearchBottomAction ? (
            <button
              className={`nav-item mobile-tray-btn ${isSearchBtnActive ? 'active' : ''} ${!hasThirdAction ? 'disabled' : ''}`}
              onClick={() => {
                if (!hasThirdAction) return;
                const nextSearchState = !isSearchOpen;
                setIsSearchOpen?.(nextSearchState);
                setIsBoardSubTrayOpen(false);
                setIsMenuOpen(false);
              }}
              title="Search"
            >
              <div className="icon-wrapper">
                <IconSearch size={16} strokeWidth={isSearchBtnActive ? 2.2 : 1.8} />
              </div>
              <span className="nav-label">Search</span>
            </button>
          ) : (
            <button
              className={`nav-item mobile-tray-btn ${isFilterBtnActive ? 'active' : ''} ${!hasThirdAction ? 'disabled' : ''}`}
              onClick={() => {
                if (!hasThirdAction) return;
                const nextMenuState = !isMenuOpen;
                setIsMenuOpen(nextMenuState);
                setIsBoardSubTrayOpen(false);
                setIsSearchOpen?.(false);
                if (nextMenuState && onSidebarToggle) onSidebarToggle(false);
              }}
              title="Toggle Filters"
            >
              <div className="icon-wrapper">
                <IconFilter size={16} strokeWidth={isFilterBtnActive ? 2.2 : 1.8} />
              </div>
              <span className="nav-label">Filters</span>
            </button>
          )}

          {/* Add Button — directly opens the Add Task / Add Record modal */}
          <button
            className={`nav-item mobile-tray-btn mobile-add-btn ${isTaskModalOpen ? 'active' : ''} ${!canAdd ? 'disabled' : ''}`}
            onClick={() => {
              if (!canAdd) return;
              setIsBoardSubTrayOpen(false);
              setIsMenuOpen(false);
              setIsSearchOpen?.(false);
              if (onAddClick) onAddClick();
            }}
            title={addLabel || 'Add'}
          >
            <div className="icon-wrapper">
              <IconPlus size={16} strokeWidth={isTaskModalOpen ? 2.2 : 1.8} />
            </div>
            <span className="nav-label">Add</span>
          </button>
        </div>
      </div>
    </>
  );
};

export default MobileHeader;
