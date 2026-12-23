import React, { useRef } from 'react';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import RBACManageButton from '../../components/ui/RBACManageButton';
import BillingAccessDenied from './BillingAccessDenied';
import BillingPartnerManagement from './BillingPartnerManagement';
import './MeterReadingsBoard.css';

/**
 * BillingAccountsOverview
 *
 * Default landing view for the Billing vertical (header button: "Accounts").
 * Acts as the canonical Accounts / Partners directory & setup page (mirroring
 * Employees -> Employee Directory and Clients -> Client Directory).
 */
const BillingAccountsOverview = ({
  user,
  permissions,
  activeVertical,
  setActiveVertical,
  verticals,
  onShowBottomNav,
  isSubSidebarOpen,
  setIsSubSidebarOpen,
  isMainSidebarOpen,
  onTrayVisibilityChange,
}) => {
  const billingId = verticals?.BILLING?.id || 'BILLING';
  const canOpenMeterReadings = permissions?.canAccessMeterReadings !== false;
  const canOpenMeterSetup = permissions?.canAccessMeterSetup !== false;
  const canManagePartners = Boolean(
    permissions?.canAccessConfig ||
    permissions?.canDeleteMeterReadings ||
    permissions?.canDeleteMeterSetup ||
    user?.roleId === 'master_admin'
  );
  const partnerActionsRef = useRef(null);
  const canAccess =
    (canOpenMeterReadings || canOpenMeterSetup) &&
    permissions?.canRead !== false;

  if (!canAccess) {
    return (
      <BillingAccessDenied message="You do not have permission to view Billing Accounts. Contact your Master Admin to request Billing access." />
    );
  }

  return (
    <div className="meter-readings-board">
      <MasterPageHeader
        title="Accounts"
        description="Client, vendor, and partner accounts directory"
        hideSearchBar={true}
        canAdd={canManagePartners}
        onAddClick={() => partnerActionsRef.current?.toggleAddForm()}
        addLabel="Add Partner"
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
        rightActions={
          <div className="u-flex-wrap-gap-8 u-items-center">
            {canOpenMeterReadings && (
              <button
                type="button"
                className="halo-button master-action-btn"
                onClick={() => setActiveVertical('meter_readings')}
              >
                Open Meter Readings
              </button>
            )}
            {canOpenMeterSetup && (
              <button
                type="button"
                className="halo-button master-action-btn"
                onClick={() => setActiveVertical('meter_setup')}
              >
                Meter Setup
              </button>
            )}
            {user?.roleId === 'master_admin' && (
              <RBACManageButton
                user={user}
                verticalId={billingId}
                label="Billing"
              />
            )}
          </div>
        }
      />

      <BillingPartnerManagement
        embedded={true}
        actionsRef={partnerActionsRef}
        user={user}
        permissions={permissions}
        setActiveVertical={setActiveVertical}
        onShowBottomNav={onShowBottomNav}
      />
    </div>
  );
};

export default BillingAccountsOverview;
