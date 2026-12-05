import React from 'react';
import { BILLING_NAV_ITEMS } from '../../constants/verticalFeatures';
import RBACManageButton from '../../components/ui/RBACManageButton';

const BillingSubSidebar = ({ activeVertical, setActiveVertical, permissions, verticals, user }) => {
  const billingId = verticals?.BILLING?.id || 'BILLING';

  return (
    <div className="sub-sidebar-body">
      {BILLING_NAV_ITEMS.map((item) => {
        // Respect locked features (keeps Zoho Draft Invoicing hidden while Meter Readings is active)
        if (item.locked) return null;
        if (permissions?.[item.permissionKey] === false) return null;
        const isActive =
          activeVertical === item.id ||
          (activeVertical === billingId && item.id === 'meter_readings');

        return (
          <div key={item.id} className="billing-sub-nav-wrapper">
            <button
              type="button"
              className={`halo-button billing-sub-nav-btn ${isActive ? 'active' : ''}`}
              onClick={() => setActiveVertical(item.id)}
            >
              {item.label}
            </button>
          </div>
        );
      })}

      {user?.roleId === 'master_admin' && (
        <div className="billing-sub-rbac-footer">
          <RBACManageButton
            user={user}
            verticalId={billingId}
            featureId="canAccessMeterReadings"
            label="Meter Readings"
          />
        </div>
      )}
    </div>
  );
};

export default BillingSubSidebar;
