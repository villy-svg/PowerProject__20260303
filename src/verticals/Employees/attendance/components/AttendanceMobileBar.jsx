/**
 * AttendanceMobileBar.jsx
 *
 * Mobile-only control header rendered below MobileHeader's title.
 * Order adapts cleanly to the active view mode:
 *   - By Day mode:      Date-range & actions bar on TOP, then mode switcher.
 *   - By Employee mode: Employee selector on TOP (multi-employee), then Date-range & actions bar.
 *   - Single-employee Viewer: Date-range & '+' (with "Apply leave here" popup) + Refresh.
 *
 * Search bar is hidden by default on mobile and toggled via the Filter/Search icon button.
 */

import React, { useCallback, useMemo } from 'react';
import ReactDOM from 'react-dom';
import { useBackButtonClose } from '../../../../app/contexts/AppNavigationContext';
import BaseDropdown from '../../../../components/ui/BaseDropdown';
import ActionHintPopup from '../../../../components/ui/ActionHintPopup';
import { ATTENDANCE_DATE_PRESETS, getPresetDateRange, buildDateRange } from '../utils/attendanceDateUtils';
import {
  IconArrowLeft,
  IconArrowRight,
  IconCalendar,
  IconFileDownload,
  IconPlus,
  IconBell,
  IconRefresh,
  IconX,
} from '../../../../components/ui/Icons';

/** Concise range string that never truncates on 360px phones (e.g. "21–27 Dec" or "28 Dec–3 Jan"). */
function formatCompactRange(startStr, endStr) {
  if (!startStr || !endStr) return 'Select Range';
  const s = new Date(`${startStr}T00:00:00`);
  const e = new Date(`${endStr}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 'Select Range';
  const sameMonth = s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear();
  if (sameMonth) {
    const mon = e.toLocaleDateString('en-IN', { month: 'short' });
    return `${s.getDate()}–${e.getDate()} ${mon}`;
  }
  const fmt = (d) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  return `${fmt(s)}–${fmt(e)}`;
}

const AttendanceMobileBar = ({
  startDate,
  endDate,
  inputStart,
  inputEnd,
  setInputStart,
  setInputEnd,
  showDatePicker,
  setShowDatePicker,
  onShiftWeek,
  onApplyPreset,
  onApplyDates,
  canSuggestEdit,
  canRequestSelfLeave = false,
  showLeaveHint = false,
  onDismissLeaveHint,
  canApprove,
  pendingRequestsCount,
  canManageRoster = false,
  onOpenRosterModal,
  isBoardLoading,
  onOpenBulkUpdate,
  onOpenApprovals,
  onRefresh,
  mobileMode = 'by-day',
  onMobileModeChange,
  employees = [],
  selectedEmployeeId = '',
  onSelectEmployee,
}) => {
  const handleCloseSheet = useCallback(() => {
    setShowDatePicker(false);
  }, [setShowDatePicker]);

  // Register open date sheet with Android hardware Back button stack (adaptive-ui-strategy §9B)
  useBackButtonClose(showDatePicker, handleCloseSheet);

  const handleToggleDateSheet = () => {
    if (!showDatePicker && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setShowDatePicker((prev) => !prev);
  };

  const activePresetId = useMemo(() => {
    if (!showDatePicker || !inputStart || !inputEnd) return null;
    for (const preset of ATTENDANCE_DATE_PRESETS) {
      const range = getPresetDateRange(preset.id);
      if (range?.startDate === inputStart && range?.endDate === inputEnd) {
        return preset.id;
      }
    }
    return null;
  }, [showDatePicker, inputStart, inputEnd]);

  const daySpanCount = useMemo(() => {
    if (!inputStart || !inputEnd || inputEnd < inputStart) return 0;
    return buildDateRange(inputStart, inputEnd).length;
  }, [inputStart, inputEnd]);

  const isRangeDirty = inputStart !== startDate || inputEnd !== endDate;
  const isRangeValid = Boolean(inputStart && inputEnd && inputEnd >= inputStart);
  const isMultiEmployee = (employees?.length || 0) > 1;
  const showPlusAction = canSuggestEdit || canRequestSelfLeave;

  const employeeOptions = useMemo(
    () =>
      (employees || []).map((emp) => ({
        value: emp.id,
        label: `${emp.full_name}${emp.emp_code ? ` · ${emp.emp_code}` : ''}`,
      })),
    [employees]
  );

  const dateAndActionsRow = (
    <div className="attendance-mobile-bar__row">
      <div className={`attendance-mobile-bar__range${showDatePicker ? ' attendance-mobile-bar__range--open' : ''}`}>
        <button
          type="button"
          className="attendance-mobile-bar__nav-btn"
          onClick={() => onShiftWeek(-7)}
          aria-label="Previous week"
        >
          <IconArrowLeft size={16} strokeWidth={1.9} />
        </button>
        <button
          type="button"
          className="attendance-mobile-bar__range-trigger"
          onClick={handleToggleDateSheet}
          aria-expanded={showDatePicker}
          aria-label="Select date range"
          title={formatCompactRange(startDate, endDate)}
        >
          <IconCalendar size={17} strokeWidth={1.9} />
        </button>
        <button
          type="button"
          className="attendance-mobile-bar__nav-btn"
          onClick={() => onShiftWeek(7)}
          aria-label="Next week"
        >
          <IconArrowRight size={16} strokeWidth={1.9} />
        </button>
      </div>

      <div className="attendance-mobile-bar__actions">
        {canApprove && (
          <button
            type="button"
            className={`attendance-mobile-bar__icon-btn${pendingRequestsCount > 0 ? ' attendance-mobile-bar__icon-btn--approval' : ''}`}
            onClick={onOpenApprovals}
            aria-label={pendingRequestsCount > 0 ? `Approvals (${pendingRequestsCount} pending)` : 'Approvals'}
            title="Approvals"
          >
            <IconBell size={18} strokeWidth={1.9} />
            {pendingRequestsCount > 0 && (
              <span className="attendance-mobile-bar__badge" aria-hidden="true">
                {pendingRequestsCount > 99 ? '99+' : pendingRequestsCount}
              </span>
            )}
          </button>
        )}
        {/* Roster Manager trigger (Contributors+ Download; Master Admin Download + Upload) */}
        {canManageRoster && onOpenRosterModal && (
          <button
            type="button"
            className="attendance-mobile-bar__icon-btn"
            onClick={onOpenRosterModal}
            aria-label="Open Roster Manager"
            title="Roster Manager"
          >
            <IconFileDownload size={17} strokeWidth={1.9} />
          </button>
        )}
        {showPlusAction && (
          <div className="action-hint-anchor">
            <button
              type="button"
              className={`attendance-mobile-bar__icon-btn attendance-mobile-bar__icon-btn--primary${canRequestSelfLeave && !canSuggestEdit && showLeaveHint ? ' action-hint-glow' : ''}`}
              onClick={onOpenBulkUpdate}
              aria-label={canSuggestEdit ? 'Multi-day update' : 'Apply for leave'}
              title={canSuggestEdit ? 'Multi-Day Update' : 'Apply for leave'}
            >
              <IconPlus size={19} strokeWidth={2.2} />
            </button>
            {canRequestSelfLeave && !canSuggestEdit && (
              <ActionHintPopup
                text="Apply leave here"
                isOpen={showLeaveHint}
                onDismiss={onDismissLeaveHint}
                align="right"
              />
            )}
          </div>
        )}
        <button
          type="button"
          className={`attendance-mobile-bar__icon-btn${isBoardLoading ? ' attendance-mobile-bar__icon-btn--loading' : ''}`}
          onClick={onRefresh}
          disabled={isBoardLoading}
          aria-label="Refresh attendance"
          title="Refresh attendance"
        >
          <IconRefresh size={17} strokeWidth={1.9} />
        </button>
      </div>
    </div>
  );

  const employeeSelectorRow = isMultiEmployee && mobileMode === 'by-employee' ? (
    <div className="attendance-mobile-list__selector">
      <BaseDropdown
        id="mobile-employee-select"
        sheetTitle="Select Employee"
        options={employeeOptions}
        value={selectedEmployeeId}
        onChange={onSelectEmployee}
        mode="single"
        searchable={true}
        searchPlaceholder="Search employee..."
        placeholder="Select Employee"
      />
    </div>
  ) : null;

  const modeToggleRow = isMultiEmployee && onMobileModeChange ? (
    <div className="attendance-mobile-mode-toggle" role="tablist" aria-label="Attendance mobile view">
      <button
        type="button"
        role="tab"
        aria-selected={mobileMode === 'by-day'}
        className={`attendance-mobile-mode-toggle__btn ${
          mobileMode === 'by-day' ? 'attendance-mobile-mode-toggle__btn--active' : ''
        }`}
        onClick={() => onMobileModeChange('by-day')}
      >
        By Day ({employees.length})
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mobileMode === 'by-employee'}
        className={`attendance-mobile-mode-toggle__btn ${
          mobileMode === 'by-employee' ? 'attendance-mobile-mode-toggle__btn--active' : ''
        }`}
        onClick={() => onMobileModeChange('by-employee')}
      >
        By Employee
      </button>
    </div>
  ) : null;

  return (
    <div className="attendance-mobile-bar">
      {/* Mode switcher sits on top (mirrors Meter Readings tab bar), followed by contextual controls */}
      {modeToggleRow}
      {mobileMode === 'by-employee' && employeeSelectorRow}
      {dateAndActionsRow}

      {/* Portaled Bottom Sheet for Date Range (adaptive-ui-strategy §9B + ui-design-system §9/§15.D) */}
      {showDatePicker && ReactDOM.createPortal(
        <div
          className="attendance-date-sheet__backdrop"
          onClick={handleCloseSheet}
          role="presentation"
        >
          <div
            className="attendance-date-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Select date range"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="attendance-date-sheet__handle" aria-hidden="true" />
            <div className="attendance-date-sheet__header">
              <div className="attendance-date-sheet__heading">
                <h3 className="attendance-date-sheet__title">Date Range</h3>
                {daySpanCount > 0 && (
                  <span className="attendance-date-sheet__subtitle">
                    {formatCompactRange(inputStart, inputEnd)} · {daySpanCount} {daySpanCount === 1 ? 'day' : 'days'}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="attendance-date-sheet__close"
                onClick={handleCloseSheet}
                aria-label="Close date range"
              >
                <IconX size={18} strokeWidth={1.8} />
              </button>
            </div>

            <div className="attendance-date-sheet__section">
              <span className="attendance-date-sheet__section-label">Quick Select</span>
              <div className="attendance-date-sheet__presets">
                {ATTENDANCE_DATE_PRESETS.map((preset) => {
                  const isActive = activePresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={isActive}
                      className={`attendance-date-sheet__preset-chip${isActive ? ' attendance-date-sheet__preset-chip--active' : ''}`}
                      onClick={() => onApplyPreset(preset.id)}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="attendance-date-sheet__divider" aria-hidden="true">
              <span>Custom Range</span>
            </div>

            <div className="attendance-date-sheet__inputs">
              <label className="attendance-date-sheet__field">
                <span>From</span>
                <input
                  type="date"
                  className="attendance-date-sheet__date-input"
                  value={inputStart}
                  onChange={(e) => setInputStart(e.target.value)}
                />
              </label>
              <span className="attendance-date-sheet__arrow" aria-hidden="true">
                <IconArrowRight size={14} strokeWidth={1.8} />
              </span>
              <label className="attendance-date-sheet__field">
                <span>To</span>
                <input
                  type="date"
                  className="attendance-date-sheet__date-input"
                  value={inputEnd}
                  min={inputStart || undefined}
                  onChange={(e) => setInputEnd(e.target.value)}
                />
              </label>
            </div>

            <div className="attendance-date-sheet__footer">
              <button
                type="button"
                className={`halo-button attendance-date-sheet__apply${!isRangeDirty ? ' attendance-date-sheet__apply--idle' : ''}`}
                onClick={onApplyDates}
                disabled={!isRangeValid}
              >
                Apply Range
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default AttendanceMobileBar;
