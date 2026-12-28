// @prod-critical
import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { useAttendanceBoard, resolveAttendanceEmployeeFilters } from '../../../../hooks/useAttendanceBoard';
import { hasAttendanceBoardEditorAccess } from '../../../../services/employees/unmarkedAttendanceTaskService';
import { useLayoutShell } from '../../../../app/shells/useLayoutShell';
import {
  buildHubOptions,
  buildAttendanceSearchRecords,
  filterAndSortBoardEmployees,
  filterRecordsBySmartSearch,
} from '../utils/attendanceBoardUtils';
import {
  toISTDateString,
  shiftDateString,
  getPresetDateRange,
  getEmployeeJoiningDate,
  getEmployeeExitDate,
  isBeforeJoiningDate,
  isAfterExitDate,
  isDateInViewerLeaveWindow,
} from '../utils/attendanceDateUtils';
import {
  isDateEligibleForUnmarkedCopy,
  getUnmarkedEmployeesForDate,
  formatUnmarkedAttendanceClipboardText,
  copyTextToClipboard,
} from '../utils/unmarkedAttendanceCopyUtils';
import {
  startAttendanceExport,
  useAttendanceExportJob,
} from '../utils/attendanceExportManager';

/**
 * useAttendanceBoardController
 *
 * Encapsulates all state, filters, search, pagination, clipboard copy,
 * export runner, date-range navigation, and modal orchestration for
 * EmployeeAttendanceBoard.
 */
export function useAttendanceBoardController({ user, permissions }) {
  const {
    employees, allEmployees, hubMap, dateRange, startDate, setStartDate,
    endDate, setEndDate, pendingRequests, pendingMap, isLoading: isBoardLoading,
    error, refreshBoard, getCellData,
    page, setPage, hasMore,
  } = useAttendanceBoard(user);

  const { shellType } = useLayoutShell();

  const canApprove = permissions?.canUpdate || permissions?.canUpdateEmployeeAttendanceBoard;
  const canSuggestEdit = permissions?.canCreate || permissions?.canCreateEmployeeAttendanceBoard;
  const canRequestSelfLeave = Boolean(
    permissions?.canAccessEmployeeAttendanceBoard && !canSuggestEdit && user?.employeeId
  );
  // Roster capabilities (Desktop-only .xlsx workflow; Roster View removed):
  // - Contributors, Editors, Vertical Admins & Master roles can download the pre-filled template
  //   (Vertical Contributors automatically receive their reporting tree's scoped team).
  // - Upload Roster is frontend-locked to Master Admin for now; backend RPC already permits
  //   'editor' & 'admin' so unlocking for Editors & Vertical Admins later is a 1-line UI switch.
  const isMasterAdmin = user?.roleId === 'master_admin';
  const canDownloadRoster = Boolean(shellType !== 'mobile' && (isMasterAdmin || canSuggestEdit));
  const canUploadRoster = Boolean(shellType !== 'mobile' && isMasterAdmin);
  const canManageRoster = Boolean(canDownloadRoster || canUploadRoster);
  const isRosterTeamScoped = useMemo(() => {
    const { filters } = resolveAttendanceEmployeeFilters(user);
    return Array.isArray(filters?.employeeIds);
  }, [user]);
  // Strict Editor+ on BOTH Employees vertical & Attendance Board feature (intersection)
  const canCopyUnmarked = useMemo(() => hasAttendanceBoardEditorAccess(user), [user]);
  const todayStr = useMemo(() => toISTDateString(new Date()), []);

  // --- UI View Mode State ('attendance' | 'pending-requests') ---
  const [viewMode, setViewMode] = useState('attendance');
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [showBulkUpdateModal, setShowBulkUpdateModal] = useState(false);
  const [showRosterModal, setShowRosterModal] = useState(false);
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
  const [searchQuery, setSearchQuery] = useState('');

  const baseEmployees = useMemo(
    () => (allEmployees.length > 0 ? allEmployees : employees),
    [allEmployees, employees]
  );

  const hubOptions = useMemo(() => buildHubOptions(allEmployees), [allEmployees]);

  const handleHubChange = useCallback((hubId) => {
    setSelectedHubId(hubId || '');
    setSearchedEmployee(null);
    setPage(1);
  }, [setPage]);

  const handleToggleGroupByHub = useCallback(() => {
    setGroupByHub((prev) => !prev);
    setPage(1);
  }, [setPage]);

  const searchRecords = useMemo(
    () => buildAttendanceSearchRecords(baseEmployees, dateRange, getCellData),
    [baseEmployees, dateRange, getCellData]
  );

  const desktopOrderedPool = useMemo(
    () => filterAndSortBoardEmployees(baseEmployees, selectedHubId, groupByHub),
    [baseEmployees, selectedHubId, groupByHub]
  );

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

  // --- Desktop Copy Unmarked Attendances & Export Runner ---
  const [copiedDate, setCopiedDate] = useState(null);
  const copyTimeoutRef = useRef(null);
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const exportJob = useAttendanceExportJob();
  const isDownloading = exportJob.status === 'running';

  useEffect(() => () => {
    if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
  }, []);

  const copySourceEmployees = useMemo(
    () => (searchedEmployee ? [searchedEmployee] : desktopOrderedPool),
    [searchedEmployee, desktopOrderedPool]
  );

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
        copyTimeoutRef.current = setTimeout(() => setCopiedDate(null), 2000);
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

  const handleOpenRosterModal = useCallback(() => {
    if (!canManageRoster) return;
    setShowRosterModal(true);
  }, [canManageRoster]);

  const handleRosterPublishComplete = useCallback(() => {
    refreshBoard();
  }, [refreshBoard]);

  const handleConfirmDownload = useCallback(() => {
    setShowDownloadModal(false);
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
  }, [copySourceEmployees, dateRange, getCellData, hubMap, startDate, endDate, selectedHubLabel, searchedEmployee]);

  // --- Modals & Cell Selection ---
  const [selectedCell, setSelectedCell] = useState(null);

  const handleCellClick = useCallback((empId, date) => {
    const record = getCellData(empId, date);
    const emp = displayedEmployees.find((e) => e.id === empId) || findEmployeeById(empId);
    const joiningDate = getEmployeeJoiningDate(emp);
    const exitDate = getEmployeeExitDate(emp);
    const employeeName = emp?.full_name || emp?.name || 'Unknown Employee';

    if (isBeforeJoiningDate(date, joiningDate) || isAfterExitDate(date, exitDate)) {
      if (canApprove && record?.has_pending_edit) {
        setSelectedCell({ employeeId: empId, date, record, employeeName, joiningDate, exitDate });
        setViewMode('pending-requests');
      }
      return;
    }

    if (!canSuggestEdit && !canApprove) {
      if (!canRequestSelfLeave || empId !== user?.employeeId || !isDateInViewerLeaveWindow(date, todayStr)) {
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

  // --- Attendance Date Pickers (Android-8-safe IST serialization) ---
  const [inputStart, setInputStart] = useState(startDate);
  const [inputEnd, setInputEnd] = useState(endDate);

  const parsedStart = useMemo(() => (inputStart ? new Date(inputStart + 'T00:00:00') : null), [inputStart]);
  const parsedEnd = useMemo(() => (inputEnd ? new Date(inputEnd + 'T00:00:00') : null), [inputEnd]);

  const handleRangeChange = useCallback((dates) => {
    const [start, end] = dates;
    setInputStart(start ? toISTDateString(new Date(start)) : '');
    setInputEnd(end ? toISTDateString(new Date(end)) : '');
  }, []);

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

  const handleShiftWeek = useCallback(
    (deltaDays) => applyDateRange(shiftDateString(startDate, deltaDays), shiftDateString(endDate, deltaDays)),
    [applyDateRange, startDate, endDate]
  );

  const handleApplyPreset = useCallback((preset) => {
    const { startDate: fromStr, endDate: toStr } = getPresetDateRange(preset);
    applyDateRange(fromStr, toStr, true);
  }, [applyDateRange]);

  return {
    shellType,
    hubMap,
    dateRange,
    startDate,
    endDate,
    pendingRequests,
    pendingMap,
    isBoardLoading,
    error,
    refreshBoard,
    getCellData,
    page,
    canApprove,
    canSuggestEdit,
    canRequestSelfLeave,
    canCopyUnmarked,
    isMasterAdmin,
    canManageRoster,
    canDownloadRoster,
    canUploadRoster,
    isRosterTeamScoped,
    viewMode,
    setViewMode,
    isMenuOpen,
    setIsMenuOpen,
    showBulkUpdateModal,
    setShowBulkUpdateModal,
    showRosterModal,
    setShowRosterModal,
    showMobileDatePicker,
    setShowMobileDatePicker,
    mobileMode,
    setMobileMode,
    showLeaveHint,
    handleDismissLeaveHint,
    handleOpenBulkOrLeaveModal,
    searchedEmployee,
    setSearchedEmployee,
    selectedHubId,
    selectedHubLabel,
    groupByHub,
    searchQuery,
    setSearchQuery,
    baseEmployees,
    hubOptions,
    searchRecords,
    desktopHasMore,
    mobileEmployees,
    displayedEmployees,
    copySourceEmployees,
    unmarkedCountsByDate,
    copiedDate,
    showDownloadModal,
    setShowDownloadModal,
    isDownloading,
    selectedCell,
    inputStart,
    setInputStart,
    inputEnd,
    setInputEnd,
    parsedStart,
    parsedEnd,
    handleHubChange,
    handleToggleGroupByHub,
    handleSearchSelect,
    handleMobileSelectEmployee,
    handleSetPage,
    handleCopyUnmarked,
    handleOpenDownloadModal,
    handleOpenRosterModal,
    handleRosterPublishComplete,
    handleConfirmDownload,
    handleCellClick,
    handleCloseModal,
    handleActionComplete,
    handleRangeChange,
    handleApplyDates,
    handleShiftWeek,
    handleApplyPreset,
  };
}
