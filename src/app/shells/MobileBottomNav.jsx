/**
 * MobileBottomNav.jsx
 *
 * Mobile-only bottom persistent tab bar. Features:
 * - Direct primary switching between Dashboard, Hubs, Team, Billing, and Clients.
 * - Backdrop blurring and tap-to-dismiss overlay wrapper.
 * - Scroll-aware sticky hiding/showing (hides on scroll down, reveals on scroll up).
 * - Tapping Billing opens Meter Readings directly for all roles with Meter Readings access (Accounts remains available in the Boards switcher).
 *
 * DOES NOT INCLUDE:
 * - Desktop inline navigation components.
 *
 * Skill compliance:
 * - adaptive-ui-strategy §4 Mobile Interactions (Touch)
 * - adaptive-ui-strategy §5 Mobile Layout
 */

import React from 'react';
import { useScrollDirection } from '../../hooks/useScrollDirection';
import {
  IconHome,
  IconMenu,
  IconHubs,
  IconPeople,
  IconDatabase,
  IconReceipt,
} from '../../components/ui/Icons';
import '../../components/layout/BottomNav.css';

import { resolveVerticalRootId } from '../../registry/verticalRegistry';
import { getMinLevel } from '../../constants/roles';

const resolveBillingNavTarget = ({ billingId, user, permissions }) => {
  const roleId = user?.roleId || '';
  if (roleId === 'master_admin' || roleId === 'master_editor') {
    return 'meter_readings';
  }

  const billingPerm = user?.verticalPermissions?.[billingId];
  if (billingPerm) {
    const verticalLevel = billingPerm.level || 'none';
    const rawReadingsLevel = billingPerm.features?.canAccessMeterReadings ?? verticalLevel;
    const effectiveReadingsLevel = getMinLevel(verticalLevel, rawReadingsLevel);
    return effectiveReadingsLevel !== 'none' ? 'meter_readings' : billingId;
  }

  const canOpenMeterReadings =
    permissions?.canAccessMeterReadings !== false &&
    (permissions?.canReadMeterReadings ?? permissions?.canRead) !== false;
  return canOpenMeterReadings ? 'meter_readings' : billingId;
};

const MobileBottomNav = ({
  activeVertical,
  setActiveVertical,
  onMenuClick,
  verticals = {},
  showOverlay = false,
  onCloseOverlay = null,
  user,
  permissions,
}) => {
  const isScrollVisible = useScrollDirection(10, 100);

  const isDashboard = !activeVertical;
  const forceShow = showOverlay;
  const isEffectivelyVisible = forceShow || isDashboard || isScrollVisible;

  // Exclude locked verticals and unassigned verticals from the persistent bottom nav
  const isAvailable = (vId) => {
    if (!vId) return true; // Dashboard is always available
    if (verticals?.[vId]?.locked) return false;
    return user?.assignedVerticals?.includes(vId) || permissions?.scope === 'global';
  };

  const billingId = verticals.BILLING?.id || 'BILLING';
  const billingNavTarget = resolveBillingNavTarget({ billingId, user, permissions });

  const navItems = [
    { id: null, targetId: null, label: 'Dashboard', Icon: IconHome },
    { id: verticals.CHARGING_HUBS?.id || 'CHARGING_HUBS', label: 'Hubs', Icon: IconHubs },
    { id: verticals.EMPLOYEES?.id || 'EMPLOYEES', label: 'Team', Icon: IconPeople },
    { id: billingId, targetId: billingNavTarget, label: 'Billing', Icon: IconReceipt },
    { id: verticals.CLIENTS?.id || 'CLIENTS', label: 'Clients', Icon: IconDatabase },
  ].filter(item => isAvailable(item.id));

  // Phase 3 Architecture: MobileBottomNav is the primary navigation on the dashboard.
  // Inside verticals, it is replaced by the mobile-action-tray (MasterPageHeader).
  // It should only appear inside a vertical if the user taps "Switch" (showOverlay).
  if (!isDashboard && !showOverlay) {
    return null;
  }

  const rootVerticalId = resolveVerticalRootId(activeVertical, verticals);

  return (
    <>
      {showOverlay && <div className="bottom-nav-backdrop" onClick={onCloseOverlay} />}
      <nav className={`bottom-nav ${(!isEffectivelyVisible && !showOverlay) ? 'bottom-nav-hidden' : ''} ${showOverlay ? 'overlay-mode' : ''}`}>
        <div className="bottom-nav-container">
          {navItems.map((item) => {
            const isActive = rootVerticalId === item.id || activeVertical === item.id;
            const navTarget = item.targetId !== undefined ? item.targetId : item.id;
            return (
              <button
                key={item.label}
                className={`nav-item ${isActive ? 'active' : ''}`}
                onClick={() => {
                  setActiveVertical(navTarget);
                  if (onCloseOverlay) onCloseOverlay();
                }}
              >
                <div className="icon-wrapper">
                  <item.Icon size={16} strokeWidth={isActive ? 2.2 : 1.8} />
                </div>
                <span className="nav-label">{item.label}</span>
              </button>
            );
          })}

          <button
            className="nav-item menu-trigger"
            onClick={() => {
              onMenuClick();
              if (onCloseOverlay) onCloseOverlay();
            }}
          >
            <div className="icon-wrapper">
              <IconMenu size={16} />
            </div>
            <span className="nav-label">More</span>
          </button>
        </div>
      </nav>
    </>
  );
};

export default MobileBottomNav;
