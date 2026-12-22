/**
 * AttendanceApprovalDrawer.jsx
 *
 * Approval queue for Editors (Checkers) to review, approve, or reject
 * pending attendance edit requests from Contributors (Makers).
 *
 * Props:
 *   isOpen          - Boolean (controls visibility)
 *   selectedCell    - { employeeId, date, record } | null (optional focus filter)
 *   pendingRequests - Array of pending request objects (from useAttendanceBoard)
 *   currentUser     - The logged-in user object
 *   onClose         - Function() → closes the drawer
 *   onActionComplete- Function() → called after approve/reject to refresh board
 *
 * Skill compliance:
 *   rbac-security-system §2 (Editor-level guard in parent Board Shell)
 *   ui-design-system §7, §9, §14, §15 (semantic status tones, border minimalism)
 *   safe-code-modification §2B (BEM naming, no inline styles)
 *   development-best-practices §3 (try/catch + error display)
 */

import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { approveRequest, rejectRequest } from '../../../services/employees/editRequestService';
import {
  IconArrowLeft,
  IconCheck,
  IconX,
  IconChevronDown,
  IconChevronRightSingle,
} from '../../../components/ui/Icons';
import { formatAttendanceStatusLabel } from './utils/attendanceStatusMeta';
import './AttendanceApprovalDrawer.css';

// Maps attendance status to the unified 4-color semantic palette (ui-design-system §7)
function getStatusTone(status) {
  switch (status) {
    case 'present':
      return 'success';
    case 'week-off':
      return 'neutral';
    case 'leave':
      return 'warning';
    case 'absent':
    case 'no-show':
    case 'no-call-no-show':
      return 'danger';
    default:
      return 'neutral';
  }
}

// Formats shift_date (YYYY-MM-DD) concisely — omits year when matching current year
function formatShiftDate(shiftDate) {
  if (!shiftDate) return '';
  const parsed = new Date(`${shiftDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return shiftDate;
  const includeYear = parsed.getFullYear() !== new Date().getFullYear();
  return parsed.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(includeYear ? { year: 'numeric' } : {}),
  });
}

// ---------------------------------------------------------------------------
// RequestCard — single pending request with borderless tonal layout
// ---------------------------------------------------------------------------
const RequestCard = ({ request, onApprove, onReject, isActing, isSelected, onToggleSelect }) => {
  const [showRejectNote, setShowRejectNote] = useState(false);
  const [rejectNote, setRejectNote] = useState('');
  const [showDetails, setShowDetails] = useState(false);

  const handleRejectSubmit = () => {
    onReject(request, rejectNote);
    setShowRejectNote(false);
    setRejectNote('');
  };

  const formattedDate = formatShiftDate(request.shift_date);
  const readableStatus = formatAttendanceStatusLabel(
    request.suggested_status,
    request.suggested_shift_type
  );
  const statusTone = getStatusTone(request.suggested_status);
  const employeeName = request.employees?.full_name || 'Employee';
  const metaParts = [formattedDate, request.employees?.emp_code].filter(Boolean);
  const isExpanded = showDetails || showRejectNote;

  return (
    <article
      className={`approval-card${isSelected ? ' approval-card--selected' : ''}${
        isExpanded ? ' approval-card--expanded' : ''
      }`}
    >
      <div className="approval-card__main">
        {/* Bulk selection checkbox — 44px mobile hit target around 18px Halo checkbox */}
        <label className="halo-checkbox-hit approval-card__checkbox">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => onToggleSelect(request.id)}
            className="halo-checkbox"
            aria-label={`Select request for ${employeeName}`}
          />
        </label>

        {/* Tappable identity + status summary toggles request details */}
        <button
          type="button"
          className="approval-card__summary"
          onClick={() => setShowDetails((prev) => !prev)}
          aria-expanded={showDetails}
          aria-label={`${showDetails ? 'Hide' : 'Show'} details for ${employeeName}`}
        >
          <div className="approval-card__identity">
            <span className="approval-card__name">{employeeName}</span>
            {metaParts.length > 0 && (
              <span className="approval-card__meta">{metaParts.join(' · ')}</span>
            )}
          </div>

          <div className="approval-card__status-group">
            {request.suggested_leave_type && (
              <span className="approval-leave-tag">{request.suggested_leave_type}</span>
            )}
            <span className={`approval-status-chip approval-status-chip--${statusTone}`}>
              {readableStatus}
            </span>
            <span className="approval-card__chevron" aria-hidden="true">
              {showDetails ? (
                <IconChevronDown size={15} strokeWidth={1.8} />
              ) : (
                <IconChevronRightSingle size={15} strokeWidth={1.8} />
              )}
            </span>
          </div>
        </button>

        {/* Primary Approve / Reject controls — hidden while reject reason form is open */}
        {!showRejectNote && (
          <div className="approval-card__actions">
            <button
              type="button"
              className="approval-action-btn approval-action-btn--approve"
              onClick={() => onApprove(request)}
              disabled={isActing}
            >
              <IconCheck size={14} strokeWidth={2.2} />
              <span>{isActing ? 'Saving…' : 'Approve'}</span>
            </button>
            <button
              type="button"
              className="approval-action-btn approval-action-btn--reject"
              onClick={() => setShowRejectNote(true)}
              disabled={isActing}
            >
              <IconX size={14} strokeWidth={2.2} />
              <span>Reject</span>
            </button>
          </div>
        )}
      </div>

      {/* Expandable details and/or inline rejection reason */}
      {isExpanded && (
        <div className="approval-card__drawer">
          {showDetails && (
            <div className="approval-card__details">
              <p className="approval-card__detail-row">
                <span className="approval-card__detail-label">Requested:</span>
                {readableStatus}
                {request.suggested_leave_type ? ` (${request.suggested_leave_type})` : ''}
              </p>
              {(request.suggested_first_login_time || request.suggested_logout_time) && (
                <p className="approval-card__detail-row">
                  <span className="approval-card__detail-label">Timings:</span>
                  {[
                    request.suggested_first_login_time &&
                      `In ${new Date(request.suggested_first_login_time).toLocaleTimeString('en-IN')}`,
                    request.suggested_logout_time &&
                      `Out ${new Date(request.suggested_logout_time).toLocaleTimeString('en-IN')}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
              {request.maker_note && (
                <p className="approval-card__detail-row">
                  <span className="approval-card__detail-label">Reason:</span>
                  {request.maker_note}
                </p>
              )}
              {(request.requester?.name || request.requester?.email) && (
                <p className="approval-card__submitter">
                  Submitted by {request.requester?.name || request.requester?.email}
                </p>
              )}
            </div>
          )}

          {showRejectNote && (
            <div className="approval-card__reject-form">
              <label className="approval-card__reject-label" htmlFor={`reject-note-${request.id}`}>
                Rejection reason (optional)
              </label>
              <textarea
                id={`reject-note-${request.id}`}
                className="approval-card__reject-input"
                value={rejectNote}
                onChange={(e) => setRejectNote(e.target.value)}
                placeholder="Add a brief note for the requester..."
                rows={2}
              />
              <div className="approval-card__reject-actions">
                <button
                  type="button"
                  className="approval-action-btn approval-action-btn--reject"
                  onClick={handleRejectSubmit}
                  disabled={isActing}
                >
                  {isActing ? 'Rejecting…' : 'Confirm Reject'}
                </button>
                <button
                  type="button"
                  className="approval-action-btn approval-action-btn--ghost"
                  onClick={() => setShowRejectNote(false)}
                  disabled={isActing}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </article>
  );
};

// ---------------------------------------------------------------------------
// AttendanceApprovalDrawer — main export
// ---------------------------------------------------------------------------
const AttendanceApprovalDrawer = ({
  isOpen,
  selectedCell,
  pendingRequests = [],
  currentUser,
  onClose,
  onActionComplete,
}) => {
  const [isActing, setIsActing] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const selectAllRef = useRef(null);

  // If a cell is selected, filter to just that cell's requests; otherwise show all
  const filteredRequests = useMemo(() => {
    if (!selectedCell) return pendingRequests;
    return pendingRequests.filter(
      (r) =>
        r.employees?.id === selectedCell.employeeId &&
        r.shift_date === selectedCell.date
    );
  }, [pendingRequests, selectedCell]);

  // Keep bulk selection consistent even if pendingRequests refreshes externally
  const activeSelectedIds = useMemo(() => {
    const validIds = new Set(filteredRequests.map((r) => r.id));
    return selectedIds.filter((id) => validIds.has(id));
  }, [filteredRequests, selectedIds]);

  const isAllSelected =
    filteredRequests.length > 0 && activeSelectedIds.length === filteredRequests.length;
  const isPartiallySelected =
    activeSelectedIds.length > 0 && activeSelectedIds.length < filteredRequests.length;

  // Sync native indeterminate property for partial bulk selection
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = isPartiallySelected;
    }
  }, [isPartiallySelected]);

  const toggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredRequests.map((r) => r.id));
    }
  };

  const toggleSelect = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  // ---------------------------------------------------------------------------
  // Approve handler — calls service, then triggers board refresh
  // ---------------------------------------------------------------------------
  const handleApprove = useCallback(
    async (request) => {
      setIsActing(true);
      setActionError(null);
      try {
        const { error } = await approveRequest({
          requestId: request.id,
          reviewedBy: currentUser?.id,
          request,
        });
        if (error) throw error;
        setSelectedIds((prev) => prev.filter((id) => id !== request.id));
        onActionComplete();
      } catch (err) {
        console.error('[AttendanceApprovalDrawer] handleApprove error:', err);
        setActionError(err?.message || 'Failed to approve. Please try again.');
      } finally {
        setIsActing(false);
      }
    },
    [currentUser, onActionComplete]
  );

  // ---------------------------------------------------------------------------
  // Reject handler
  // ---------------------------------------------------------------------------
  const handleReject = useCallback(
    async (request, reviewNote) => {
      setIsActing(true);
      setActionError(null);
      try {
        const { error } = await rejectRequest({
          requestId: request.id,
          reviewedBy: currentUser?.id,
          reviewNote,
        });
        if (error) throw error;
        setSelectedIds((prev) => prev.filter((id) => id !== request.id));
        onActionComplete();
      } catch (err) {
        console.error('[AttendanceApprovalDrawer] handleReject error:', err);
        setActionError(err?.message || 'Failed to reject. Please try again.');
      } finally {
        setIsActing(false);
      }
    },
    [currentUser, onActionComplete]
  );

  const handleBulkApprove = async () => {
    setIsActing(true);
    setActionError(null);
    let succeeded = 0;
    let firstError = null;
    try {
      const requestsToApprove = filteredRequests.filter((r) =>
        activeSelectedIds.includes(r.id)
      );
      for (const request of requestsToApprove) {
        const { error } = await approveRequest({
          requestId: request.id,
          reviewedBy: currentUser?.id,
          request,
        });
        if (error) {
          if (!firstError) firstError = error;
        } else {
          succeeded++;
        }
      }
      setSelectedIds([]);
      if (firstError) {
        setActionError(
          succeeded > 0
            ? `Approved ${succeeded} of ${requestsToApprove.length}. Error: ${firstError.message || 'Some failed.'}`
            : firstError.message || 'Failed to bulk approve requests.'
        );
      } else if (succeeded > 0) {
        onActionComplete();
      }
    } catch (err) {
      setActionError(err?.message || 'Failed to bulk approve some requests.');
    } finally {
      setIsActing(false);
    }
  };

  const handleBulkReject = async () => {
    setIsActing(true);
    setActionError(null);
    let succeeded = 0;
    let firstError = null;
    try {
      const requestsToReject = filteredRequests.filter((r) =>
        activeSelectedIds.includes(r.id)
      );
      for (const request of requestsToReject) {
        const { error } = await rejectRequest({
          requestId: request.id,
          reviewedBy: currentUser?.id,
          reviewNote: 'Bulk Rejected',
        });
        if (error) {
          if (!firstError) firstError = error;
        } else {
          succeeded++;
        }
      }
      setSelectedIds([]);
      if (firstError) {
        setActionError(
          succeeded > 0
            ? `Rejected ${succeeded} of ${requestsToReject.length}. Error: ${firstError.message || 'Some failed.'}`
            : firstError.message || 'Failed to bulk reject requests.'
        );
      } else if (succeeded > 0) {
        onActionComplete();
      }
    } catch (err) {
      setActionError(err?.message || 'Failed to bulk reject some requests.');
    } finally {
      setIsActing(false);
    }
  };

  if (!isOpen) return null;

  const showToolbar = Boolean(onClose) || filteredRequests.length > 0;

  return (
    <div className="approval-queue">
      <div className="approval-queue__inner">
        {/* Unified Toolbar: Mobile Back + Select All + Bulk Actions */}
        {showToolbar && (
          <div className="approval-toolbar">
            {onClose && (
              <button
                type="button"
                className="approval-toolbar__back"
                onClick={onClose}
              >
                <IconArrowLeft size={16} strokeWidth={2} />
                <span>Board</span>
              </button>
            )}

            {filteredRequests.length > 0 && (
              <label className="halo-checkbox-hit approval-toolbar__select-all">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  checked={isAllSelected}
                  onChange={toggleSelectAll}
                  className="halo-checkbox"
                />
                <span>Select All</span>
                <span className="approval-toolbar__count">
                  ({filteredRequests.length})
                </span>
              </label>
            )}

            {/* Desktop inline bulk actions (mobile wraps cleanly below via media query) */}
            {activeSelectedIds.length > 0 && (
              <div className="approval-toolbar__bulk">
                <button
                  type="button"
                  className="approval-action-btn approval-action-btn--approve"
                  onClick={handleBulkApprove}
                  disabled={isActing}
                >
                  <IconCheck size={14} strokeWidth={2.2} />
                  <span>Approve ({activeSelectedIds.length})</span>
                </button>
                <button
                  type="button"
                  className="approval-action-btn approval-action-btn--reject"
                  onClick={handleBulkReject}
                  disabled={isActing}
                >
                  <IconX size={14} strokeWidth={2.2} />
                  <span>Reject ({activeSelectedIds.length})</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Error state */}
        {actionError && (
          <div className="attendance-board__error">
            <p>⚠ {actionError}</p>
          </div>
        )}

        {/* Request list */}
        <div className="approval-list">
          {filteredRequests.length === 0 ? (
            <div className="approval-empty">
              <p>No pending requests{selectedCell ? ' for this cell' : ''}.</p>
            </div>
          ) : (
            filteredRequests.map((request) => (
              <RequestCard
                key={request.id}
                request={request}
                onApprove={handleApprove}
                onReject={handleReject}
                isActing={isActing}
                isSelected={activeSelectedIds.includes(request.id)}
                onToggleSelect={toggleSelect}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
};

export default AttendanceApprovalDrawer;
