// @prod-critical
import React from 'react';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useMobileLongPress } from '../../app/contexts/MobileLongPressContext';
import { useAppNavigation } from '../../app/contexts/AppNavigationContext';
import { useAuth } from '../../app/contexts/AuthContext';
import './ExecutiveSummary.css';

// Core Sub-Components
import ExecutiveMetricsSection from './ExecutiveMetricsSection';
import CentralisedTaskBoard from '../tasks/CentralisedTaskBoard';
import HomeEscalationsBoard from './HomeEscalationsBoard';
import HomeMobileTray from './HomeMobileTray';
import WorkspaceModals from '../modals/WorkspaceModals';
import SandboxManagerModal from '../modals/SandboxManagerModal';
import { AttendanceSelfServiceContent } from '../../verticals/Employees/attendance/AttendanceSelfService';
import LiveAttendanceTab from '../../verticals/Employees/attendance/LiveAttendanceTab';
import { useExecutiveSummaryActions } from './hooks/useExecutiveSummaryActions';

/**
 * ExecutiveSummary Component
 * Displays task aggregates and personal Kanban workspace based on permissions.
 * Serves as the lightweight Orchestrator / Container Component.
 */
const ExecutiveSummary = ({
  tasks = [],
  user,
  permissions = {},
  verticals = {},
  verticalList = [],
  loading = false,
  updateTaskStage,
}) => {
  const { isMobile } = useIsMobile();
  const { bindLongPress } = useMobileLongPress();
  const { activeVertical, setActiveVertical } = useAppNavigation();
  const {
    realUser,
    impersonatedUser,
    impersonationUsers,
    handleImpersonate,
    handleLogout,
  } = useAuth();
  const isBypassActive = import.meta.env.DEV && import.meta.env.VITE_OFFLINE_BYPASS === 'true';

  const {
    activeView,
    setActiveView,
    isSandboxOpen,
    setIsSandboxOpen,
    showCentralisedTasks,
    isMasterAdminMobileHome,
    isSMRole,
    escalationPermissions,
    attendancePermissions,
    resolveTaskPermissions,
    visibleTasks,
    topLevelVisibleCount,
    escalationTasks,
    centralisedTasksProp,
    regularMyTasks,
    hasEscalations,
    openAddEscalationModal,
    sharedBoardProps,
    modalProps,
  } = useExecutiveSummaryActions({
    tasks,
    user,
    permissions,
    verticals,
    isMobile,
    updateTaskStage,
  });

  return (
    <div className="home-summary-view">
      {/* Mobile Sticky Header, Spacer, and Switcher Container */}
      {isMobile && (
        <HomeMobileTray
          user={user}
          activeVertical={activeVertical}
          setActiveVertical={setActiveVertical}
          isBypassActive={isBypassActive}
          onOpenSandbox={() => setIsSandboxOpen(true)}
          realUser={realUser}
          impersonatedUser={impersonatedUser}
          impersonationUsers={impersonationUsers}
          onImpersonate={handleImpersonate}
          onLogout={handleLogout}
          activeView={activeView}
          setActiveView={setActiveView}
          hasEscalations={hasEscalations}
          escalationCount={escalationTasks.length}
          onAddEscalation={openAddEscalationModal}
          isMasterAdminMobileHome={isMasterAdminMobileHome}
          showCentralisedTasks={showCentralisedTasks}
          regularMyTasksCount={regularMyTasks.length}
          isSMRole={isSMRole}
          topLevelVisibleCount={topLevelVisibleCount}
          bindLongPress={bindLongPress}
        />
      )}

      {/* Welcome Header & Tutorial Quick Start (Desktop Only) */}
      {!isMobile && (
        <div className="home-dashboard-header">
          <div className="welcome-greeting">
            <h2>Welcome back, <span className="highlight-name">{user?.name || 'User'}</span></h2>
            <p className="welcome-subtitle">Manage your escalations and centralized tasks in a unified workspace.</p>
          </div>
        </div>
      )}

      {/* 0. Escalations Section */}
      {/* tasks prop: union of tasks the user is assigned to OR created,
          so creators can always see the tickets they raised here. */}
      {hasEscalations && (!isMobile || activeView === 'escalations') && (
        <HomeEscalationsBoard
          tasks={escalationTasks}
          user={user}
          permissions={escalationPermissions}
          verticals={verticals}
          verticalList={verticalList}
          isMobile={isMobile}
          updateTaskStage={updateTaskStage}
          defaultCollapsed={false}
          {...sharedBoardProps}
        />
      )}

      {/* 1. Centralised Task View Section */}
      {showCentralisedTasks && (!isMobile || activeView === 'centralised_task_view') && (
        <CentralisedTaskBoard
          title="Centralised Task View"
          description={"Centralized Tasks workspace has all active tasks assigned to you by your team and managers at PowerPod.\n\nಕೇಂದ್ರೀಕೃತ ಕಾರ್ಯಗಳ ಕಾರ್ಯಸ್ಥಳವು ನಿಮ್ಮ ತಂಡ ಮತ್ತು ಪವರ್ಪಾಡ್ನಲ್ಲಿ ವ್ಯವಸ್ಥಾಪಕರು ನಿಮಗೆ ನಿಯೋಜಿಸಿದ ಎಲ್ಲಾ ಸಕ್ರಿಯ ಕಾರ್ಯಗಳನ್ನು ಹೊಂದಿದೆ."}
          tasks={centralisedTasksProp}
          user={user}
          permissions={permissions}
          resolveTaskPermissions={resolveTaskPermissions}
          verticals={verticals}
          verticalList={verticalList}
          isMobile={isMobile}
          updateTaskStage={updateTaskStage}
          defaultCollapsed={true}
          {...sharedBoardProps}
        />
      )}

      {/* 2. Executive Summary Grid Metrics Section */}
      {isSMRole && (!isMobile || activeView === 'executive_summary') && (
        <ExecutiveMetricsSection
          visibleTasks={visibleTasks}
          verticalList={verticalList}
          loading={loading}
          isMobile={isMobile}
        />
      )}

      {/* 3a. Live Attendance Section (Master Admin phone only — see homeFeatureFlags.js) */}
      {isMasterAdminMobileHome && activeView === 'live_attendance' && (
        <LiveAttendanceTab user={user} />
      )}

      {/* 3. Attendance Self Service Section */}
      {activeView === 'attendance_self_service' && (
        <AttendanceSelfServiceContent
          user={user}
          permissions={attendancePermissions}
        />
      )}

      {/* Shared Consolidation Workspace Modals */}
      <WorkspaceModals
        {...modalProps}
        user={user}
        permissions={modalProps.editingTask ? resolveTaskPermissions(modalProps.editingTask) : permissions}
        tasks={tasks}
        verticals={verticals}
        updateTaskStage={updateTaskStage}
      />
      {isMobile && (
        <SandboxManagerModal isOpen={isSandboxOpen} onClose={() => setIsSandboxOpen(false)} />
      )}
    </div>
  );
};

export default ExecutiveSummary;
