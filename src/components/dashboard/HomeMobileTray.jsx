import React from 'react';
import { IconEye, IconBoards, IconAlertCircle, IconBulb, IconWarning, IconClock } from '../ui/Icons';
import NotificationBell from '../ui/NotificationBell';
import UserProfile from '../users/UserProfile';

/**
 * Mobile sticky top header bar and summary view-switcher tray for ExecutiveSummary.
 */
const HomeMobileTray = ({
  user,
  activeVertical,
  setActiveVertical,
  isBypassActive,
  onOpenSandbox,
  realUser,
  impersonatedUser,
  impersonationUsers,
  onImpersonate,
  onLogout,
  activeView,
  setActiveView,
  hasEscalations,
  escalationCount,
  onAddEscalation,
  isMasterAdminMobileHome,
  showCentralisedTasks,
  regularMyTasksCount,
  isSMRole,
  topLevelVisibleCount,
  bindLongPress = () => ({}),
}) => (
  <div className="mobile-header-switcher-sticky-container">
    <header className="mobile-top-header-bar">
      {/* Tutorials Button (Icon Only, Top Left) */}
      <button
        className={`halo-button mobile-header-tutorial-btn ${activeVertical === 'tutorial' ? 'active' : ''}`}
        onClick={() => setActiveVertical('tutorial')}
        title="Tutorials"
      >
        <IconBulb size={14} />
      </button>

      {/* Sandbox Button (Offline Bypass — Icon Only) */}
      {isBypassActive && (
        <button
          className="halo-button mobile-header-sandbox-btn"
          onClick={onOpenSandbox}
          title="Sandbox Active"
        >
          <IconWarning size={14} />
        </button>
      )}

      {/* Brand Title */}
      <h1 className="brand-title-centered">PowerProject</h1>

      {/* Notification Bell & Profile Button (Top Right) */}
      <div className="mobile-header-profile-container">
        <NotificationBell user={user} compact />
        <UserProfile
          user={user}
          onConfigClick={() => setActiveVertical('configuration')}
          onLogout={onLogout}
          realUser={realUser}
          impersonatedUser={impersonatedUser}
          impersonationUsers={impersonationUsers}
          onImpersonate={onImpersonate}
        />
      </div>
    </header>

    {/* Spacing Container */}
    <div className="mobile-header-switcher-spacer"></div>

    {/* Mobile-Only Summary View Navigation Switcher Tray */}
    <nav className="summary-navigation-tray">
      <div className="summary-nav-container">
        {/* 1. Current Attendance (hidden for Master Admins) */}
        {user?.roleId !== 'master_admin' && (
          <button
            className={`summary-nav-item stage-orange ${activeView === 'attendance_self_service' ? 'active' : ''}`}
            onClick={() => setActiveView('attendance_self_service')}
          >
            <div className="summary-icon-wrapper">
              <IconClock size={14} />
            </div>
            <span className="summary-nav-label">Current Attendance</span>
          </button>
        )}

        {/* 2. Team Support */}
        {hasEscalations && (
          <button
            className={`summary-nav-item stage-red ${activeView === 'escalations' ? 'active' : ''}`}
            onClick={() => setActiveView('escalations')}
            {...bindLongPress("Track Requests has all the requests and support tickets raised by all the members of PowerPod\n\nಪವರ್ಪಾಡ್ನ ಎಲ್ಲಾ ಸದಸ್ಯರು ಎತ್ತಿರುವ ಎಲ್ಲಾ ವಿನಂತಿಗಳು ಮತ್ತು ಬೆಂಬಲ ಟಿಕೆಟ್ಗಳನ್ನು ಟ್ರ್ಯಾಕ್ ರಿಕ್ವೆಸ್ಟ್ಸ್ ಹೊಂದಿದೆ.")}
          >
            <div className="summary-icon-wrapper">
              <IconAlertCircle size={14} />
              <span className="summary-badge-count">{escalationCount}</span>
            </div>
            <span className="summary-nav-label">Track Requests</span>
          </button>
        )}

        {/* 3. Request Support */}
        {!!user && (
          <button
            className="summary-nav-item stage-mint"
            onClick={onAddEscalation}
          >
            <div className="summary-icon-wrapper">
              <span className="request-support-plus">+</span>
            </div>
            <span className="summary-nav-label">Request Support</span>
          </button>
        )}

        {/* 3b. Live Attendance (Master Admin phone tray only — see homeFeatureFlags.js) */}
        {isMasterAdminMobileHome && (
          <button
            className={`summary-nav-item stage-orange ${activeView === 'live_attendance' ? 'active' : ''}`}
            onClick={() => setActiveView('live_attendance')}
          >
            <div className="summary-icon-wrapper">
              <IconClock size={14} />
            </div>
            <span className="summary-nav-label">Live Attendance</span>
          </button>
        )}

        {/* 4. Centralised Tasks */}
        {showCentralisedTasks && !isMasterAdminMobileHome && (
          <button
            className={`summary-nav-item stage-green ${activeView === 'centralised_task_view' ? 'active' : ''}`}
            onClick={() => setActiveView('centralised_task_view')}
            {...bindLongPress("Centralized Tasks workspace has all active tasks assigned to you by your team and managers at PowerPod.\n\nಕೇಂದ್ರೀಕೃತ ಕಾರ್ಯಗಳ ಕಾರ್ಯಸ್ಥಳವು ನಿಮ್ಮ ತಂಡ ಮತ್ತು ಪವರ್ಪಾಡ್ನಲ್ಲಿ ವ್ಯವಸ್ಥಾಪಕರು ನಿಮಗೆ ನಿಯೋಜಿಸಿದ alpine ಎಲ್ಲಾ ಸಕ್ರಿಯ ಕಾರ್ಯಗಳನ್ನು ಹೊಂದಿದೆ.")}
          >
            <div className="summary-icon-wrapper">
              <IconBoards size={14} />
              {regularMyTasksCount > 0 && (
                <span className="summary-badge-count">{regularMyTasksCount}</span>
              )}
            </div>
            <span className="summary-nav-label">Centralised Tasks</span>
          </button>
        )}

        {/* 5. Executive Summary (hidden for non-SM roles) */}
        {isSMRole && !isMasterAdminMobileHome && (
          <button
            className={`summary-nav-item stage-slate ${activeView === 'executive_summary' ? 'active' : ''}`}
            onClick={() => setActiveView('executive_summary')}
            {...bindLongPress("Executive Summary gives you summary of all tasks related to you or your team and the stage in which they are.\n\nಕಾರ್ಯನಿರ್ವಾಹಕ ಸಾರಾಂಶವು ನಿಮಗೆ ಅಥವಾ ನಿಮ್ಮ ತಂಡಕ್ಕೆ ಸಂಬಂಧಿಸಿದ ಎಲ್ಲಾ ಕಾರ್ಯಗಳ ಸಾರಾಂಶವನ್ನು ಮತ್ತು ಅವು ಯಾವ ಹಂತದಲ್ಲಿವೆ ಎಂಬುದನ್ನು ನೀಡುತ್ತದೆ.")}
          >
            <div className="summary-icon-wrapper">
              <IconEye size={14} />
              {topLevelVisibleCount > 0 && (
                <span className="summary-badge-count">{topLevelVisibleCount}</span>
              )}
            </div>
            <span className="summary-nav-label">Executive Summary</span>
          </button>
        )}
      </div>
    </nav>
  </div>
);

export default HomeMobileTray;
