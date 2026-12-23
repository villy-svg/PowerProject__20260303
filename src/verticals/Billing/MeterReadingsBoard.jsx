import React, { useState, useRef, useMemo } from 'react';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import RBACManageButton from '../../components/ui/RBACManageButton';
import { BoardViewToggle, DataOperationsDropdown } from '../../components/ui/board-menu';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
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

  const availableTabs = useMemo(() => {
    const tabs = [{ value: 'navigator', label: 'Navigator' }];
    if (canCapture) {
      tabs.push({ value: 'capture', label: 'Capture' });
    }
    return tabs;
  }, [canCapture]);

  // Field operators (Contributors) land directly on Capture; Editors/Admins/Viewers land on Navigator
  const [activeTab, setActiveTab] = useState(() =>
    canCapture && !canReview ? 'capture' : 'navigator'
  );
  const resolvedTab = availableTabs.some((t) => t.value === activeTab)
    ? activeTab
    : 'navigator';
  const showTabToggle = availableTabs.length > 1;
  // Consolidates Export CSV / Bulk Import into a single quiet header dropdown
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const navActionsRef = useRef(null);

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
        leftActions={
          showTabToggle ? (
            <BoardViewToggle
              options={availableTabs}
              value={resolvedTab}
              onChange={setActiveTab}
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

      {/* MobileHeader hides Row 3 leftActions; surface section toggle cleanly on phone */}
      {isMobile && showTabToggle && (
        <div className="meter-readings-tab-bar">
          <BoardViewToggle
            options={availableTabs}
            value={resolvedTab}
            onChange={setActiveTab}
            ariaLabel="Meter Readings workspace sections"
          />
        </div>
      )}

      {resolvedTab === 'capture' ? (
        <MeterReadingCapture user={user} />
      ) : (
        <MeterReadingsNavigator
          user={user}
          canReview={canReview}
          defaultLens="by_hub"
          actionsRef={navActionsRef}
          hideDesktopExport={true}
        />
      )}
    </div>
  );
};

export default MeterReadingsBoard;
