import React from 'react';
import { BILLING_NAV_ITEMS } from '../../constants/verticalFeatures';
import { IconLock } from '../../components/ui/Icons';

/**
 * BillingSubSidebar
 *
 * Vertical-specific sidebar navigation for Billing (header button: "Accounts").
 * Mirrors HubSubSidebar and EmployeeSubSidebar using shared .sub-sidebar-nav-*
 * styles in VerticalWorkspace.css so alignment, active states, and locked items
 * match every other vertical with zero custom sidebar bloat.
 */
const BillingSubSidebar = ({
  permissions = {},
  activeVertical,
  setActiveVertical,
  hideNavigation,
}) => {
  if (hideNavigation) {
    return <div className="sub-sidebar-body" />;
  }

  return (
    <div className="sub-sidebar-body">
      <nav className="sub-sidebar-nav-list" aria-label="Billing navigation">
        {BILLING_NAV_ITEMS.map(({ id, label, permissionKey, locked }) => {
          if (permissions?.[permissionKey] === false) return null;

          const isLocked = Boolean(locked);
          const isActive = !isLocked && activeVertical === id;

          return (
            <button
              key={id}
              type="button"
              disabled={isLocked}
              aria-disabled={isLocked}
              title={isLocked ? 'Coming Soon / Locked' : undefined}
              className={`halo-button sub-sidebar-nav-btn ${isActive ? 'active' : ''} ${isLocked ? 'locked' : ''}`}
              onClick={() => !isLocked && setActiveVertical(id)}
            >
              <span>{label}</span>
              {isLocked && <IconLock className="sub-sidebar-nav-lock-icon" size={14} />}
            </button>
          );
        })}
      </nav>
    </div>
  );
};

export default BillingSubSidebar;
