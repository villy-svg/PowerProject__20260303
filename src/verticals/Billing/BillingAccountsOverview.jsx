import React from 'react';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import RBACManageButton from '../../components/ui/RBACManageButton';
import BillingAccessDenied from './BillingAccessDenied';
import MeterReadingsNavigator from './MeterReadingsNavigator';
import './MeterReadingsBoard.css';

/**
 * BillingAccountsOverview
 *
 * Default landing view for the Billing vertical (header button: "Accounts").
 * Surfaces the live Partner/Account rollup lens (Sub-Runbook 1E) across all hubs.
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
  const canAccess =
    permissions?.canAccessMeterReadings !== false &&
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
        description="Partner & client relationship view across billing operations"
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
            {permissions?.canAccessConfig && (
              <button
                type="button"
                className="halo-button master-action-btn"
                onClick={() => setActiveVertical('billing_partner_management')}
              >
                Manage Partners
              </button>
            )}
            <button
              type="button"
              className="halo-button master-action-btn"
              onClick={() => setActiveVertical('meter_readings')}
            >
              Open Meter Readings
            </button>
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

      <MeterReadingsNavigator defaultLens="by_partner" />
    </div>
  );
};

export default BillingAccountsOverview;
