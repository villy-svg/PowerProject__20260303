// @prod-critical
import React, { useRef } from 'react';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import RBACManageButton from '../../components/ui/RBACManageButton';
import { IconPlus } from '../../components/ui/Icons';
import BillingAccessDenied from './BillingAccessDenied';
import HubMetersSetup from './HubMetersSetup';
import {
  canAccessMeterSetup,
  canCreateMeters as checkCanCreateMeters,
} from './utils/billingFormatters';
import './BillingDirectory.css';
import './MeterReadingsBoard.css';

/**
 * MeterSetupBoard
 *
 * Dedicated guarded feature board for Billing -> Meter Setup (`meter_setup`).
 * Governed independently by `canAccessMeterSetup` (and its CRUD flags) across
 * both frontend UI and Postgres RLS (`get_billing_meter_setup_permission_level`).
 */
const MeterSetupBoard = ({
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
  const billingId = verticals?.BILLING?.id || 'BILLING';
  const isMasterAdmin = user?.roleId === 'master_admin';
  const canAccess = canAccessMeterSetup(permissions);
  const canCreateMeters = checkCanCreateMeters(permissions, user);
  const setupActionsRef = useRef(null);

  if (!canAccess) {
    return (
      <BillingAccessDenied message="You do not have permission to access Meter Setup. Contact your Master Admin to request Billing → Meter Setup access." />
    );
  }

  return (
    <div className="meter-readings-board">
      <MasterPageHeader
        title="Meter Setup"
        description="Manage hub meter registries, walking order, and meter lifecycle"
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
        canAdd={canCreateMeters}
        onAddClick={() => setupActionsRef.current?.openAddModal()}
        addLabel="Add Meter"
        rightActions={
          <>
            {canCreateMeters && (
              <>
                <button
                  type="button"
                  className="sys-btn-ghost master-action-btn"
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
                featureId="canAccessMeterSetup"
                label="Meter Setup"
              />
            )}
          </>
        }
      />

      <HubMetersSetup
        user={user}
        permissions={permissions}
        actionsRef={setupActionsRef}
        hideDesktopHeaderActions={true}
      />
    </div>
  );
};

export default MeterSetupBoard;
