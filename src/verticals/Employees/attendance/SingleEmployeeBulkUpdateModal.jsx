/**
 * SingleEmployeeBulkUpdateModal.jsx
 *
 * Dual-mode single-employee multi-day request modal:
 *   1. Contributor+ mode: pick ONE employee and MULTIPLE dates from board `dateRange`,
 *      choose any status, and submit in a single atomic batch RPC call.
 *   2. Viewer self-service mode (`selfLeaveOnly`): locked to self + 'leave' status,
 *      ignores the board's date filter, starts automatically at `today + 7 days` (IST)
 *      with a 14-day grid and week-navigation bar capped at `today + 60 days` (IST).
 *
 * Duplicate pending handling: if any selected date already has a pending request,
 * prompts the user to confirm re-submission (marking the old pending request unusable).
 */

import React, { useState, useMemo } from 'react';
import { submitEditRequestsBatch } from '../../../services/employees/editRequestService';
import BaseDropdown from '../../../components/ui/BaseDropdown';
import CustomSelect from '../../../components/ui/CustomSelect';
import { IconArrowLeft, IconArrowRight } from '../../../components/ui/Icons';
import {
  ATTENDANCE_STATUS_OPTIONS,
  SHIFT_TYPE_OPTIONS,
} from './utils/attendanceStatusMeta';
import {
  buildDateRange,
  shiftDateString,
  toISTDateString,
  getViewerLeaveWindow,
  getEmployeeJoiningDate,
  getEmployeeExitDate,
  isBeforeJoiningDate,
  isAfterExitDate,
  formatJoiningDateLabel,
  formatReadableDate,
} from './utils/attendanceDateUtils';
import './SingleEmployeeBulkUpdateModal.css';

const LEAVE_GRID_PAGE_DAYS = 14;

function formatShortDay(dateStr) {
  const date = new Date(`${dateStr}T00:00:00`);
  return {
    weekday: date.toLocaleDateString('en-IN', { weekday: 'short' }),
    dayMonth: date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
  };
}

function formatWindowRangeLabel(startStr, endStr) {
  if (!startStr || !endStr) return '';
  const fmt = (s) =>
    new Date(`${s}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  return `${fmt(startStr)} – ${fmt(endStr)}`;
}

const SingleEmployeeBulkUpdateModal = ({
  employees,
  dateRange,
  getCellData,
  pendingMap = {},
  initialEmployeeId = '',
  selfLeaveOnly = false,
  onClose,
  onSubmitComplete,
}) => {
  const todayStr = useMemo(() => toISTDateString(new Date()), []);
  const { minDate: minLeaveDate, maxDate: maxLeaveDate } = useMemo(
    () => getViewerLeaveWindow(todayStr),
    [todayStr]
  );

  // Viewer leave window pagination (starts at today+7, scrolls in 14-day pages up to today+60)
  const [windowStart, setWindowStart] = useState(minLeaveDate);

  const [selectedEmployeeId, setSelectedEmployeeId] = useState(
    initialEmployeeId || employees?.[0]?.id || ''
  );
  const [selectedDates, setSelectedDates] = useState([]);
  const [status, setStatus] = useState(selfLeaveOnly ? 'leave' : 'week-off');
  const [shiftType, setShiftType] = useState('day');
  const [leaveReason, setLeaveReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [duplicateDatesConfirm, setDuplicateDatesConfirm] = useState([]);

  const visibleDates = useMemo(() => {
    if (!selfLeaveOnly) return dateRange || [];
    const candidateEnd = shiftDateString(windowStart, LEAVE_GRID_PAGE_DAYS - 1);
    const clampedEnd = candidateEnd > maxLeaveDate ? maxLeaveDate : candidateEnd;
    return buildDateRange(windowStart, clampedEnd);
  }, [selfLeaveOnly, dateRange, windowStart, maxLeaveDate]);

  const canShiftPrevWindow = selfLeaveOnly && windowStart > minLeaveDate;
  const canShiftNextWindow = selfLeaveOnly && shiftDateString(windowStart, LEAVE_GRID_PAGE_DAYS) <= maxLeaveDate;

  const handleShiftLeaveWindow = (deltaDays) => {
    const nextStart = shiftDateString(windowStart, deltaDays);
    if (nextStart < minLeaveDate) {
      setWindowStart(minLeaveDate);
    } else if (nextStart <= maxLeaveDate) {
      setWindowStart(nextStart);
    }
  };

  const employeeOptions = useMemo(
    () =>
      (employees || []).map((emp) => ({
        value: emp.id,
        label: `${emp.full_name}${emp.emp_code ? ` (${emp.emp_code})` : ''}`,
      })),
    [employees]
  );

  const selectedEmployee = useMemo(
    () => (employees || []).find((emp) => emp.id === selectedEmployeeId) || null,
    [employees, selectedEmployeeId]
  );
  const selectedJoiningDate = useMemo(
    () => getEmployeeJoiningDate(selectedEmployee),
    [selectedEmployee]
  );
  const selectedExitDate = useMemo(
    () => getEmployeeExitDate(selectedEmployee),
    [selectedEmployee]
  );

  const isDatePending = (empId, date) => {
    if (!empId || !date) return false;
    if (pendingMap?.[`${empId}_${date}`]) return true;
    return Boolean(getCellData?.(empId, date)?.has_pending_edit);
  };

  // Prune any out-of-window selected dates when switching employees
  const handleEmployeeChange = (nextEmployeeId) => {
    setSelectedEmployeeId(nextEmployeeId);
    const nextEmp = (employees || []).find((emp) => emp.id === nextEmployeeId) || null;
    const nextJoiningDate = getEmployeeJoiningDate(nextEmp);
    const nextExitDate = getEmployeeExitDate(nextEmp);
    if (nextJoiningDate || nextExitDate) {
      setSelectedDates((prev) =>
        prev.filter((d) => !isBeforeJoiningDate(d, nextJoiningDate) && !isAfterExitDate(d, nextExitDate))
      );
    }
  };

  const toggleDate = (date) => {
    if (isBeforeJoiningDate(date, selectedJoiningDate) || isAfterExitDate(date, selectedExitDate)) return;
    setSelectedDates((prev) =>
      prev.includes(date) ? prev.filter((d) => d !== date) : [...prev, date]
    );
  };

  const handleSelectAllVisible = () => {
    const eligible = visibleDates.filter(
      (date) => !isBeforeJoiningDate(date, selectedJoiningDate) && !isAfterExitDate(date, selectedExitDate)
    );
    setSelectedDates((prev) => Array.from(new Set([...prev, ...eligible])).sort());
  };

  const handleClearDates = () => {
    setSelectedDates([]);
  };

  const executeBatchSubmit = async (supersedeExisting) => {
    const effectiveStatus = selfLeaveOnly ? 'leave' : status;
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const { error } = await submitEditRequestsBatch({
        employeeId: selectedEmployeeId,
        dates: selectedDates,
        suggestedStatus: effectiveStatus,
        suggestedShiftType: effectiveStatus === 'present' ? shiftType : null,
        makerNote: effectiveStatus === 'leave' ? leaveReason.trim() : null,
        supersedeExisting,
      });

      if (error) throw error;
      if (onSubmitComplete) onSubmitComplete();
    } catch (err) {
      console.error('[SingleEmployeeBulkUpdateModal] handleSubmit error:', err);
      setSubmitError(err?.message || 'Failed to submit updates. Please try again.');
      setDuplicateDatesConfirm([]);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitError(null);

    const effectiveStatus = selfLeaveOnly ? 'leave' : status;

    if (!selectedEmployeeId) {
      setSubmitError('Please select an employee.');
      return;
    }
    if (selectedDates.length === 0) {
      setSubmitError('Please select at least one date.');
      return;
    }
    if (selectedDates.some((d) => isBeforeJoiningDate(d, selectedJoiningDate))) {
      setSubmitError(
        `Cannot mark attendance before joining date (${formatJoiningDateLabel(selectedJoiningDate)}).`
      );
      return;
    }
    if (selectedDates.some((d) => isAfterExitDate(d, selectedExitDate))) {
      setSubmitError(
        `Cannot mark attendance after exit date (${formatJoiningDateLabel(selectedExitDate)}).`
      );
      return;
    }
    if (selfLeaveOnly && selectedDates.some((d) => d < minLeaveDate || d > maxLeaveDate)) {
      setSubmitError('Leave can only be applied between 7 and 60 days in advance.');
      return;
    }
    if (effectiveStatus === 'present' && !shiftType) {
      setSubmitError('Please select a shift type (Day or Night) for Present.');
      return;
    }
    if (effectiveStatus === 'leave' && !leaveReason.trim()) {
      setSubmitError('Please enter a reason for leave.');
      return;
    }

    const existingDupes = selectedDates.filter((d) => isDatePending(selectedEmployeeId, d));
    if (existingDupes.length > 0 && duplicateDatesConfirm.length === 0) {
      setDuplicateDatesConfirm(existingDupes);
      return;
    }

    await executeBatchSubmit(existingDupes.length > 0);
  };

  const formattedDupeDates = duplicateDatesConfirm
    .map((d) => formatReadableDate(d, { day: 'numeric' }))
    .join(', ');

  return (
    <div className="modal-overlay modal-overlay--bottom-sheet" onClick={onClose} role="dialog" aria-modal="true">
      <div
        className="modal-content modal-body bulk-update-modal"
        onClick={(e) => e.stopPropagation()}
        aria-label={selfLeaveOnly ? 'Apply for leave' : 'Multi-day attendance update'}
      >
        <div className="modal-header">
          <div>
            <h2 className="modal-title">{selfLeaveOnly ? 'Apply for Leave' : 'Multi-Day Update'}</h2>
            <p className="modal-subtitle">
              {selfLeaveOnly
                ? 'Select upcoming dates (7–60 days ahead) — sent for manager approval'
                : 'Update multiple dates for one employee (sent for approval)'}
            </p>
          </div>
          <button
            type="button"
            className="halo-button modal-close-btn"
            onClick={onClose}
            aria-label="Close modal"
          >
            ✕
          </button>
        </div>

        {duplicateDatesConfirm.length > 0 ? (
          <div className="vertical-task-form bulk-update-modal__form">
            <div className="modal-content-area">
              <div className="bulk-update-modal__confirm-box" role="alertdialog" aria-label="Confirm resubmission">
                <p className="bulk-update-modal__confirm-title">Already Submitted</p>
                <p className="bulk-update-modal__confirm-text">
                  You already have a pending request for <strong>{formattedDupeDates}</strong>. Do you want to re-submit? Your old request will become unusable.
                </p>
              </div>
              {submitError && (
                <div className="attendance-board__error bulk-update-modal__error">
                  <p>⚠ {submitError}</p>
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="halo-button suggest-edit-modal__cancel-btn"
                onClick={() => setDuplicateDatesConfirm([])}
                disabled={isSubmitting}
              >
                Back
              </button>
              <button
                type="button"
                className="halo-button suggest-edit-modal__submit-btn"
                onClick={() => executeBatchSubmit(true)}
                disabled={isSubmitting}
              >
                {isSubmitting ? 'Re-submitting…' : 'Yes, Re-submit'}
              </button>
            </div>
          </div>
        ) : (
        <form onSubmit={handleSubmit} className="vertical-task-form bulk-update-modal__form">
          <div className="modal-content-area">
            {/* Employee Selector — hidden when selfLeaveOnly */}
            {!selfLeaveOnly && (
              <div className="form-group">
                <label className="form-label" htmlFor="bulk-update-employee">
                  EMPLOYEE
                </label>
                <div className="form-input-container">
                  <BaseDropdown
                    id="bulk-update-employee"
                    options={employeeOptions}
                    value={selectedEmployeeId}
                    onChange={handleEmployeeChange}
                    mode="single"
                    searchable={true}
                    searchPlaceholder="Search employee..."
                    placeholder="Select Employee"
                  />
                </div>
              </div>
            )}

            {/* Self-Leave Independent Date Window Stepper (7–60 days ahead) */}
            {selfLeaveOnly && visibleDates.length > 0 && (
              <div className="bulk-update-modal__window-bar" role="group" aria-label="Scroll upcoming weeks">
                <button
                  type="button"
                  className="bulk-update-modal__window-btn"
                  onClick={() => handleShiftLeaveWindow(-LEAVE_GRID_PAGE_DAYS)}
                  disabled={!canShiftPrevWindow}
                  aria-label="Previous 2 weeks"
                >
                  <IconArrowLeft size={16} strokeWidth={2} />
                </button>
                <span className="bulk-update-modal__window-label">
                  {formatWindowRangeLabel(visibleDates[0], visibleDates[visibleDates.length - 1])}
                </span>
                <button
                  type="button"
                  className="bulk-update-modal__window-btn"
                  onClick={() => handleShiftLeaveWindow(LEAVE_GRID_PAGE_DAYS)}
                  disabled={!canShiftNextWindow}
                  aria-label="Next 2 weeks"
                >
                  <IconArrowRight size={16} strokeWidth={2} />
                </button>
              </div>
            )}

            {/* Multi-Date Selector */}
            <div className="form-group">
              <div className="bulk-update-modal__dates-header">
                <label className="form-label">
                  DATES ({selectedDates.length} SELECTED)
                </label>
                <div className="bulk-update-modal__date-actions">
                  <button
                    type="button"
                    className="bulk-update-modal__link-btn"
                    onClick={handleSelectAllVisible}
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    className="bulk-update-modal__link-btn"
                    onClick={handleClearDates}
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="bulk-update-modal__date-grid">
                {visibleDates.map((date) => {
                  const isPreJoin = isBeforeJoiningDate(date, selectedJoiningDate);
                  const isPostExit = isAfterExitDate(date, selectedExitDate);
                  const isLockedDate = isPreJoin || isPostExit;
                  const isSelected = !isLockedDate && selectedDates.includes(date);
                  const hasPending = isDatePending(selectedEmployeeId, date);
                  const { weekday, dayMonth } = formatShortDay(date);
                  const lockTooltip = isPreJoin
                    ? `Joined on ${formatJoiningDateLabel(selectedJoiningDate)} — cannot mark before joining date`
                    : isPostExit
                      ? `Exited on ${formatJoiningDateLabel(selectedExitDate)} — cannot mark after exit date`
                      : hasPending
                        ? 'Pending request exists — selecting will prompt to re-submit'
                        : undefined;
                  return (
                    <button
                      key={date}
                      type="button"
                      className={`bulk-update-modal__date-chip ${
                        isSelected ? 'bulk-update-modal__date-chip--selected' : ''
                      } ${isLockedDate ? 'bulk-update-modal__date-chip--disabled' : ''} ${
                        hasPending ? 'bulk-update-modal__date-chip--pending' : ''
                      }`}
                      onClick={() => toggleDate(date)}
                      disabled={isLockedDate}
                      aria-pressed={isSelected}
                      title={lockTooltip}
                    >
                      <span className="bulk-update-modal__date-weekday">{weekday}</span>
                      <span className="bulk-update-modal__date-day">{dayMonth}</span>
                      {hasPending && <span className="bulk-update-modal__pending-dot" aria-label="Pending request" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Status & Shift Selectors — hidden when selfLeaveOnly (locked to Leave) */}
            {!selfLeaveOnly && (
              <>
                <div className="form-group">
                  <label className="form-label" htmlFor="bulk-update-status">
                    STATUS
                  </label>
                  <div className="form-input-container">
                    <CustomSelect
                      id="bulk-update-status"
                      className="master-dropdown"
                      value={status}
                      onChange={setStatus}
                      options={ATTENDANCE_STATUS_OPTIONS}
                      required
                    />
                  </div>
                </div>

                {status === 'present' && (
                  <div className="form-group">
                    <label className="form-label" htmlFor="bulk-update-shift">
                      SHIFT TYPE
                    </label>
                    <div className="form-input-container">
                      <CustomSelect
                        id="bulk-update-shift"
                        className="master-dropdown"
                        value={shiftType}
                        onChange={setShiftType}
                        options={SHIFT_TYPE_OPTIONS.filter((o) => o.value !== '')}
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Leave Reason (always shown in selfLeaveOnly or when status === 'leave') */}
            {(selfLeaveOnly || status === 'leave') && (
              <div className="form-group">
                <label className="form-label" htmlFor="bulk-update-leave-reason">
                  REASON FOR LEAVE
                </label>
                <div className="form-input-container">
                  <textarea
                    id="bulk-update-leave-reason"
                    className="u-w-full u-min-h-80 u-p-12 u-rounded-12 u-border-light u-outline-none"
                    placeholder={selfLeaveOnly ? 'Enter reason for your leave request...' : 'Enter reason for leave...'}
                    value={leaveReason}
                    onChange={(e) => setLeaveReason(e.target.value)}
                    required
                  />
                </div>
              </div>
            )}

            {submitError && (
              <div className="attendance-board__error bulk-update-modal__error">
                <p>⚠ {submitError}</p>
              </div>
            )}
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="halo-button suggest-edit-modal__cancel-btn"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="halo-button suggest-edit-modal__submit-btn"
              disabled={isSubmitting || selectedDates.length === 0}
            >
              {isSubmitting
                ? 'Submitting…'
                : selfLeaveOnly
                  ? `Apply ${selectedDates.length || ''} ${selectedDates.length === 1 ? 'Day' : 'Days'}`
                  : `Submit ${selectedDates.length || ''} ${selectedDates.length === 1 ? 'Day' : 'Days'}`}
            </button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
};

export default SingleEmployeeBulkUpdateModal;
