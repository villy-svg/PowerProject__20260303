import React from 'react';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import RBACManageButton from '../../components/ui/RBACManageButton';
import BillingAccessDenied from './BillingAccessDenied';
import './MeterReadingsBoard.css';

/**
 * BillingAccountsOverview
 *
 * Default landing view for the Billing vertical (header button: "Accounts").
 * Designed as the future view-by-partner/account workspace covering major
 * clients, vendors, and dual-relationship partners.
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
                className="halo-button"
                onClick={() => setActiveVertical('billing_partner_management')}
              >
                Manage Partners
              </button>
            )}
            <button
              type="button"
              className="halo-button"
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

      <section className="meter-readings-foundation-card" aria-label="Accounts Overview">
        <div className="meter-readings-foundation-header">
          <span className="meter-readings-status-pill">View by Partner · Coming Next</span>
        </div>

        <h2 className="meter-readings-foundation-title">
          Partner &amp; Client Accounts Workspace
        </h2>
        <p className="meter-readings-foundation-text">
          This default view will surface a unified breakdown by partner (covering
          invoiced clients, vendors, and dual-relationship partners) once Partner
          + Hub + Meter mapping and readings are live. Use the sub-sidebar to open{' '}
          <strong>Meter Readings</strong>, or manage your Partner directory from
          System Configuration.
        </p>
      </section>
    </div>
  );
};

export default BillingAccountsOverview;
