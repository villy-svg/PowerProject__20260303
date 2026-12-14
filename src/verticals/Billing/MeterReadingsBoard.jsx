import React, { useState, useRef } from 'react';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import RBACManageButton from '../../components/ui/RBACManageButton';
import { BoardViewToggle } from '../../components/ui/board-menu';
import { IconPlus } from '../../components/ui/Icons';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import BillingAccessDenied from './BillingAccessDenied';
import HubMetersSetup from './HubMetersSetup';
import MeterReadingsNavigator from './MeterReadingsNavigator';
import './MeterReadingsBoard.css';

const BOARD_TABS = [
  { value: 'navigator', label: 'Navigator' },
  { value: 'setup', label: 'Hub Meters Setup' },
];

/**
 * MeterReadingsBoard (Sub-Runbooks 1A + 1B + 1E)
 * Guarded feature board for Billing -> Meter Readings.
 * Follows Master Page Header System:
 *   - leftActions: Navigator | Hub Meters Setup (BoardViewToggle, Setup Editor+ only)
 *   - rightActions: Export CSV (on Navigator) or Bulk Import / + Add Meter (on Setup) + RBACManageButton
 *   - Mobile bottom tray: Switch, Boards, and + Add Meter
 * Zoho Draft Invoicing remains locked & plugged out (0 Zoho API calls).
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
  const canAccess =
    permissions?.canAccessMeterReadings !== false &&
    permissions?.canRead !== false;
  const isMasterAdmin = user?.roleId === 'master_admin';
  const canManageMeters = Boolean(
    permissions?.canUpdateMeterReadings ||
    permissions?.canDeleteMeterReadings ||
    isMasterAdmin
  );

  const [activeTab, setActiveTab] = useState('navigator');
  const resolvedTab = canManageMeters ? activeTab : 'navigator';
  const setupActionsRef = useRef(null);
  const navActionsRef = useRef(null);

  if (!canAccess) {
    return (
      <BillingAccessDenied message="You do not have permission to access Meter Readings. Contact your Master Admin to request Billing → Meter Readings access." />
    );
  }

  return (
    <div className="meter-readings-board">
      <MasterPageHeader
        title="Meter Readings"
        description="All-hubs meter readings navigator, partner rollups, and hub meter setup"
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
        canAdd={canManageMeters && resolvedTab === 'setup'}
        onAddClick={() => setupActionsRef.current?.openAddModal()}
        addLabel="Add Meter"
        leftActions={
          canManageMeters ? (
            <BoardViewToggle
              options={BOARD_TABS}
              value={resolvedTab}
              onChange={setActiveTab}
              ariaLabel="Meter Readings workspace sections"
            />
          ) : null
        }
        rightActions={
          <>
            {resolvedTab === 'navigator' && (
              <>
                {isMasterAdmin && (
                  <button
                    type="button"
                    className="halo-button master-action-btn"
                    onClick={() => navActionsRef.current?.openBulkImport()}
                  >
                    Bulk Import
                  </button>
                )}
                <button
                  type="button"
                  className="halo-button master-action-btn"
                  onClick={() => navActionsRef.current?.exportCsv()}
                >
                  Export CSV
                </button>
              </>
            )}
            {canManageMeters && resolvedTab === 'setup' && (
              <>
                <button
                  type="button"
                  className="halo-button master-action-btn"
                  onClick={() => setupActionsRef.current?.openBulkImport()}
                >
                  Bulk Import
                </button>
                <button
                  type="button"
                  className="halo-button master-action-btn"
                  onClick={() => setupActionsRef.current?.openAddModal()}
                >
                  <IconPlus size={14} /> Add Meter
                </button>
              </>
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
      {isMobile && canManageMeters && (
        <div className="meter-readings-tab-bar">
          <BoardViewToggle
            options={BOARD_TABS}
            value={resolvedTab}
            onChange={setActiveTab}
            ariaLabel="Meter Readings workspace sections"
          />
        </div>
      )}

      {resolvedTab === 'setup' ? (
        <HubMetersSetup
          user={user}
          permissions={permissions}
          actionsRef={setupActionsRef}
          hideDesktopHeaderActions={true}
        />
      ) : (
        <MeterReadingsNavigator
          user={user}
          defaultLens="by_hub"
          actionsRef={navActionsRef}
          hideDesktopExport={true}
        />
      )}
    </div>
  );
};

export default MeterReadingsBoard;
