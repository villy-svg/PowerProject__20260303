/**
 * AttendanceMobileBar.jsx
 *
 * Mobile-only single-strip control bar rendered below MobileHeader's title
 * (since MobileHeader intentionally omits desktop leftActions/rightActions).
 * Consolidates week navigation, compact date-range sheet trigger, and
 * borderless icon actions (Approvals, Multi-Day Update, Refresh) into one
 * lightweight row following ui-design-system §9/§15 & adaptive-ui-strategy §9B.
 */

import React, { useCallback, useMemo } from 'react';
import ReactDOM from 'react-dom';
import { useBackButtonClose } from '../../../../app/contexts/AppNavigationContext';
import { ATTENDANCE_DATE_PRESETS, getPresetDateRange, buildDateRange } from '../utils/attendanceDateUtils';
import {
  IconArrowLeft,
  IconArrowRight,
  IconChevronDown,
  IconPlus,
  IconBell,
  IconRefresh,
  IconX,
} from '../../../../components/ui/Icons';

function formatCompactRange(startStr, endStr) {
  if (!startStr || !endStr) return 'Select Range';
  const fmt = (s) =>
    new Date(`${s}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  return `${fmt(startStr)} – ${fmt(endStr)}`;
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
  canApprove,
  pendingRequestsCount,
  isBoardLoading,
  onOpenBulkUpdate,
  onOpenApprovals,
  onRefresh,
}) => {
  const handleCloseSheet = useCallback(() => {
    setShowDatePicker(false);
  }, [setShowDatePicker]);

  // Register open date sheet with Android hardware Back button stack (adaptive-ui-strategy §9B)
  useBackButtonClose(showDatePicker, handleCloseSheet);

  const handleToggleDateSheet = () => {
    // Aggressively dismiss any open soft keyboard before opening mobile sheet (§9B)
    if (!showDatePicker && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setShowDatePicker((prev) => !prev);
  };

  // Detect which preset matches the currently active range so the user sees where they are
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

  return (
    <div className="attendance-mobile-bar">
      {/* Single consolidated top row: tonal date-range stepper + lightweight icon actions */}
      <div className="attendance-mobile-bar__row">
        <div className={`attendance-mobile-bar__range${showDatePicker ? ' attendance-mobile-bar__range--open' : ''}`}>
          <button
            type="button"
            className="attendance-mobile-bar__nav-btn"
            onClick={() => onShiftWeek(-7)}
            aria-label="Previous week"
          >
            <IconArrowLeft size={15} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            className="attendance-mobile-bar__range-trigger"
            onClick={handleToggleDateSheet}
            aria-expanded={showDatePicker}
            aria-label="Select custom date range"
          >
            <span className="attendance-mobile-bar__range-text">
              {formatCompactRange(startDate, endDate)}
            </span>
            <IconChevronDown
              size={13}
              strokeWidth={1.8}
              className={`attendance-mobile-bar__range-caret${showDatePicker ? ' attendance-mobile-bar__range-caret--open' : ''}`}
            />
          </button>
          <button
            type="button"
            className="attendance-mobile-bar__nav-btn"
            onClick={() => onShiftWeek(7)}
            aria-label="Next week"
          >
            <IconArrowRight size={15} strokeWidth={1.8} />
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
              <IconBell size={17} strokeWidth={1.8} />
              {pendingRequestsCount > 0 && (
                <span className="attendance-mobile-bar__badge" aria-hidden="true">
                  {pendingRequestsCount > 99 ? '99+' : pendingRequestsCount}
                </span>
              )}
            </button>
          )}
          {canSuggestEdit && (
            <button
              type="button"
              className="attendance-mobile-bar__icon-btn attendance-mobile-bar__icon-btn--primary"
              onClick={onOpenBulkUpdate}
              aria-label="Multi-day update"
              title="Multi-Day Update"
            >
              <IconPlus size={18} strokeWidth={2} />
            </button>
          )}
          <button
            type="button"
            className={`attendance-mobile-bar__icon-btn${isBoardLoading ? ' attendance-mobile-bar__icon-btn--loading' : ''}`}
            onClick={onRefresh}
            disabled={isBoardLoading}
            aria-label="Refresh attendance"
            title="Refresh attendance"
          >
            <IconRefresh size={16} strokeWidth={1.8} />
          </button>
        </div>
      </div>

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

            {/* Section 1: Instant 1-tap presets */}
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

            {/* Clear directional divider separating presets from custom range */}
            <div className="attendance-date-sheet__divider" aria-hidden="true">
              <span>Custom Range</span>
            </div>

            {/* Section 2: Directional From → To custom date inputs */}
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

            {/* Single primary CTA — no redundant Cancel since header × & backdrop dismiss (§15.D) */}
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
