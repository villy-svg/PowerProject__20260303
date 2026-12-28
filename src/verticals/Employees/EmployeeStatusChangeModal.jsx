// @stable
import React, { useState, useMemo, useEffect } from 'react';
import {
  DEFAULT_EMPLOYEE_STATUS_DEFINITIONS,
  buildStatusMap,
  getStatusBadgeClass,
  getStatusTransitionEffects,
} from '../../services/employees/employeeStatusService';
import { employeeService } from '../../services/employees/employeeService';
import {
  getTodayISTString,
  getEmployeeEffectiveStartDate,
  getEmployeeExitDate,
  formatJoiningDateLabel,
} from './attendance/utils/attendanceDateUtils';
import './EmployeeStatusChangeModal.css';

/**
 * EmployeeStatusChangeModal
 * Modular any-to-any employee status transition modal.
 * - Non-master users strictly submit a Maker-Checker approval request.
 * - Master Admins (Decision 1B) can apply immediately OR submit for approval.
 * - Dynamically lists all statuses from public.employee_status_definitions
 *   and previews the exact destination-state capability rules.
 * - Captures mandatory Date of Exit when moving to Inactive (with backdated
 *   post-exit attendance warning) and mandatory Rejoining Date when moving
 *   out of Inactive.
 */
const EmployeeStatusChangeModal = ({
  isOpen,
  employee,
  statuses = DEFAULT_EMPLOYEE_STATUS_DEFINITIONS,
  statusMap,
  isMasterAdmin = false,
  submitting = false,
  initialTargetStatus = '',
  onClose,
  onConfirm,
}) => {
  const resolvedMap = useMemo(
    () => statusMap || buildStatusMap(statuses),
    [statusMap, statuses]
  );

  const availableTargets = useMemo(() => {
    const list = Array.isArray(statuses) && statuses.length > 0
      ? statuses
      : DEFAULT_EMPLOYEE_STATUS_DEFINITIONS;
    return list.filter((s) => s.code !== employee?.status);
  }, [statuses, employee?.status]);

  const resolveDefaultTarget = () => {
    if (initialTargetStatus && availableTargets.some((s) => s.code === initialTargetStatus)) {
      return initialTargetStatus;
    }
    return availableTargets[0]?.code || '';
  };

  const [targetStatus, setTargetStatus] = useState(resolveDefaultTarget);
  const [reason, setReason] = useState('');
  const [exitDate, setExitDate] = useState(() => getTodayISTString());
  const [rejoinDate, setRejoinDate] = useState(() => getTodayISTString());
  const [postExitCount, setPostExitCount] = useState(0);

  useEffect(() => {
    if (isOpen && employee?.id) {
      setTargetStatus(resolveDefaultTarget());
      setReason('');
      const today = getTodayISTString();
      setExitDate(today);
      setRejoinDate(today);
      setPostExitCount(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, employee?.id, employee?.status, initialTargetStatus]);

  useEffect(() => {
    if (isOpen && targetStatus && !availableTargets.some((s) => s.code === targetStatus)) {
      setTargetStatus(availableTargets[0]?.code || '');
    }
  }, [isOpen, targetStatus, availableTargets]);

  const isDeactivating = targetStatus === 'Inactive';
  const isReactivating = employee?.status === 'Inactive' && targetStatus && targetStatus !== 'Inactive';
  const effectiveStartDate = getEmployeeEffectiveStartDate(employee);
  const previousExitDate = getEmployeeExitDate(employee);

  // Check if a backdated exit date has existing attendance records after it (Decision A4)
  useEffect(() => {
    let cancelled = false;
    if (!isOpen || !isDeactivating || !employee?.id || !exitDate) {
      setPostExitCount(0);
      return;
    }
    employeeService.countPostExitAttendance(employee.id, exitDate).then((cnt) => {
      if (!cancelled) setPostExitCount(cnt);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, isDeactivating, employee?.id, exitDate]);

  if (!isOpen || !employee) return null;

  const currentBadgeClass = getStatusBadgeClass(employee.status, resolvedMap);
  const effects = targetStatus
    ? getStatusTransitionEffects(employee.status, targetStatus, resolvedMap)
    : [];

  let dateValidationError = '';
  if (isDeactivating) {
    if (!exitDate) {
      dateValidationError = 'Date of Exit is required when marking an employee Inactive.';
    } else if (effectiveStartDate && exitDate < effectiveStartDate) {
      dateValidationError = `Date of Exit cannot be earlier than ${formatJoiningDateLabel(effectiveStartDate)}.`;
    }
  } else if (isReactivating) {
    if (!rejoinDate) {
      dateValidationError = 'Rejoining Date is required when reactivating an Inactive employee.';
    } else if (previousExitDate && rejoinDate < previousExitDate) {
      dateValidationError = `Rejoining Date cannot be earlier than previous Date of Exit (${formatJoiningDateLabel(previousExitDate)}).`;
    }
  }

  const canSubmit = Boolean(targetStatus) && !submitting && !dateValidationError;

  const handleSubmit = (directApply) => {
    if (!canSubmit) return;
    onConfirm({
      employee,
      targetStatus,
      reason: reason.trim(),
      directApply,
      exitDate: isDeactivating ? exitDate : null,
      rejoinDate: isReactivating ? rejoinDate : null,
    });
  };

  return (
    <div
      className="sys-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="emp-status-modal-title"
      onClick={onClose}
    >
      <div
        className="sys-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="emp-status-modal-header">
          <div>
            <h3 id="emp-status-modal-title" className="emp-status-modal-title">
              Change Employee Status
            </h3>
            <p className="emp-status-modal-subtitle">
              {employee.full_name}
              {employee.emp_code ? ` (${employee.emp_code})` : ''}
            </p>
          </div>
          <span className={currentBadgeClass}>
            Current: {employee.status}
          </span>
        </div>

        <div className="sys-modal-body emp-status-modal-body">
          <div className="emp-status-section-label">Select Destination Status</div>
          <div className="emp-status-options" role="radiogroup" aria-label="Destination status">
            {availableTargets.map((def) => {
              const isSelected = targetStatus === def.code;
              const badgeClass = getStatusBadgeClass(def.code, resolvedMap);
              return (
                <button
                  key={def.code}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  className={`emp-status-option ${isSelected ? 'is-selected' : ''}`}
                  onClick={() => setTargetStatus(def.code)}
                  disabled={submitting}
                >
                  <div className="emp-status-option-top">
                    <span className={badgeClass}>
                      {def.label || def.code}
                    </span>
                    {isSelected && <span className="emp-status-selected-tag">Selected</span>}
                  </div>
                  {def.description && (
                    <p className="emp-status-option-desc">{def.description}</p>
                  )}
                </button>
              );
            })}
          </div>

          {effects.length > 0 && (
            <div className="emp-status-effects-box">
              <div className="emp-status-effects-title">
                Rules applied when moving to {targetStatus}
              </div>
              <ul className="emp-status-effects-list">
                {effects.map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          {isDeactivating && (
            <div className="emp-status-date-group">
              <label htmlFor="emp-status-exit-date" className="emp-status-section-label">
                Date of Exit (Last Working Day)<span className="emp-status-required-star">*</span>
              </label>
              <input
                id="emp-status-exit-date"
                type="date"
                className="emp-status-date-input"
                value={exitDate}
                min={effectiveStartDate || undefined}
                onChange={(e) => setExitDate(e.target.value)}
                disabled={submitting}
                required
              />
              <p className="emp-status-date-hint">
                Attendance on this date is allowed; new attendance marks after this date will be blocked.
              </p>
              {dateValidationError && (
                <p className="emp-status-date-error" role="alert">{dateValidationError}</p>
              )}
              {postExitCount > 0 && !dateValidationError && (
                <div className="emp-status-governance-note" role="status">
                  Note: <strong>{postExitCount}</strong> attendance record{postExitCount === 1 ? '' : 's'} already exist after{' '}
                  <strong>{formatJoiningDateLabel(exitDate)}</strong>. Existing records will remain untouched for audit, and new marks after this date will be blocked.
                </div>
              )}
            </div>
          )}

          {isReactivating && (
            <div className="emp-status-date-group">
              <label htmlFor="emp-status-rejoin-date" className="emp-status-section-label">
                Rejoining Date<span className="emp-status-required-star">*</span>
              </label>
              <input
                id="emp-status-rejoin-date"
                type="date"
                className="emp-status-date-input"
                value={rejoinDate}
                min={previousExitDate || undefined}
                onChange={(e) => setRejoinDate(e.target.value)}
                disabled={submitting}
                required
              />
              <p className="emp-status-date-hint">
                Reactivating this employee records them as a rejoiner, clears the active exit date, and increments their rehire count.
              </p>
              {dateValidationError && (
                <p className="emp-status-date-error" role="alert">{dateValidationError}</p>
              )}
            </div>
          )}

          <div className="emp-status-reason-group">
            <label htmlFor="emp-status-reason-input" className="emp-status-section-label">
              Reason / Note (Optional)
            </label>
            <textarea
              id="emp-status-reason-input"
              className="emp-status-reason-input"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Add context for approvers or audit log..."
              disabled={submitting}
            />
          </div>

          {!isMasterAdmin && (
            <div className="emp-status-governance-note">
              Requires Maker-Checker approval — {employee.full_name} remains{' '}
              <strong>{employee.status}</strong> until approved by another Employees Editor/Admin or Master Admin.
            </div>
          )}
        </div>

        {/* @stable — Locked 3-equal / 2-equal borderless compact ALL CAPS footer (.sys-action-bar in systemButtons.css); max 1 .halo-button primary CTA */}
        <div
          className={`emp-status-modal-footer sys-action-bar${
            isMasterAdmin ? ' emp-status-modal-footer--triple' : ''
          }`}
        >
          <button
            type="button"
            className="sys-btn-ghost"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </button>

          {isMasterAdmin ? (
            <>
              <button
                type="button"
                className="sys-btn-ghost"
                onClick={() => handleSubmit(false)}
                disabled={!canSubmit}
              >
                {submitting ? 'Submitting...' : 'Request Approval'}
              </button>
              <button
                type="button"
                className="halo-button"
                onClick={() => handleSubmit(true)}
                disabled={!canSubmit}
              >
                {submitting ? 'Applying...' : `Apply ${targetStatus || 'Status'}`}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="halo-button"
              onClick={() => handleSubmit(false)}
              disabled={!canSubmit}
            >
              {submitting ? 'Submitting...' : 'Submit for Approval'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default EmployeeStatusChangeModal;
