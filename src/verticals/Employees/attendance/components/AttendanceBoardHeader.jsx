import React from 'react';
import MasterPageHeader from '../../../../components/layout/MasterPageHeader';
import DatePicker from 'react-datepicker';
import 'react-datepicker/dist/react-datepicker.css';
import AttendanceLegend from '../AttendanceLegend';
import CustomSelect from '../../../../components/ui/CustomSelect';
import RBACManageButton from '../../../../components/ui/RBACManageButton';
import BoardFilterPill from '../../../../components/ui/board-menu/BoardFilterPill';
import ActionHintPopup from '../../../../components/ui/ActionHintPopup';
import { IconRefresh, IconDownload, IconChevronLeft, IconChevronRightSingle, IconPlus, IconCalendar } from '../../../../components/ui/Icons';
import { ATTENDANCE_DATE_PRESETS } from '../utils/attendanceDateUtils';

// TODO(future-rebuild): Bulk Schedule Planner controls parked per A.2/A.4/A.5; replaced by "+ Multi" button.
// External wiring (useSchedulePlanner + schedulePlannerService) remains intact.

const CustomDateInput = React.forwardRef(({ value, onClick, className, placeholder }, ref) => {
  // Single-spaced separator keeps the range pill compact on 11"/13" laptops
  const formattedValue = value ? value.replace(' - ', ' to ') : '';
  return (
    <input
      value={formattedValue}
      onClick={onClick}
      className={className}
      placeholder={placeholder}
      aria-label="Attendance date range"
      ref={ref}
      readOnly
    />
  );
});
CustomDateInput.displayName = 'CustomDateInput';

const AttendanceBoardHeader = ({
  // Core Shell Props
  user, permissions, setActiveVertical, onShowBottomNav, isSubSidebarOpen, setIsSubSidebarOpen, SidebarComponent, verticals, activeVertical,
  // View State
  viewMode, setViewMode, isMenuOpen, setIsMenuOpen, onOpenBulkUpdate,
  // Board State
  parsedStart, parsedEnd, handleRangeChange, handleApplyDates, onApplyPreset,
  page, setPage, hasMore, isBoardLoading, refreshBoard,
  pendingRequestsCount = 0,
  // Desktop Attendance Export (.xlsx) & Master Admin Roster Manager
  onDownload, isDownloading = false, canDownload = false, exportCount = 0,
  canManageRoster = false, onOpenRosterModal,
  // Desktop-only Hub Filter (C.1), By-Hub Grouping & Shell Type (B.3)
  hubOptions = [], selectedHubId = '', onHubChange,
  groupByHub = false, onToggleGroupByHub,
  shellType = 'desktop',
  // Permissions
  canApprove, canSuggestEdit,
  canRequestSelfLeave = false, showLeaveHint = false, onDismissLeaveHint,
  searchQuery = '',
  // Attendance Board Search (records-mode SearchBar)
  searchRecords, recordType, searchPlaceholder, searchScopeLabel, onSearchSelect, onSearchQueryChange
}) => {
  const downloadTitle = isDownloading
    ? 'Preparing attendance export…'
    : exportCount > 0
      ? `Download attendance for ${exportCount} ${exportCount === 1 ? 'employee' : 'employees'} (.xlsx)`
      : 'Download attendance (.xlsx)';

  const headerLeftActions = (
    <div className="attendance-board__left-actions">
      {viewMode === 'pending-requests' ? (
        <button
          type="button"
          className="halo-button master-action-btn"
          onClick={() => setViewMode('attendance')}
        >
          <span>←</span> Back to Board
        </button>
      ) : (
        <>
          <div className="attendance-board__date-range">
            <DatePicker
              selectsRange={true}
              startDate={parsedStart}
              endDate={parsedEnd}
              onChange={handleRangeChange}
              monthsShown={2}
              calendarStartDay={1}
              dateFormat="dd-MM-yyyy"
              className="attendance-board__date-input attendance-board__date-input--range"
              wrapperClassName="attendance-board__date-wrapper"
              portalId="root"
              placeholderText="Select Date Range"
              customInput={<CustomDateInput />}
            />
            <button
              type="button"
              className="attendance-board__go-btn"
              onClick={handleApplyDates}
              aria-label="Apply Dates"
            >
              Apply
            </button>
          </div>

          {/* 1-click By Hub grouping toggle (reuses global BoardFilterPill primitive) */}
          {onToggleGroupByHub && (
            <BoardFilterPill
              active={groupByHub}
              onClick={onToggleGroupByHub}
              title={groupByHub ? 'Sort alphabetically by employee name' : 'Group employees by hub'}
            >
              By Hub
            </BoardFilterPill>
          )}
        </>
      )}
    </div>
  );

  const headerRightActions = (
    <>
      {viewMode === 'pending-requests' ? null : (
        <>
          {/* Simplified A.2: Single-employee, multi-day updater (compact label for laptop viewports) */}
          {canSuggestEdit && (
            <button
              type="button"
              className="halo-button master-action-btn"
              onClick={onOpenBulkUpdate}
              title="Update multiple dates for one employee at once."
            >
              + Multi
            </button>
          )}

          {/* Viewer self-service future leave: '+' icon only + coachmark popup */}
          {!canSuggestEdit && canRequestSelfLeave && (
            <div className="action-hint-anchor">
              <button
                type="button"
                className={`halo-button attendance-board__leave-plus-btn${showLeaveHint ? ' action-hint-glow' : ''}`}
                onClick={onOpenBulkUpdate}
                title="Apply for future leave"
                aria-label="Apply for leave"
              >
                <IconPlus size={16} strokeWidth={2.2} />
              </button>
              <ActionHintPopup
                text="Apply leave here"
                isOpen={showLeaveHint}
                onDismiss={onDismissLeaveHint}
                align="right"
              />
            </div>
          )}

          {/* Individual edit request approval queue — editors only (with live pending badge) */}
          {canApprove && (
            <button
              type="button"
              className="halo-button master-action-btn attendance-board__approval-btn"
              onClick={() => setViewMode('pending-requests')}
            >
              {pendingRequestsCount > 0 && (
                <span className="attendance-board__pending-badge">
                  {pendingRequestsCount}
                </span>
              )}
              Approvals
            </button>
          )}

          {/* Master Admin-only Roster Manager (all-hubs template download + upload) */}
          {shellType !== 'mobile' && canManageRoster && onOpenRosterModal && (
            <button
              type="button"
              className="halo-button master-action-btn"
              onClick={onOpenRosterModal}
              title="Download hub-wise roster template or upload filled roster (.xlsx)"
            >
              <IconCalendar size={14} strokeWidth={2} />
              <span>Roster</span>
            </button>
          )}

          {/* Desktop-only icon-only Download (.xlsx) — mirrors Refresh preset for compact laptop headers */}
          {shellType !== 'mobile' && onDownload && (
            <button
              type="button"
              className="halo-button attendance-board__download-btn"
              onClick={onDownload}
              disabled={!canDownload || isBoardLoading || isDownloading}
              title={downloadTitle}
              aria-label="Download attendance"
            >
              <IconDownload size={16} strokeWidth={1.8} />
            </button>
          )}

          {/* Icon-only Refresh to save horizontal space on 11"/13" laptop headers */}
          <button
            type="button"
            className={`halo-button attendance-board__refresh-btn${isBoardLoading ? ' attendance-board__refresh-btn--loading' : ''}`}
            onClick={refreshBoard}
            disabled={isBoardLoading}
            title={isBoardLoading ? 'Refreshing attendance…' : 'Refresh attendance'}
            aria-label="Refresh attendance"
          >
            <IconRefresh size={16} strokeWidth={1.8} />
          </button>
        </>
      )}
      <RBACManageButton
        user={user}
        verticalId="EMPLOYEES"
        featureId="canAccessEmployeeAttendanceBoard"
        label="Attendance Board"
      />
    </>
  );

  /* Scoped BEM layout for Row 4 expanded menu (Desktop only — Mobile omits pagination, hub filter & legend per B.3/C.1/C.2) */
  const headerExpandedLeft = (viewMode === 'pending-requests' || shellType === 'mobile') ? null : (
    <div className="attendance-board__menu-content">
      <div className="attendance-board__menu-controls">
        {/* Desktop-only Hub Filter (C.1) */}
        {hubOptions.length > 1 && onHubChange && (
          <div className="attendance-board__hub-filter">
            <CustomSelect
              value={selectedHubId}
              onChange={onHubChange}
              placeholder="All Hubs"
              className="attendance-board__hub-select"
              options={hubOptions}
            />
          </div>
        )}

        {/* Desktop Quick Date Presets (C.3) — unified segmented control matching BoardViewToggle */}
        {onApplyPreset && (
          <div className="board-view-toggle attendance-board__desktop-presets" role="group" aria-label="Quick date presets">
            {ATTENDANCE_DATE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="board-view-toggle__btn"
                onClick={() => { onApplyPreset(preset.id); setIsMenuOpen(false); }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        )}

        <div className="attendance-board__pagination" role="group" aria-label="Pagination">
          <button
            type="button"
            className="attendance-board__page-btn"
            onClick={() => setPage(p => Math.max(1, p - 1))}
            disabled={page === 1}
            aria-label="Previous page"
            title="Previous page"
          >
            <IconChevronLeft size={14} />
          </button>
          <span className="attendance-board__page-label">
            Page {page}
          </span>
          <button
            type="button"
            className="attendance-board__page-btn"
            onClick={() => setPage(p => p + 1)}
            disabled={!hasMore}
            aria-label="Next page"
            title="Next page"
          >
            <IconChevronRightSingle size={14} />
          </button>
        </div>
      </div>

      <div className="attendance-board__menu-legend">
        <AttendanceLegend />
      </div>
    </div>
  );

  return (
    <MasterPageHeader
      title={
        viewMode === 'pending-requests'
          ? 'Pending Edit Requests'
          : 'Attendance Board'
      }
      description={
        viewMode === 'pending-requests' ? (
          <span>Review and approve pending attendance edit requests from your team.</span>
        ) : (
          <span>
            Daily log for employee shifts, check-ins, and leave tracking.
          </span>
        )
      }
      setActiveVertical={setActiveVertical}
      onShowBottomNav={onShowBottomNav}
      isSubSidebarOpen={isSubSidebarOpen}
      onSidebarToggle={setIsSubSidebarOpen}
      hideMenuClose={true}
      SidebarComponent={SidebarComponent}
      user={user}
      permissions={permissions}
      verticals={verticals}
      activeVertical={activeVertical}
      leftActions={headerLeftActions}
      rightActions={headerRightActions}
      expandedLeft={headerExpandedLeft}
      isMenuOpen={isMenuOpen}
      setIsMenuOpen={setIsMenuOpen}
      searchRecords={searchRecords}
      recordType={recordType}
      searchPlaceholder={searchPlaceholder}
      searchScopeLabel={searchScopeLabel}
      onSearchSelect={onSearchSelect}
      onSearchQueryChange={onSearchQueryChange}
      hideSearchBar={viewMode === 'pending-requests' || shellType === 'mobile'}
      mobileBottomAction="search"
      mobileSearch={
        viewMode === 'attendance'
          ? {
              value: searchQuery,
              onChange: onSearchQueryChange,
              placeholder: searchPlaceholder,
            }
          : null
      }
    />
  );
};

export default AttendanceBoardHeader;
