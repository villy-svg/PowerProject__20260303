import React from 'react';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import RBACManageButton from '../../components/ui/RBACManageButton';
import BillingAccessDenied from './BillingAccessDenied';
import './MeterReadingsBoard.css';

/**
 * MeterReadingsBoard (Sub-Runbook 1A Foundation Shell)
 * Guarded feature board for Billing -> Meter Readings.
 * Zoho Draft Invoicing remains locked & plugged out (0 Zoho API calls).
 */
const MeterReadingsBoard = ({ user, permissions, verticals }) => {
  const billingId = verticals?.BILLING?.id || 'BILLING';
  const canAccess =
    permissions?.canAccessMeterReadings !== false &&
    permissions?.canRead !== false;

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
        rightActions={
          user?.roleId === 'master_admin' ? (
            <RBACManageButton
              user={user}
              verticalId={billingId}
              featureId="canAccessMeterReadings"
              label="Meter Readings"
            />
          ) : null
        }
      />

      <section className="meter-readings-foundation-card" aria-label="Meter Readings Rollout Status">
        <div className="meter-readings-foundation-header">
          <span className="meter-readings-status-pill">Phase 1A Foundation Active</span>
          <span className="meter-readings-role-pill">{roleSummary}</span>
        </div>

        <h2 className="meter-readings-foundation-title">
          Meter Readings Workspace Ready
        </h2>
        <p className="meter-readings-foundation-text">
          The Billing vertical is unlocked strictly for Meter Readings while Zoho
          Draft Invoicing remains safely locked. Next steps will light up Partner
          + Hub + Meter mapping (1B), All-Hubs Visualization (1E), Field Photo
          Capture + WhatsApp Share (1C), and Maker-Checker Verification (1D).
        </p>

        <div className="meter-readings-roadmap-grid">
          <div className="meter-readings-step-card meter-readings-step-card--done">
            <span className="meter-readings-step-tag">1A · Active</span>
            <h3>Schema &amp; RBAC Foundation</h3>
            <p>Permanent Postgres tables, private photo bucket, and RBAC guards.</p>
          </div>
          <div className="meter-readings-step-card">
            <span className="meter-readings-step-tag">1B · Next</span>
            <h3>Partner + Hub + Meter Setup</h3>
            <p>Tentative Partners, 20–30 meters/hub bulk setup, and meter lifecycle.</p>
          </div>
          <div className="meter-readings-step-card">
            <span className="meter-readings-step-tag">1E · 3rd</span>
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
    </div>
  );
};

export default MeterReadingsBoard;
