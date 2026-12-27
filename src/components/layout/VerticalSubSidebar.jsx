import React from 'react';
import { IconLock } from '../ui/Icons';

/**
 * VerticalSubSidebar
 *
 * Shared vertical navigation list used by HubSubSidebar, EmployeeSubSidebar,
 * and BillingSubSidebar. Driven by *_NAV_ITEMS in src/constants/verticalFeatures.js
 * and styled by .sub-sidebar-nav-* in VerticalWorkspace.css.
 */
const VerticalSubSidebar = ({
  items = [],
  ariaLabel,
  permissions = {},
  activeVertical,
  setActiveVertical,
  hideNavigation = false,
  defaultRequireTruthy = false,
  rootActiveAliases = {},
}) => {
  if (hideNavigation) {
    return <div className="sub-sidebar-body" />;
  }

  return (
    <div className="sub-sidebar-body">
      <nav className="sub-sidebar-nav-list" aria-label={ariaLabel}>
        {items.map(({ id, label, permissionKey, requireTruthy, locked, buttonId }) => {
          const checkTruthy = requireTruthy ?? defaultRequireTruthy;
          const isAllowed = checkTruthy
            ? Boolean(permissions?.[permissionKey])
            : permissions?.[permissionKey] !== false;

          if (!isAllowed) return null;

          const isLocked = Boolean(locked);
          const aliasMatch = rootActiveAliases[id] === activeVertical;
          const isActive = !isLocked && (activeVertical === id || aliasMatch);

          return (
            <button
              key={id}
              id={buttonId}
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

export default VerticalSubSidebar;
