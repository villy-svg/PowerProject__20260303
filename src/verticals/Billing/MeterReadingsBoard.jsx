import React, { useState, useRef } from 'react';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import RBACManageButton from '../../components/ui/RBACManageButton';
import { BoardViewToggle } from '../../components/ui/board-menu';
import { IconPlus } from '../../components/ui/Icons';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import BillingAccessDenied from './BillingAccessDenied';
import HubMetersSetup from './HubMetersSetup';
import './MeterReadingsBoard.css';

const BOARD_TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'setup', label: 'Hub Meters Setup' },
];

/**
 * MeterReadingsBoard (Sub-Runbooks 1A + 1B)
 * Guarded feature board for Billing -> Meter Readings.
 * Follows Master Page Header System:
 *   - leftActions: Overview | Hub Meters Setup (BoardViewToggle)
 *   - rightActions: Bulk Import, + Add Meter, RBACManageButton (.master-action-btn)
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
  const canManageMeters = Boolean(
    permissions?.canUpdateMeterReadings ||
    permissions?.canDeleteMeterReadings ||
    user?.roleId === 'master_admin'
  );

  const [activeTab, setActiveTab] = useState('overview');
  const resolvedTab = canManageMeters ? activeTab : 'overview';
  const setupActionsRef = useRef(null);

  if (!canAccess) {
    return (
      <BillingAccessDenied message="You do not have permission to access Meter Readings. Contact your Master Admin to request Billing → Meter Readings access." />
    );
  }

  const roleSummary = permissions?.canDeleteMeterReadings
    ? 'Admin (Full Setup, Partners, Repair & Verification)'
    : permissions?.canUpdateMeterReadings
      ? 'Editor / Checker (Approve Readings & Manage Hub Meters)'
      : permissions?.canCreateMeterReadings
        ? 'Contributor / Maker (Capture Readings & Share to WhatsApp)'
        : 'Viewer (Read-Only)';

  return (
    <div className="meter-readings-board">
      <MasterPageHeader
        title="Meter Readings"
        description="Partner + Hub + Meter mapping, photo capture, and Maker-Checker verification"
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
            {user?.roleId === 'master_admin' && (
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
        <section className="meter-readings-foundation-card" aria-label="Meter Readings Rollout Status">
          <div className="meter-readings-foundation-header">
            <span className="meter-readings-status-pill">Phase 1B Active</span>
            <span className="meter-readings-role-pill">{roleSummary}</span>
          </div>

          <h2 className="meter-readings-foundation-title">
            Meter Readings Workspace Ready
          </h2>
          <p className="meter-readings-foundation-text">
            The Billing vertical is unlocked strictly for Meter Readings while Zoho
            Draft Invoicing remains safely locked. Partner Directory and Hub Meters
            Setup (1B) are now live; next steps light up All-Hubs Visualization (1E),
            Field Photo Capture + WhatsApp Share (1C), and Maker-Checker Verification (1D).
          </p>

          <div className="meter-readings-roadmap-grid">
            <div className="meter-readings-step-card meter-readings-step-card--done">
              <span className="meter-readings-step-tag">1A · Done</span>
              <h3>Schema &amp; RBAC Foundation</h3>
              <p>Permanent Postgres tables, private photo bucket, and RBAC guards.</p>
            </div>
            <div className="meter-readings-step-card meter-readings-step-card--done">
              <span className="meter-readings-step-tag">1B · Active</span>
              <h3>Partner + Hub + Meter Setup</h3>
              <p>Tentative Partners, 20–30 meters/hub bulk setup, and meter lifecycle.</p>
              {canManageMeters && (
                <button
                  type="button"
                  className="halo-button meter-readings-step-cta"
                  onClick={() => setActiveTab('setup')}
                >
                  Open Hub Meters Setup →
                </button>
              )}
            </div>
            <div className="meter-readings-step-card">
              <span className="meter-readings-step-tag">1E · Next</span>
              <h3>All-Hubs Visualization</h3>
              <p>By Hub, By Partner, and All Readings Ledger with history drill-down.</p>
            </div>
            <div className="meter-readings-step-card">
              <span className="meter-readings-step-tag">1C &amp; 1D · 4th–5th</span>
              <h3>Capture &amp; Verification</h3>
              <p>3-tap photo capture, WhatsApp Share, and Maker-Checker approval.</p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};

export default MeterReadingsBoard;
