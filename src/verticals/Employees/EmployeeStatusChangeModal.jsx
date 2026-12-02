import React, { useState, useMemo, useEffect } from 'react';
import {
  DEFAULT_EMPLOYEE_STATUS_DEFINITIONS,
  buildStatusMap,
  getStatusBadgeClass,
  getStatusTransitionEffects,
} from '../../services/employees/employeeStatusService';
import './EmployeeStatusChangeModal.css';

/**
 * EmployeeStatusChangeModal
 * Modular any-to-any employee status transition modal.
 * - Non-master users strictly submit a Maker-Checker approval request.
 * - Master Admins (Decision 1B) can apply immediately OR submit for approval.
 * - Dynamically lists all statuses from public.employee_status_definitions
 *   and previews the exact destination-state capability rules.
 */
const EmployeeStatusChangeModal = ({
  isOpen,
  employee,
  statuses = DEFAULT_EMPLOYEE_STATUS_DEFINITIONS,
  statusMap,
  isMasterAdmin = false,
  submitting = false,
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

  const [targetStatus, setTargetStatus] = useState(() => availableTargets[0]?.code || '');
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (isOpen && employee?.id) {
      setTargetStatus(availableTargets[0]?.code || '');
      setReason('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, employee?.id, employee?.status]);

  useEffect(() => {
    if (isOpen && targetStatus && !availableTargets.some((s) => s.code === targetStatus)) {
      setTargetStatus(availableTargets[0]?.code || '');
    }
  }, [isOpen, targetStatus, availableTargets]);

  if (!isOpen || !employee) return null;

  const currentBadgeClass = getStatusBadgeClass(employee.status, resolvedMap);
  const effects = targetStatus
    ? getStatusTransitionEffects(employee.status, targetStatus, resolvedMap)
    : [];

  const handleSubmit = (directApply) => {
    if (!targetStatus || submitting) return;
    onConfirm({
      employee,
      targetStatus,
      reason: reason.trim(),
      directApply,
    });
  };

  return (
    <div
      className="emp-status-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="emp-status-modal-title"
      onClick={onClose}
    >
      <div
        className="emp-status-modal-card"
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

        <div className="emp-status-modal-body">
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

        <div className="emp-status-modal-footer">
          <button
            type="button"
            className="halo-button secondary"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </button>

          {isMasterAdmin ? (
            <div className="emp-status-master-actions">
              <button
                type="button"
                className="halo-button secondary"
                onClick={() => handleSubmit(false)}
                disabled={!targetStatus || submitting}
              >
                {submitting ? 'Submitting...' : 'Request Approval'}
              </button>
              <button
                type="button"
                className="halo-button"
                onClick={() => handleSubmit(true)}
                disabled={!targetStatus || submitting}
              >
                {submitting ? 'Applying...' : `Apply ${targetStatus || 'Status'}`}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="halo-button"
              onClick={() => handleSubmit(false)}
              disabled={!targetStatus || submitting}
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
