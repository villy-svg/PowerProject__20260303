// @prod-critical
import React, { useState, useRef, useMemo, useCallback } from 'react';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import RBACManageButton from '../../components/ui/RBACManageButton';
import InlineNavTray from '../../components/ui/InlineNavTray';
import { IconBoards, IconCamera } from '../../components/ui/Icons';
import { BoardViewToggle, DataOperationsDropdown } from '../../components/ui/board-menu';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import { useAppNavigation } from '../../app/contexts/AppNavigationContext';
import BillingAccessDenied from './BillingAccessDenied';
import MeterReadingsNavigator from './MeterReadingsNavigator';
import MeterReadingCapture from './MeterReadingCapture';
import './MeterReadingsBoard.css';

/**
 * MeterReadingsBoard
 * Guarded feature board for Billing -> Meter Readings (`meter_readings`).
 * Focused strictly on readings:
 *   - Capture (Contributor+): mobile-first field operator capture & WhatsApp share
 *   - Navigator (Viewer+): all-hubs readings review, rollups, and exports
 * Hub Meters Setup lives on its own separate `MeterSetupBoard` with dedicated RBAC.
 */
const MeterReadingsBoard = ({
  user,
  permissions,
  verticals,
  activeVertical,
  setActiveVertical,
  onShowBottomNav,
  isSubSidebarOpen,
  setIsSubSidebarOpen,
  isMainSidebarOpen,
  onTrayVisibilityChange,
}) => {
  const { isMobile } = useLayoutShell();
  const {
    isMobileMenuOpen,
    setIsMobileMenuOpen,
    setIsSearchOpen,
  } = useAppNavigation();
  const billingId = verticals?.BILLING?.id || 'BILLING';
  const isMasterAdmin = user?.roleId === 'master_admin';
  const canAccess =
    permissions?.canAccessMeterReadings !== false &&
    (permissions?.canReadMeterReadings ?? permissions?.canRead) !== false;
  const canReview = Boolean(
    (permissions?.canUpdateMeterReadings ?? permissions?.canUpdate) ||
    (permissions?.canDeleteMeterReadings ?? permissions?.canDelete) ||
    isMasterAdmin
  );
  // Contributors (and above) can capture meter readings; Viewers remain read-only on Navigator
  const canCapture = Boolean(
    (permissions?.canCreateMeterReadings ?? permissions?.canCreate) || canReview
  );

  // Field operators (Contributors) only need Capture on phone — hide Navigator & top toggle
  const hideNavigatorOnPhone = isMobile && canCapture && !canReview;

  const availableTabs = useMemo(() => {
    const tabs = [];
    if (!hideNavigatorOnPhone) {
      tabs.push({ value: 'navigator', label: 'Navigator' });
    }
    if (canCapture) {
      tabs.push({ value: 'capture', label: 'Capture' });
    }
    return tabs;
  }, [canCapture, hideNavigatorOnPhone]);

  // Field operators (Contributors) land directly on Capture; Editors/Admins/Viewers land on Navigator
  const [activeTab, setActiveTab] = useState(() =>
    canCapture && !canReview ? 'capture' : 'navigator'
  );
  const resolvedTab = availableTabs.some((t) => t.value === activeTab)
    ? activeTab
    : availableTabs[0]?.value || 'navigator';
  const showTabToggle = availableTabs.length > 1;
  const [captureSearch, setCaptureSearch] = useState('');
  const [navFilterCount, setNavFilterCount] = useState(0);
  // Consolidates Export CSV / Bulk Import into a single quiet header dropdown
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const navActionsRef = useRef(null);

  const handleTabChange = useCallback(
    (nextTab) => {
      setActiveTab(nextTab);
      setIsMobileMenuOpen?.(false);
      setIsSearchOpen?.(false);
    },
    [setIsMobileMenuOpen, setIsSearchOpen]
  );

  const mobileTrayItems = useMemo(
    () =>
      availableTabs.map((t) => ({
        ...t,
        icon: t.value === 'capture' ? <IconCamera size={15} /> : <IconBoards size={15} />,
      })),
    [availableTabs]
  );

  const captureMobileSearch = useMemo(
    () => ({
      value: captureSearch,
      onChange: setCaptureSearch,
      placeholder: 'Search meter or partner…',
      ariaLabel: 'Search hub meters',
    }),
    [captureSearch]
  );

  if (!canAccess) {
    return (
      <BillingAccessDenied message="You do not have permission to access Meter Readings. Contact your Master Admin to request Billing → Meter Readings access." />
    );
  }

  const headerDescription =
    resolvedTab === 'capture'
      ? 'Capture monthly meter readings and share to WhatsApp'
      : 'Hub meter readings and partner rollups';

  return (
    <div className="meter-readings-board">
      <MasterPageHeader
        title="Meter Readings"
        description={headerDescription}
        hideSearchBar={true}
        user={user}
        permissions={permissions}
        verticals={verticals}
        activeVertical={activeVertical}
        setActiveVertical={setActiveVertical}
        onShowBottomNav={onShowBottomNav}
        isSubSidebarOpen={isSubSidebarOpen}
        onSidebarToggle={setIsSubSidebarOpen}
        isSidebarOpen={isMainSidebarOpen}
        onTrayVisibilityChange={onTrayVisibilityChange}
        mobileSearch={resolvedTab === 'capture' ? captureMobileSearch : null}
        hasExternalMobileFilters={resolvedTab === 'navigator'}
        mobileFilterCount={resolvedTab === 'navigator' ? navFilterCount : 0}
        leftActions={
          showTabToggle ? (
            <BoardViewToggle
              options={availableTabs}
              value={resolvedTab}
              onChange={handleTabChange}
              ariaLabel="Meter Readings workspace sections"
            />
          ) : null
        }
        rightActions={
          <>
            {resolvedTab === 'navigator' && (
              <DataOperationsDropdown
                label="Actions"
                isOpen={actionsMenuOpen}
                onToggle={setActionsMenuOpen}
              >
                <button
                  type="button"
                  className="master-action-btn"
                  onClick={() => {
                    navActionsRef.current?.exportCsv();
                    setActionsMenuOpen(false);
                  }}
                >
                  Export CSV
                </button>
                {isMasterAdmin && (
                  <button
                    type="button"
                    className="master-action-btn"
                    onClick={() => {
                      navActionsRef.current?.openBulkImport();
                      setActionsMenuOpen(false);
                    }}
                  >
                    Bulk Import
                  </button>
                )}
              </DataOperationsDropdown>
            )}
            {isMasterAdmin && (
              <RBACManageButton
                user={user}
                verticalId={billingId}
                featureId="canAccessMeterReadings"
                label="Meter Readings"
              />
            )}
          </>
        }
      />

      {/* Blended side-by-side section tray on mobile (Editor+ only; Contributors stay Capture-only) */}
      {isMobile && showTabToggle && (
        <InlineNavTray
          items={mobileTrayItems}
          value={resolvedTab}
          onChange={handleTabChange}
          ariaLabel="Meter Readings workspace sections"
          className="meter-readings-tab-bar"
        />
      )}

      {resolvedTab === 'capture' ? (
        <MeterReadingCapture
          user={user}
          canReview={canReview}
          search={captureSearch}
          onSearchChange={setCaptureSearch}
          hideInlineSearch={isMobile}
        />
      ) : (
        <MeterReadingsNavigator
          user={user}
          canReview={canReview}
          defaultLens="by_hub"
          actionsRef={navActionsRef}
          hideDesktopExport={true}
          externalFiltersOpen={isMobile ? isMobileMenuOpen : undefined}
          onExternalFiltersOpenChange={isMobile ? setIsMobileMenuOpen : undefined}
          onActiveFilterCountChange={setNavFilterCount}
        />
      )}
    </div>
  );
};

export default MeterReadingsBoard;

