/**
 * EmployeeAttendanceBoard.jsx
 *
 * Manager-facing Attendance Board.
 * Renders a date-range grid (Desktop) or mobile list + inline mobile control bar (Phone).
 *
 * Role-based behavior:
 *   - Contributor: clicking a cell opens SuggestEditModal (Maker), or uses Multi-Day Update (A.2).
 *   - Editor/Admin: sees the pending approval queue + can approve/reject.
 *
 * Skill compliance:
 *   rbac-security-system §2 (UI Guards on all actions)
 *   master-header-system (MasterPageHeader with leftActions/rightActions)
 *   development-best-practices §4 (Strict modularity)
 */

import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { useAttendanceBoard } from '../../hooks/useAttendanceBoard';
import { hasAttendanceBoardEditorAccess } from '../../services/employees/unmarkedAttendanceTaskService';
import AttendanceGrid from './attendance/AttendanceGrid';
import AttendanceMobileList from './attendance/AttendanceMobileList';
import AttendanceApprovalDrawer from './attendance/AttendanceApprovalDrawer';
import AttendanceSuggestEditModal from './attendance/AttendanceSuggestEditModal';
import SingleEmployeeBulkUpdateModal from './attendance/SingleEmployeeBulkUpdateModal';
import AttendanceBoardHeader from './attendance/components/AttendanceBoardHeader';
import AttendanceDownloadModal from './attendance/components/AttendanceDownloadModal';
import {
  buildHubOptions,
  buildAttendanceSearchRecords,
  filterAndSortBoardEmployees,
  filterRecordsBySmartSearch,
} from './attendance/utils/attendanceBoardUtils';
import AttendanceMobileBar from './attendance/components/AttendanceMobileBar';
import {
  toISTDateString,
  shiftDateString,
  getPresetDateRange,
  getEmployeeJoiningDate,
  getEmployeeExitDate,
  isBeforeJoiningDate,
  isAfterExitDate,
  isDateInViewerLeaveWindow,
} from './attendance/utils/attendanceDateUtils';
import {
  isDateEligibleForUnmarkedCopy,
  getUnmarkedEmployeesForDate,
  formatUnmarkedAttendanceClipboardText,
  copyTextToClipboard,
} from './attendance/utils/unmarkedAttendanceCopyUtils';
import {
  startAttendanceExport,
  useAttendanceExportJob,
} from './attendance/utils/attendanceExportManager';
import './EmployeeAttendanceBoard.css';
import './attendance/AttendanceMobileList.css';
import { useLayoutShell } from '../../app/shells/useLayoutShell';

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
  const {
    employees, allEmployees, hubMap, dateRange, startDate, setStartDate,
    endDate, setEndDate, pendingRequests, pendingMap, isLoading: isBoardLoading,
    error, refreshBoard, getCellData,
    page, setPage, hasMore
  } = useAttendanceBoard(user);

  const { shellType } = useLayoutShell();

  const canApprove = permissions?.canUpdate || permissions?.canUpdateEmployeeAttendanceBoard;
  const canSuggestEdit = permissions?.canCreate || permissions?.canCreateEmployeeAttendanceBoard;
  const canRequestSelfLeave = Boolean(
    permissions?.canAccessEmployeeAttendanceBoard && !canSuggestEdit && user?.employeeId
  );
  // Strict Editor+ on BOTH Employees vertical & Attendance Board feature (intersection)
  const canCopyUnmarked = useMemo(() => hasAttendanceBoardEditorAccess(user), [user]);
  const todayStr = useMemo(() => toISTDateString(new Date()), []);

  // --- UI View Mode State ---
  // 'attendance' | 'pending-requests'
  // TODO(future-rebuild): 'planner' and 'pending-plans' modes parked per A.2/A.4/A.5.
  const [viewMode, setViewMode] = useState('attendance');
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [showBulkUpdateModal, setShowBulkUpdateModal] = useState(false);
  const [showMobileDatePicker, setShowMobileDatePicker] = useState(false);
  const [mobileMode, setMobileMode] = useState('by-day');
  const hasAutoSelectedMobileModeRef = useRef(false);

  // Dismissible "Apply leave here" coachmark for Attendance Board Viewers
  const leaveHintKey = user?.id ? `pp_apply_leave_hint_dismissed_${user.id}` : null;
  const [showLeaveHint, setShowLeaveHint] = useState(() => {
    if (!canRequestSelfLeave) return false;
    try {
      return !leaveHintKey || localStorage.getItem(leaveHintKey) !== '1';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    if (!canRequestSelfLeave) {
      setShowLeaveHint(false);
      return;
    }
    try {
      setShowLeaveHint(!leaveHintKey || localStorage.getItem(leaveHintKey) !== '1');
    } catch {
      setShowLeaveHint(true);
    }
  }, [canRequestSelfLeave, leaveHintKey]);

  const handleDismissLeaveHint = useCallback(() => {
    setShowLeaveHint(false);
    if (leaveHintKey) {
      try { localStorage.setItem(leaveHintKey, '1'); } catch { /* ignore */ }
    }
  }, [leaveHintKey]);

  const handleOpenBulkOrLeaveModal = useCallback(() => {
    if (showLeaveHint) handleDismissLeaveHint();
    setShowBulkUpdateModal(true);
  }, [showLeaveHint, handleDismissLeaveHint]);

  // --- Employee Search, Desktop Hub Filter & By-Hub Grouping State ---
  const [searchedEmployee, setSearchedEmployee] = useState(null);
  const [selectedHubId, setSelectedHubId] = useState('');
  const [groupByHub, setGroupByHub] = useState(false);

  // Single canonical employee pool for board, search, filters, and export (avoids repeating fallback)
  const baseEmployees = useMemo(
    () => (allEmployees.length > 0 ? allEmployees : employees),
    [allEmployees, employees]
  );

  // Derive unique Hub filter options from loaded employees (zero extra DB queries; Desktop-only per C.1)
  const hubOptions = useMemo(() => buildHubOptions(allEmployees), [allEmployees]);

  const handleHubChange = useCallback((hubId) => {
    setSelectedHubId(hubId || '');
    setSearchedEmployee(null);
    setPage(1);
  }, [setPage]);

  // Toggle "By Hub" grouping and reset pagination so hub groups stay contiguous from page 1
  const handleToggleGroupByHub = useCallback(() => {
    setGroupByHub((prev) => !prev);
    setPage(1);
  }, [setPage]);

  // Build Attendance Board search index (employee + hub/dept + attendance statuses in active date range)
  const searchRecords = useMemo(
    () => buildAttendanceSearchRecords(baseEmployees, dateRange, getCellData),
    [baseEmployees, dateRange, getCellData]
  );

  // Desktop: apply search, Hub filter, and optional By-Hub sort (paginated 50/page)
  const desktopOrderedPool = useMemo(
    () => filterAndSortBoardEmployees(baseEmployees, selectedHubId, groupByHub),
    [baseEmployees, selectedHubId, groupByHub]
  );

  const [searchQuery, setSearchQuery] = useState('');

  const desktopFilteredEmployees = useMemo(() => {
    if (searchedEmployee) return [searchedEmployee];
    if (searchQuery.trim()) {
      return filterRecordsBySmartSearch(desktopOrderedPool, searchQuery);
    }
    if (!selectedHubId && !groupByHub) return employees;
    const startIdx = (page - 1) * 50;
    return desktopOrderedPool.slice(startIdx, startIdx + 50);
  }, [employees, desktopOrderedPool, searchedEmployee, searchQuery, selectedHubId, groupByHub, page]);

  const desktopHasMore = useMemo(() => {
    if (searchedEmployee || searchQuery.trim()) return false;
    if (!selectedHubId && !groupByHub) return hasMore;
    return page * 50 < desktopOrderedPool.length;
  }, [desktopOrderedPool.length, searchedEmployee, searchQuery, selectedHubId, groupByHub, page, hasMore]);

  const mobileEmployees = useMemo(() => {
    if (searchQuery.trim()) {
      return filterRecordsBySmartSearch(baseEmployees, searchQuery);
    }
    if (!searchedEmployee) return baseEmployees;
    return baseEmployees.some((e) => e.id === searchedEmployee.id)
      ? baseEmployees
      : [searchedEmployee, ...baseEmployees];
  }, [baseEmployees, searchedEmployee, searchQuery]);

  const displayedEmployees = shellType === 'mobile' ? mobileEmployees : desktopFilteredEmployees;
  const isSingleMobileEmployee = mobileEmployees.length <= 1;

  // Keep mobileMode aligned with employee count & search selection
  useEffect(() => {
    if (isSingleMobileEmployee) {
      setMobileMode('by-employee');
    } else if (!hasAutoSelectedMobileModeRef.current) {
      hasAutoSelectedMobileModeRef.current = true;
      if (!searchedEmployee) setMobileMode('by-day');
    }
  }, [isSingleMobileEmployee, searchedEmployee]);

  useEffect(() => {
    if (searchedEmployee && !isSingleMobileEmployee) {
      setMobileMode('by-employee');
    }
  }, [searchedEmployee, isSingleMobileEmployee]);

  const findEmployeeById = useCallback(
    (empId) => baseEmployees.find((e) => e.id === empId) || null,
    [baseEmployees]
  );

  const handleSearchSelect = useCallback((item) => {
    if (!item) return;
    // Resolve full employee record (with hubs, joining_date, exit_date) from board pool
    setSearchedEmployee(findEmployeeById(item.id) || item);
  }, [findEmployeeById]);

  const handleMobileSelectEmployee = useCallback((empId) => {
    if (!empId) {
      setSearchedEmployee(null);
      return;
    }
    const found = findEmployeeById(empId);
    if (found) setSearchedEmployee(found);
  }, [findEmployeeById]);

  const handleSetPage = useCallback((updater) => {
    setSearchedEmployee(null);
    setPage(updater);
  }, [setPage]);

  // --- Desktop Copy Unmarked Attendances (2+ days old, Editor+ on feature & vertical) ---
  const [copiedDate, setCopiedDate] = useState(null);
  const copyTimeoutRef = useRef(null);

  // --- Desktop Attendance Export (.xlsx) — Confirmation Modal + Background Runner ---
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const exportJob = useAttendanceExportJob();
  const isDownloading = exportJob.status === 'running';

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  const copySourceEmployees = useMemo(() => {
    if (searchedEmployee) return [searchedEmployee];
    return desktopOrderedPool;
  }, [searchedEmployee, desktopOrderedPool]);

  const unmarkedCountsByDate = useMemo(() => {
    if (shellType === 'mobile' || !canCopyUnmarked || !Array.isArray(dateRange)) {
      return {};
    }
    const counts = {};
    dateRange.forEach((date) => {
      if (isDateEligibleForUnmarkedCopy(date, todayStr)) {
        counts[date] = getUnmarkedEmployeesForDate(copySourceEmployees, date, getCellData).length;
      }
    });
    return counts;
  }, [shellType, canCopyUnmarked, dateRange, todayStr, copySourceEmployees, getCellData]);

  const handleCopyUnmarked = useCallback(async (dateStr) => {
    if (!canCopyUnmarked || !dateStr || !isDateEligibleForUnmarkedCopy(dateStr, todayStr)) {
      return;
    }
    try {
      const unmarked = getUnmarkedEmployeesForDate(copySourceEmployees, dateStr, getCellData);
      if (unmarked.length === 0) return;
      const text = formatUnmarkedAttendanceClipboardText(dateStr, unmarked);
      const copied = await copyTextToClipboard(text);
      if (copied) {
        setCopiedDate(dateStr);
        if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
        copyTimeoutRef.current = setTimeout(() => {
          setCopiedDate(null);
        }, 2000);
      }
    } catch (err) {
      console.error('[EmployeeAttendanceBoard] handleCopyUnmarked error:', err);
    }
  }, [canCopyUnmarked, todayStr, copySourceEmployees, getCellData]);

  const selectedHubLabel = useMemo(() => {
    if (!selectedHubId) return '';
    return hubOptions.find((opt) => opt.value === selectedHubId)?.label || '';
  }, [selectedHubId, hubOptions]);

  const handleOpenDownloadModal = useCallback(() => {
    if (isDownloading || isBoardLoading || copySourceEmployees.length === 0 || !Array.isArray(dateRange) || dateRange.length === 0) {
      return;
    }
    setShowDownloadModal(true);
  }, [isDownloading, isBoardLoading, copySourceEmployees.length, dateRange]);

  const handleConfirmDownload = useCallback(() => {
    setShowDownloadModal(false);
    // Runs asynchronously in module-level manager so the rest of the app remains 100% usable
    startAttendanceExport({
      employees: copySourceEmployees,
      dateRange,
      getCellData,
      hubMap,
      startDate,
      endDate,
      hubLabel: selectedHubLabel,
      employeeName: searchedEmployee?.full_name || '',
    });
  }, [
    copySourceEmployees,
    dateRange,
    getCellData,
    hubMap,
    startDate,
    endDate,
    selectedHubLabel,
    searchedEmployee,
  ]);

  // --- Modals & Cell Selection ---
  const [selectedCell, setSelectedCell] = useState(null);

  const handleCellClick = useCallback((empId, date) => {
    const record = getCellData(empId, date);
    const emp = displayedEmployees.find((e) => e.id === empId) || findEmployeeById(empId);
    const joiningDate = getEmployeeJoiningDate(emp);
    const exitDate = getEmployeeExitDate(emp);

    const employeeName = emp?.full_name || emp?.name || 'Unknown Employee';

    // Block marking attendance outside the employee's employment window (allow Editors to review legacy pending edits)
    if (isBeforeJoiningDate(date, joiningDate) || isAfterExitDate(date, exitDate)) {
      if (canApprove && record?.has_pending_edit) {
        setSelectedCell({ employeeId: empId, date, record, employeeName, joiningDate, exitDate });
        setViewMode('pending-requests');
      }
      return;
    }

    // Viewers can only open self-service Leave modal for own row on dates 7–60 days ahead
    if (!canSuggestEdit && !canApprove) {
      if (
        !canRequestSelfLeave ||
        empId !== user?.employeeId ||
        !isDateInViewerLeaveWindow(date, todayStr)
      ) {
        return;
      }
    }

    setSelectedCell({ employeeId: empId, date, record, employeeName, joiningDate, exitDate });
    if (canApprove && record?.has_pending_edit) {
      setViewMode('pending-requests');
    }
  }, [getCellData, canApprove, canSuggestEdit, canRequestSelfLeave, user?.employeeId, todayStr, displayedEmployees, findEmployeeById]);

  const handleCloseModal = useCallback(() => {
    setSelectedCell(null);
    setViewMode('attendance');
  }, []);

  const handleActionComplete = useCallback(() => {
    handleCloseModal();
    refreshBoard();
  }, [handleCloseModal, refreshBoard]);

  // --- ATTENDANCE DATE PICKERS (Android-8-safe IST serialization) ---
  const [inputStart, setInputStart] = useState(startDate);
  const [inputEnd, setInputEnd] = useState(endDate);

  const parsedStart = useMemo(() => inputStart ? new Date(inputStart + 'T00:00:00') : null, [inputStart]);
  const parsedEnd = useMemo(() => inputEnd ? new Date(inputEnd + 'T00:00:00') : null, [inputEnd]);

  const handleRangeChange = (dates) => {
    const [start, end] = dates;
    setInputStart(start ? toISTDateString(new Date(start)) : '');
    setInputEnd(end ? toISTDateString(new Date(end)) : '');
  };

  const applyDateRange = useCallback((nextStart, nextEnd, closeMobilePicker = false) => {
    if (!nextStart || !nextEnd || nextEnd < nextStart) return;
    setInputStart(nextStart);
    setInputEnd(nextEnd);
    setStartDate(nextStart);
    setEndDate(nextEnd);
    setPage(1);
    if (closeMobilePicker) setShowMobileDatePicker(false);
  }, [setStartDate, setEndDate, setPage]);

  const handleApplyDates = useCallback(
    () => applyDateRange(inputStart, inputEnd, true),
    [applyDateRange, inputStart, inputEnd]
  );

  // Mobile 1-tap week shift (◀ / ▶)
  const handleShiftWeek = useCallback(
    (deltaDays) => applyDateRange(shiftDateString(startDate, deltaDays), shiftDateString(endDate, deltaDays)),
    [applyDateRange, startDate, endDate]
  );

  // Quick date presets (This Week / Last 14 Days / Current Month / Last Month)
  const handleApplyPreset = useCallback((preset) => {
    const { startDate: fromStr, endDate: toStr } = getPresetDateRange(preset);
    applyDateRange(fromStr, toStr, true);
  }, [applyDateRange]);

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
        viewMode={viewMode}
        setViewMode={setViewMode}
        isMenuOpen={isMenuOpen}
        setIsMenuOpen={setIsMenuOpen}
        onOpenBulkUpdate={handleOpenBulkOrLeaveModal}
        parsedStart={parsedStart}
        parsedEnd={parsedEnd}
        handleRangeChange={handleRangeChange}
        handleApplyDates={handleApplyDates}
        onApplyPreset={handleApplyPreset}
        page={page}
        setPage={handleSetPage}
        hasMore={desktopHasMore}
        hubOptions={hubOptions}
        selectedHubId={selectedHubId}
        onHubChange={handleHubChange}
        groupByHub={groupByHub}
        onToggleGroupByHub={handleToggleGroupByHub}
        shellType={shellType}
        isBoardLoading={isBoardLoading}
        refreshBoard={refreshBoard}
        onDownload={handleOpenDownloadModal}
        isDownloading={isDownloading}
        canDownload={copySourceEmployees.length > 0 && Array.isArray(dateRange) && dateRange.length > 0}
        exportCount={copySourceEmployees.length}
        pendingRequestsCount={pendingRequests.length}
        canApprove={canApprove}
        canSuggestEdit={canSuggestEdit}
        canRequestSelfLeave={canRequestSelfLeave}
        showLeaveHint={showLeaveHint}
        onDismissLeaveHint={handleDismissLeaveHint}
        searchQuery={searchQuery}
        searchRecords={searchRecords}
        recordType="Attendance"
        searchPlaceholder="Filter attendance… (name, code, hub)"
        searchScopeLabel="Attendance Board"
        onSearchSelect={handleSearchSelect}
        onSearchQueryChange={setSearchQuery}
      />

      {/* Mobile-Only Inline Control Strip (MobileHeader intentionally omits leftActions/rightActions) */}
      {shellType === 'mobile' && viewMode === 'attendance' && (
        <AttendanceMobileBar
          startDate={startDate}
          endDate={endDate}
          inputStart={inputStart}
          inputEnd={inputEnd}
          setInputStart={setInputStart}
          setInputEnd={setInputEnd}
          showDatePicker={showMobileDatePicker}
          setShowDatePicker={setShowMobileDatePicker}
          onShiftWeek={handleShiftWeek}
          onApplyPreset={handleApplyPreset}
          onApplyDates={handleApplyDates}
          canSuggestEdit={canSuggestEdit}
          canRequestSelfLeave={canRequestSelfLeave}
          showLeaveHint={showLeaveHint}
          onDismissLeaveHint={handleDismissLeaveHint}
          canApprove={canApprove}
          pendingRequestsCount={pendingRequests.length}
          isBoardLoading={isBoardLoading}
          onOpenBulkUpdate={handleOpenBulkOrLeaveModal}
          onOpenApprovals={() => setViewMode('pending-requests')}
          onRefresh={refreshBoard}
          mobileMode={mobileMode}
          onMobileModeChange={setMobileMode}
          employees={mobileEmployees}
          selectedEmployeeId={searchedEmployee?.id || mobileEmployees?.[0]?.id || ''}
          onSelectEmployee={handleMobileSelectEmployee}
        />
      )}

      {/* Active Employee Search Filter Bar (Desktop) */}
      {shellType !== 'mobile' && searchedEmployee && viewMode === 'attendance' && (
        <div className="attendance-board__search-filter-bar">
          <span className="attendance-board__search-filter-label">
            Showing employee:
          </span>
          <span className="attendance-board__search-filter-chip">
            {searchedEmployee.full_name}
            {searchedEmployee.emp_code && (
              <span className="badge-base">{searchedEmployee.emp_code}</span>
            )}
          </span>
          <button
            type="button"
            className="halo-button attendance-board__search-filter-clear"
            onClick={() => setSearchedEmployee(null)}
          >
            ✕ Show All
          </button>
        </div>
      )}

      {/* Error state */}
      {viewMode === 'attendance' && error && (
        <div className="attendance-board__error">
          <p>⚠ {error}</p>
        </div>
      )}

      {/* Main Content */}
      {viewMode === 'pending-requests' ? (
        <AttendanceApprovalDrawer
          isOpen={true}
          selectedCell={selectedCell}
          pendingRequests={pendingRequests}
          currentUser={user}
          onClose={handleCloseModal}
          onActionComplete={handleActionComplete}
        />
      ) : shellType === 'mobile' ? (
        <AttendanceMobileList
          employees={displayedEmployees}
          dateRange={dateRange}
          getCellData={getCellData}
          hubMap={hubMap}
          isLoading={isBoardLoading}
          onCellClick={handleCellClick}
          selectedEmployeeId={searchedEmployee?.id || ''}
          onSelectEmployee={handleMobileSelectEmployee}
          mobileMode={mobileMode}
          onMobileModeChange={setMobileMode}
          hideModeHeader={true}
        />
      ) : (
        <AttendanceGrid
          employees={displayedEmployees}
          dateRange={dateRange}
          getCellData={getCellData}
          hubMap={hubMap}
          isLoading={isBoardLoading}
          onCellClick={handleCellClick}
          groupByHub={groupByHub && !searchedEmployee}
          canCopyUnmarked={canCopyUnmarked}
          unmarkedCountsByDate={unmarkedCountsByDate}
          copiedDate={copiedDate}
          onCopyUnmarked={handleCopyUnmarked}
        />
      )}

      {/* Single-cell Suggest Edit / Self-Leave Modal */}
      {selectedCell && viewMode === 'attendance' && (canSuggestEdit || canRequestSelfLeave) && (
        <AttendanceSuggestEditModal
          selectedCell={selectedCell}
          selfLeaveOnly={!canSuggestEdit && canRequestSelfLeave}
          onClose={handleCloseModal}
          onSubmitComplete={handleActionComplete}
        />
      )}

      {/* Simplified A.2: Multi-day updater / Viewer self-leave date grid */}
      {showBulkUpdateModal && (canSuggestEdit || canRequestSelfLeave) && (
        <SingleEmployeeBulkUpdateModal
          employees={baseEmployees}
          dateRange={dateRange}
          getCellData={getCellData}
          pendingMap={pendingMap}
          initialEmployeeId={canRequestSelfLeave && !canSuggestEdit ? (user?.employeeId || '') : (searchedEmployee?.id || '')}
          selfLeaveOnly={!canSuggestEdit && canRequestSelfLeave}
          onClose={() => setShowBulkUpdateModal(false)}
          onSubmitComplete={() => {
            setShowBulkUpdateModal(false);
            refreshBoard();
          }}
        />
      )}

      {/* Desktop Attendance Download Confirmation Modal */}
      {showDownloadModal && (
        <AttendanceDownloadModal
          startDate={startDate}
          endDate={endDate}
          dayCount={Array.isArray(dateRange) ? dateRange.length : 0}
          employeeCount={copySourceEmployees.length}
          hubLabel={selectedHubLabel}
          employeeName={searchedEmployee?.full_name || ''}
          isExportRunning={isDownloading}
          onConfirm={handleConfirmDownload}
          onClose={() => setShowDownloadModal(false)}
        />
      )}
    </div>
  );
};

export default EmployeeAttendanceBoard;
