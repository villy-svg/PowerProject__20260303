// @prod-critical
/**
 * LiveAttendanceTab.jsx
 *
 * Displays all currently active (clocked-in) employees, grouped by hub.
 * Excludes aggregate hubs (ALL, MULTI — handled at service layer).
 * Shows live hours worked and an "Overtime" badge for sessions ≥ 12 hours.
 *
 * Skill compliance:
 *   ui-design-system §3  (Standardized badge system)
 *   ui-design-system §7  (Global 4-color status palette — Warning for overtime)
 *   ui-design-system §12 (Premium glassmorphism design)
 *   safe-code-modification §2 (BEM naming, no inline styles)
 *   development-best-practices §4 (Single-responsibility sub-components)
 */

import React, { useState, useEffect } from 'react';
import { useLiveAttendance } from '../../../hooks/useLiveAttendance';
import { adminForceCheckout } from '../../../services/employees/attendanceService';
// Standardized monochrome SF-style SVG icons (avoids color emoji rendering on mobile browsers/WebViews)
import {
  IconPhone,
  IconSun,
  IconMoon,
  IconCheck,
  IconX,
  IconBan,
  IconWarning,
  IconRefresh,
  IconBuilding,
} from '../../../components/ui/Icons';
import './LiveAttendanceTab.css';

// ---------------------------------------------------------------------------
// Utility: Format decimal hours into "Xh Ym" string (e.g. 1.5 → "1h 30m")
// ---------------------------------------------------------------------------
function formatHours(hours) {
  if (hours < 0) return '0h 0m';
  const h = Math.floor(hours);
  const m = Math.floor((hours - h) * 60);
  return `${h}h ${m}m`;
}

// ---------------------------------------------------------------------------
// LiveHoursCounter
// Uses the shared parent `now` clock (single 60s timer) instead of spawning
// per-employee intervals, keeping overtime state and display 100% in sync.
// ---------------------------------------------------------------------------
const LiveHoursCounter = ({ loginTime, standardShiftHours, now }) => {
  const hoursWorked = loginTime
    ? Math.max(0, (now - new Date(loginTime).getTime()) / (1000 * 60 * 60))
    : 0;
  const isOvertime = hoursWorked >= standardShiftHours;

  return (
    <span className={`live-attendance__hours${isOvertime ? ' live-attendance__hours--overtime' : ''}`}>
      {formatHours(hoursWorked)}
    </span>
  );
};

// ---------------------------------------------------------------------------
// UserRow — a single employee entry inside a hub card
// ---------------------------------------------------------------------------
const UserRow = ({ session, standardShiftHours, isMasterAdmin, onForceCheckout, now }) => {
  const hoursWorked = (now - new Date(session.loginTime).getTime()) / (1000 * 60 * 60);
  const isOvertime  = hoursWorked >= standardShiftHours;
  const [isEnding, setIsEnding] = useState(false);
  // Android 8 fix: window.confirm() is suppressed by Capacitor WebView on Android 8.
  // Use an inline confirmation state instead of the native dialog.
  const [isConfirming, setIsConfirming] = useState(false);

  const handleEndShift = () => {
    setIsConfirming(true);
  };

  const handleConfirm = async () => {
    setIsConfirming(false);
    setIsEnding(true);
    await onForceCheckout(session.recordId, session.sessions);
    setIsEnding(false);
  };

  const handleCancel = () => {
    setIsConfirming(false);
  };

  return (
    <div className={`live-attendance__user-row${isOvertime ? ' live-attendance__user-row--overtime' : ''}`}>
      {/* Line 1: Employee name with primary visual weight */}
      <div className="live-attendance__user-name-row">
        <span className="live-attendance__user-name">{session.fullName}</span>
      </div>

      {/* Line 2: Secondary metadata — employee code + shift/hours/OT */}
      <div className="live-attendance__user-subline">
        <span className="live-attendance__emp-code">{session.empCode}</span>
        <span
          className="live-attendance__shift-badge"
          title={session.shiftType === 'day' ? 'Day Shift' : 'Night Shift'}
          aria-label={session.shiftType === 'day' ? 'Day Shift' : 'Night Shift'}
        >
          {session.shiftType === 'day' ? <IconSun size={13} /> : <IconMoon size={13} />}
        </span>
        <LiveHoursCounter loginTime={session.loginTime} standardShiftHours={standardShiftHours} now={now} />
        {isOvertime && (
          <span className="live-attendance__overtime-badge">OVERTIME</span>
        )}
      </div>

      {/* Right-aligned primary actions: Phone + Stop Shift / inline Tick & Cross */}
      <div className="live-attendance__actions">
        {session.phone ? (
          <a
            href={`tel:${session.phone}`}
            className="live-attendance__icon-btn live-attendance__contact-btn"
            title={session.phone}
            aria-label={`Call ${session.fullName}`}
          >
            <IconPhone size={17} strokeWidth={1.8} />
          </a>
        ) : (
          <span
            className="live-attendance__icon-btn live-attendance__contact-btn live-attendance__contact-btn--disabled"
            aria-hidden="true"
            title="No phone number"
          >
            <IconPhone size={17} strokeWidth={1.8} />
          </span>
        )}
        {isMasterAdmin && (
          isConfirming ? (
            /* Inline confirm UI — replaces window.confirm() which is blocked on Android 8 */
            <span className="live-attendance__force-confirm-group">
              <button
                type="button"
                className="live-attendance__icon-btn live-attendance__force-confirm-btn"
                onClick={handleConfirm}
                title="Confirm end shift"
                aria-label="Confirm end shift"
              >
                <IconCheck size={20} strokeWidth={2.3} />
              </button>
              <button
                type="button"
                className="live-attendance__icon-btn live-attendance__force-cancel-btn"
                onClick={handleCancel}
                title="Cancel"
                aria-label="Cancel"
              >
                <IconX size={20} strokeWidth={2.3} />
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="live-attendance__icon-btn live-attendance__force-end-btn"
              onClick={handleEndShift}
              disabled={isEnding}
              title="Force End Shift"
              aria-label="Force End Shift"
            >
              {isEnding ? '…' : <IconBan size={18} strokeWidth={1.8} />}
            </button>
          )
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// HubCard — collapses/expands the list of users for a hub
// ---------------------------------------------------------------------------
const HubCard = ({ hubGroup, standardShiftHours, isMasterAdmin, onForceCheckout, now }) => {
  const { hub, sessions } = hubGroup;
  const overtimeCount = sessions.filter(s => {
    const hours = (now - new Date(s.loginTime).getTime()) / (1000 * 60 * 60);
    return hours >= standardShiftHours;
  }).length;

  return (
    <div className="live-attendance__hub-card">
      <div className="live-attendance__hub-header">
        <div className="live-attendance__hub-title-group">
          <span className="live-attendance__hub-code">{hub.hub_code}</span>
          <span className="live-attendance__hub-name">{hub.name}</span>
        </div>
        <div className="live-attendance__hub-counts">
          {overtimeCount > 0 && (
            <span className="live-attendance__hub-overtime-count">
              {overtimeCount} OT
            </span>
          )}
          <span className="live-attendance__hub-active-count">
            {sessions.length} active
          </span>
        </div>
      </div>
      <div className="live-attendance__user-list">
        {sessions.map(session => (
          <UserRow
            key={session.employeeId}
            session={session}
            standardShiftHours={standardShiftHours}
            isMasterAdmin={isMasterAdmin}
            onForceCheckout={onForceCheckout}
            now={now}
          />
        ))}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// LiveAttendanceTab — main export
// ---------------------------------------------------------------------------
const LiveAttendanceTab = ({ user }) => {
  const {
    hubGroups,
    totalActive,
    isLoading,
    error,
    lastRefresh,
    refresh,
    STANDARD_SHIFT_HOURS,
  } = useLiveAttendance();

  const isMasterAdmin = user?.roleId === 'master_admin';

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = setInterval(() => {
      setNow(Date.now());
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  const handleForceCheckout = async (recordId, currentSessions) => {
    const { error } = await adminForceCheckout(recordId, currentSessions);
    if (!error) {
      refresh(); // Reload to remove the checked-out session from live view
    } else {
      alert(`Action skipped: User session state changed. Refreshing data...\n\nDetails: ${error.message || 'Conflict error'}`);
      refresh();
    }
  };

  if (isLoading) {
    return (
      <div className="live-attendance__loading">
        <div className="self-service__loading-spinner" />
        <p>Loading live attendance…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="live-attendance__error">
        <p className="live-attendance__error-message">
          <IconWarning size={16} className="live-attendance__error-icon" />
          <span>{error}</span>
        </p>
        <button className="halo-button" onClick={refresh}>Retry</button>
      </div>
    );
  }

  const lastRefreshLabel = lastRefresh
    ? lastRefresh.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    : '—';

  return (
    <div className="live-attendance__container">
      {/* Summary bar */}
      <div className="live-attendance__summary-bar">
        <div className="live-attendance__summary-count">
          <div className="live-attendance__summary-number">
            <span className="live-attendance__pulse-dot" />
            {totalActive}
          </div>
          <div className="live-attendance__summary-label">
            Active Employees
          </div>
        </div>
        <button
          type="button"
          className="live-attendance__icon-btn live-attendance__refresh-btn"
          onClick={refresh}
          title="Refresh live data"
          aria-label="Refresh live data"
        >
          <IconRefresh size={18} strokeWidth={1.8} />
        </button>
      </div>
      <p className="live-attendance__last-refresh">Last updated {lastRefreshLabel}</p>

      {/* Hub cards */}
      {hubGroups.length === 0 ? (
        <div className="live-attendance__empty">
          <div className="live-attendance__empty-icon" aria-hidden="true">
            <IconBuilding size={36} />
          </div>
          <p className="live-attendance__empty-text">No active sessions right now.</p>
        </div>
      ) : (
        <div className="live-attendance__hub-grid">
          {hubGroups.map(group => (
            <HubCard
              key={group.hub.id}
              hubGroup={group}
              standardShiftHours={STANDARD_SHIFT_HOURS}
              isMasterAdmin={isMasterAdmin}
              onForceCheckout={handleForceCheckout}
              now={now}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export default LiveAttendanceTab;
