import React from 'react';
import { BILLING_NAV_ITEMS } from '../../constants/verticalFeatures';
import RBACManageButton from '../../components/ui/RBACManageButton';

const BillingSubSidebar = ({ activeVertical, setActiveVertical, permissions, verticals, user }) => {
  const billingId = verticals?.BILLING?.id || 'BILLING';

  return (
    <div className="sub-sidebar-body">
      {BILLING_NAV_ITEMS.map((item) => {
        if (permissions?.[item.permissionKey] === false) return null;
        const isActive = activeVertical === item.id || activeVertical === billingId;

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
            featureId="canAccessZohoInvoicing"
            label="Zoho Draft Invoicing"
          />
        </div>
      )}
    </div>
  );
};

export default BillingSubSidebar;
