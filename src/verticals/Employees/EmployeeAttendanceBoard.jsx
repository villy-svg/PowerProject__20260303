// @prod-critical
/**
 * EmployeeAttendanceBoard.jsx
 *
 * Manager-facing Attendance Board.
 * Thin layout container composing useAttendanceBoardController, desktop/mobile
 * toolbars, grid/list views, approval drawer, and edit/export modals.
 */

import React from 'react';
import AttendanceGrid from './attendance/AttendanceGrid';
import AttendanceMobileList from './attendance/AttendanceMobileList';
import AttendanceApprovalDrawer from './attendance/AttendanceApprovalDrawer';
import AttendanceSuggestEditModal from './attendance/AttendanceSuggestEditModal';
import SingleEmployeeBulkUpdateModal from './attendance/SingleEmployeeBulkUpdateModal';
import AttendanceBoardHeader from './attendance/components/AttendanceBoardHeader';
import AttendanceDownloadModal from './attendance/components/AttendanceDownloadModal';
import RosterManagerModal from './attendance/components/RosterManagerModal';
import AttendanceMobileBar from './attendance/components/AttendanceMobileBar';
import { useAttendanceBoardController } from './attendance/hooks/useAttendanceBoardController';
import './EmployeeAttendanceBoard.css';
import './attendance/AttendanceMobileList.css';

const EmployeeAttendanceBoard = ({
  user,
  permissions,
  setActiveVertical,
  onShowBottomNav,
  isSubSidebarOpen,
  setIsSubSidebarOpen,
  SidebarComponent,
  verticals,
  activeVertical,
}) => {
  const c = useAttendanceBoardController({ user, permissions });

  // Guard: RBAC access check
  if (!permissions?.canAccessEmployeeAttendanceBoard) {
    return (
      <div className="attendance-board__no-access">
        <p>You do not have access to the Attendance Board.</p>
      </div>
    );
  }

  return (
    <div className="attendance-board__wrapper">
      <AttendanceBoardHeader
        user={user}
        permissions={permissions}
        setActiveVertical={setActiveVertical}
        onShowBottomNav={onShowBottomNav}
        isSubSidebarOpen={isSubSidebarOpen}
        setIsSubSidebarOpen={setIsSubSidebarOpen}
        SidebarComponent={SidebarComponent}
        verticals={verticals}
        activeVertical={activeVertical}
        viewMode={c.viewMode}
        setViewMode={c.setViewMode}
        isMenuOpen={c.isMenuOpen}
        setIsMenuOpen={c.setIsMenuOpen}
        onOpenBulkUpdate={c.handleOpenBulkOrLeaveModal}
        parsedStart={c.parsedStart}
        parsedEnd={c.parsedEnd}
        handleRangeChange={c.handleRangeChange}
        handleApplyDates={c.handleApplyDates}
        onApplyPreset={c.handleApplyPreset}
        page={c.page}
        setPage={c.handleSetPage}
        hasMore={c.desktopHasMore}
        hubOptions={c.hubOptions}
        selectedHubId={c.selectedHubId}
        onHubChange={c.handleHubChange}
        groupByHub={c.groupByHub}
        onToggleGroupByHub={c.handleToggleGroupByHub}
        shellType={c.shellType}
        isBoardLoading={c.isBoardLoading}
        refreshBoard={c.refreshBoard}
        onDownload={c.handleOpenDownloadModal}
        isDownloading={c.isDownloading}
        canDownload={c.copySourceEmployees.length > 0 && Array.isArray(c.dateRange) && c.dateRange.length > 0}
        exportCount={c.copySourceEmployees.length}
        canManageRoster={c.canViewRoster}
        onOpenRosterModal={c.handleOpenRosterModal}
        pendingRequestsCount={c.pendingRequests.length}
        canApprove={c.canApprove}
        canSuggestEdit={c.canSuggestEdit}
        canRequestSelfLeave={c.canRequestSelfLeave}
        showLeaveHint={c.showLeaveHint}
        onDismissLeaveHint={c.handleDismissLeaveHint}
        searchQuery={c.searchQuery}
        searchRecords={c.searchRecords}
        recordType="Attendance"
        searchPlaceholder="Filter attendance… (name, code, hub)"
        searchScopeLabel="Attendance Board"
        onSearchSelect={c.handleSearchSelect}
        onSearchQueryChange={c.setSearchQuery}
      />

      {/* Mobile-Only Inline Control Strip (MobileHeader intentionally omits leftActions/rightActions) */}
      {c.shellType === 'mobile' && c.viewMode === 'attendance' && (
        <AttendanceMobileBar
          startDate={c.startDate}
          endDate={c.endDate}
          inputStart={c.inputStart}
          inputEnd={c.inputEnd}
          setInputStart={c.setInputStart}
          setInputEnd={c.setInputEnd}
          showDatePicker={c.showMobileDatePicker}
          setShowDatePicker={c.setShowMobileDatePicker}
          onShiftWeek={c.handleShiftWeek}
          onApplyPreset={c.handleApplyPreset}
          onApplyDates={c.handleApplyDates}
          canSuggestEdit={c.canSuggestEdit}
          canRequestSelfLeave={c.canRequestSelfLeave}
          showLeaveHint={c.showLeaveHint}
          onDismissLeaveHint={c.handleDismissLeaveHint}
          canApprove={c.canApprove}
          pendingRequestsCount={c.pendingRequests.length}
          canViewRoster={c.canViewRoster}
          onOpenRosterModal={c.handleOpenRosterModal}
          isBoardLoading={c.isBoardLoading}
          onOpenBulkUpdate={c.handleOpenBulkOrLeaveModal}
          onOpenApprovals={() => c.setViewMode('pending-requests')}
          onRefresh={c.refreshBoard}
          mobileMode={c.mobileMode}
          onMobileModeChange={c.setMobileMode}
          employees={c.mobileEmployees}
          selectedEmployeeId={c.searchedEmployee?.id || c.mobileEmployees?.[0]?.id || ''}
          onSelectEmployee={c.handleMobileSelectEmployee}
        />
      )}

      {/* Active Employee Search Filter Bar (Desktop) */}
      {c.shellType !== 'mobile' && c.searchedEmployee && c.viewMode === 'attendance' && (
        <div className="attendance-board__search-filter-bar">
          <span className="attendance-board__search-filter-label">
            Showing employee:
          </span>
          <span className="attendance-board__search-filter-chip">
            {c.searchedEmployee.full_name}
            {c.searchedEmployee.emp_code && (
              <span className="badge-base">{c.searchedEmployee.emp_code}</span>
            )}
          </span>
          <button
            type="button"
            className="halo-button attendance-board__search-filter-clear"
            onClick={() => c.setSearchedEmployee(null)}
          >
            ✕ Show All
          </button>
        </div>
      )}

      {/* Error state */}
      {c.viewMode === 'attendance' && c.error && (
        <div className="attendance-board__error">
          <p>⚠ {c.error}</p>
        </div>
      )}

      {/* Main Content */}
      {c.viewMode === 'pending-requests' ? (
        <AttendanceApprovalDrawer
          isOpen={true}
          selectedCell={c.selectedCell}
          pendingRequests={c.pendingRequests}
          currentUser={user}
          onClose={c.handleCloseModal}
          onActionComplete={c.handleActionComplete}
        />
      ) : c.shellType === 'mobile' ? (
        <AttendanceMobileList
          employees={c.displayedEmployees}
          dateRange={c.dateRange}
          getCellData={c.getCellData}
          hubMap={c.hubMap}
          isLoading={c.isBoardLoading}
          onCellClick={c.handleCellClick}
          selectedEmployeeId={c.searchedEmployee?.id || ''}
          onSelectEmployee={c.handleMobileSelectEmployee}
          mobileMode={c.mobileMode}
          onMobileModeChange={c.setMobileMode}
          hideModeHeader={true}
        />
      ) : (
        <AttendanceGrid
          employees={c.displayedEmployees}
          dateRange={c.dateRange}
          getCellData={c.getCellData}
          hubMap={c.hubMap}
          isLoading={c.isBoardLoading}
          onCellClick={c.handleCellClick}
          groupByHub={c.groupByHub && !c.searchedEmployee}
          canCopyUnmarked={c.canCopyUnmarked}
          unmarkedCountsByDate={c.unmarkedCountsByDate}
          copiedDate={c.copiedDate}
          onCopyUnmarked={c.handleCopyUnmarked}
        />
      )}

      {/* Single-cell Suggest Edit / Self-Leave Modal */}
      {c.selectedCell && c.viewMode === 'attendance' && (c.canSuggestEdit || c.canRequestSelfLeave) && (
        <AttendanceSuggestEditModal
          selectedCell={c.selectedCell}
          selfLeaveOnly={!c.canSuggestEdit && c.canRequestSelfLeave}
          onClose={c.handleCloseModal}
          onSubmitComplete={c.handleActionComplete}
        />
      )}

      {/* Simplified A.2: Multi-day updater / Viewer self-leave date grid */}
      {c.showBulkUpdateModal && (c.canSuggestEdit || c.canRequestSelfLeave) && (
        <SingleEmployeeBulkUpdateModal
          employees={c.baseEmployees}
          dateRange={c.dateRange}
          getCellData={c.getCellData}
          pendingMap={c.pendingMap}
          initialEmployeeId={c.canRequestSelfLeave && !c.canSuggestEdit ? (user?.employeeId || '') : (c.searchedEmployee?.id || '')}
          selfLeaveOnly={!c.canSuggestEdit && c.canRequestSelfLeave}
          onClose={() => c.setShowBulkUpdateModal(false)}
          onSubmitComplete={() => {
            c.setShowBulkUpdateModal(false);
            c.refreshBoard();
          }}
        />
      )}

      {/* Desktop Attendance Download Confirmation Modal */}
      {c.showDownloadModal && (
        <AttendanceDownloadModal
          startDate={c.startDate}
          endDate={c.endDate}
          dayCount={Array.isArray(c.dateRange) ? c.dateRange.length : 0}
          employeeCount={c.copySourceEmployees.length}
          hubLabel={c.selectedHubLabel}
          employeeName={c.searchedEmployee?.full_name || ''}
          isExportRunning={c.isDownloading}
          onConfirm={c.handleConfirmDownload}
          onClose={() => c.setShowDownloadModal(false)}
        />
      )}

      {/* Hub Roster Modal (One-Go Roster View for Team · Template Download for Editors+ · Upload for Master Admin) */}
      {c.showRosterModal && c.canViewRoster && (
        <RosterManagerModal
          employees={c.baseEmployees}
          initialStartDate={c.startDate}
          initialEndDate={c.endDate}
          canDownload={c.canDownloadRoster}
          canUpload={c.canUploadRoster}
          onClose={() => c.setShowRosterModal(false)}
          onPublishComplete={c.handleRosterPublishComplete}
        />
      )}
    </div>
  );
};

export default EmployeeAttendanceBoard;
