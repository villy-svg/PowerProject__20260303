import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import TaskModal from '../../components/modals/TaskModal';
import BaseDropdown from '../../components/ui/BaseDropdown';
import StatusMsg from '../../components/ui/StatusMsg';
import { IconCheck, IconWarning, IconRefresh, IconChevronLeft, IconChevronRight } from '../../components/ui/Icons';
import {
  billingMeterReadingsService,
  READING_STATUS_BADGE,
  formatMeterNumber,
  formatReadingTimestamp,
  getEffectivePartner,
} from '../../services/billing/billingMeterReadingsService';
import {
  billingMeterApprovalService,
  ANOMALY_FLAG_LABELS,
  isSelfSubmission,
  hasCheckerModification,
  computePreviewUnits,
  parseApprovalRpcError,
} from '../../services/billing/billingMeterApprovalService';
import '../../styles/ManagementForms.css';
import './BillingDirectory.css';
import './MeterReviewDrawer.css';

const ZOOM_LEVELS = [1, 1.5, 2];
const ZOOM_CLASS = {
  1: 'is-zoom-1',
  1.5: 'is-zoom-15',
  2: 'is-zoom-2',
};
const ROTATE_CLASS = {
  0: 'is-rot-0',
  90: 'is-rot-90',
  180: 'is-rot-180',
  270: 'is-rot-270',
};

/**
 * MeterReviewDrawer (Sub-Runbook 1D)
 *
 * Desktop: Split-screen photo + verification workbench for rapid clearing of
 * pending meter readings ("Approve & Next ->").
 * Mobile: Vertical review sheet with photo on top, editable fields in middle,
 * and sticky bottom action bar.
 *
 * Enforces Maker-Checker no-self-approval (with explicit audited Master Admin
 * override) and supports inline value/partner correction with mandatory reason,
 * Request Revision, Reject, and Master Admin Re-open for approved entries.
 */
const MeterReviewDrawer = ({
  reading = null,
  queue = [],
  partners = [],
  user = null,
  onClose,
  onReviewed = null,
  onSelectReading = null,
}) => {
  const isMasterAdmin = user?.roleId === 'master_admin';
  const isPending = reading?.status === 'pending_approval';
  const isApproved = reading?.status === 'approved';
  const selfSubmitted = isSelfSubmission(reading, user?.id);

  // Photo viewer state
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [signedUrls, setSignedUrls] = useState({});
  const [photoLoading, setPhotoLoading] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [zoomIdx, setZoomIdx] = useState(0);
  const [rotation, setRotation] = useState(0);

  // Prior approved reading context
  const [priorReading, setPriorReading] = useState(null);

  // Checker editable fields
  const [approvedReadingInput, setApprovedReadingInput] = useState('');
  const [approvedPartnerId, setApprovedPartnerId] = useState('');
  const [isMeterReset, setIsMeterReset] = useState(false);
  const [correctionReason, setCorrectionReason] = useState('');
  const [allowSelfOverride, setAllowSelfOverride] = useState(false);

  // Reject / Request Revision / Re-open inline prompt mode
  const [actionMode, setActionMode] = useState(null); // 'revision_requested' | 'rejected' | 'reopen' | null
  const [actionReason, setActionReason] = useState('');
  const reasonPanelRef = useRef(null);

  // Async submission state
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const links = useMemo(
    () => (Array.isArray(reading?.links) ? reading.links : []),
    [reading]
  );

  // Reset form state whenever the active reading changes
  useEffect(() => {
    if (!reading) return;
    setActivePhotoIdx(0);
    setZoomIdx(0);
    setRotation(0);
    setPhotoError('');
    setApprovedReadingInput(
      reading.approved_reading !== null && reading.approved_reading !== undefined
        ? String(reading.approved_reading)
        : reading.submitted_reading !== null && reading.submitted_reading !== undefined
          ? String(reading.submitted_reading)
          : ''
    );
    setApprovedPartnerId(
      reading.approved_tentative_partner_id || reading.tentative_partner_id || ''
    );
    setIsMeterReset(Boolean(reading.is_meter_reset));
    setCorrectionReason(reading.correction_reason || '');
    setAllowSelfOverride(false);
    setActionMode(null);
    setActionReason('');
    setErrorMsg('');
    setSuccessMsg('');
  }, [reading]);

  // Load latest prior approved reading for accurate previous-reading display
  useEffect(() => {
    if (!reading?.meter_id || !reading?.reading_date) {
      setPriorReading(null);
      return;
    }
    let cancelled = false;
    billingMeterApprovalService
      .getLatestPriorApprovedReading(reading.meter_id, reading.reading_date)
      .then((res) => {
        if (!cancelled) setPriorReading(res);
      })
      .catch(() => {
        if (!cancelled) setPriorReading(null);
      });
    return () => {
      cancelled = true;
    };
  }, [reading?.id, reading?.meter_id, reading?.reading_date]);

  // Lazily sign active photo URL (cache null results too so offline mode never loops)
  useEffect(() => {
    const activeLink = links[activePhotoIdx];
    if (!activeLink) return;
    const key = activeLink.path || activeLink.url || `${reading?.id}-${activePhotoIdx}`;
    if (Object.prototype.hasOwnProperty.call(signedUrls, key)) return;

    let cancelled = false;
    setPhotoLoading(true);
    setPhotoError('');
    billingMeterReadingsService
      .resolvePhotoUrl(activeLink)
      .then((url) => {
        if (!cancelled) {
          setSignedUrls((prev) =>
            Object.prototype.hasOwnProperty.call(prev, key) ? prev : { ...prev, [key]: url ?? null }
          );
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSignedUrls((prev) =>
            Object.prototype.hasOwnProperty.call(prev, key) ? prev : { ...prev, [key]: null }
          );
          setPhotoError(err.message || 'Unable to load meter photo');
        }
      })
      .finally(() => {
        if (!cancelled) setPhotoLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [links, activePhotoIdx, reading?.id, signedUrls]);

  const currentQueueIndex = useMemo(() => {
    if (!reading || !queue.length) return -1;
    return queue.findIndex((r) => r.id === reading.id);
  }, [reading, queue]);

  const nextReadingInQueue = useMemo(() => {
    if (currentQueueIndex === -1 || queue.length <= 1) return null;
    return queue[currentQueueIndex + 1] || queue[0] || null;
  }, [currentQueueIndex, queue]);

  const prevReadingInQueue = useMemo(() => {
    if (currentQueueIndex === -1 || queue.length <= 1) return null;
    return queue[currentQueueIndex - 1] || queue[queue.length - 1] || null;
  }, [currentQueueIndex, queue]);

  const effectivePrevValue = useMemo(() => {
    if (priorReading) {
      return priorReading.approved_reading ?? priorReading.submitted_reading ?? null;
    }
    return reading?.previous_reading ?? null;
  }, [priorReading, reading?.previous_reading]);

  const meterMultiplier = Number(reading?.meter?.multiplier || 1);
  const meterUnit = reading?.meter?.unit || 'kWh';

  const previewUnits = useMemo(
    () =>
      computePreviewUnits({
        approvedReading: approvedReadingInput,
        previousReading: effectivePrevValue,
        multiplier: meterMultiplier,
        isMeterReset,
      }),
    [approvedReadingInput, effectivePrevValue, meterMultiplier, isMeterReset]
  );

  const wasModified = useMemo(
    () =>
      hasCheckerModification(reading, {
        approvedReading: approvedReadingInput,
        approvedPartnerId,
      }),
    [reading, approvedReadingInput, approvedPartnerId]
  );

  const partnerOptions = useMemo(
    () =>
      partners.map((p) => ({
        value: p.id,
        label: p.partner_code ? `${p.partner_name} (${p.partner_code})` : p.partner_name,
      })),
    [partners]
  );

  const activeLink = links[activePhotoIdx] || null;
  const activePhotoKey = activeLink
    ? activeLink.path || activeLink.url || `${reading?.id}-${activePhotoIdx}`
    : '';
  const activePhotoUrl = activePhotoKey ? signedUrls[activePhotoKey] : null;

  const isUnlistedFlag = reading?.entry_type === 'unlisted_meter_flag' && !reading?.meter_id;
  const selfBlocked = selfSubmitted && (!isMasterAdmin || !allowSelfOverride);

  const handleDecision = useCallback(
    async (decision, { advanceToNext = false } = {}) => {
      if (!reading || submitting) return;
      setErrorMsg('');
      setSuccessMsg('');

      if (decision === 'approved') {
        if (selfBlocked) {
          setErrorMsg('Maker-Checker rule: Another reviewer must approve your submission.');
          return;
        }
        if (isUnlistedFlag) {
          setErrorMsg('Cannot approve an unlisted meter flag without a linked meter. Request revision or reject with notes.');
          return;
        }
        if (approvedReadingInput === '' || !Number.isFinite(Number(approvedReadingInput)) || Number(approvedReadingInput) < 0) {
          setErrorMsg('Enter a valid non-negative meter reading value before approving.');
          return;
        }
        if (wasModified && !correctionReason.trim()) {
          setErrorMsg('Please enter a short Correction Reason explaining your change.');
          return;
        }
      } else if (decision === 'revision_requested' || decision === 'rejected') {
        if (!actionReason.trim()) {
          setErrorMsg(
            decision === 'revision_requested'
              ? 'Please enter a note telling the operator what to retake or fix.'
              : 'Please enter a rejection reason.'
          );
          return;
        }
      }

      setSubmitting(true);
      try {
        const updated = await billingMeterApprovalService.reviewReading({
          readingId: reading.id,
          decision,
          approvedReading: decision === 'approved' ? Number(approvedReadingInput) : null,
          approvedPartnerId: decision === 'approved' ? approvedPartnerId || null : null,
          reason: decision === 'approved' ? correctionReason.trim() : actionReason.trim(),
          isMeterReset: decision === 'approved' ? isMeterReset : null,
          allowSelfOverride: decision === 'approved' && selfSubmitted && isMasterAdmin && allowSelfOverride,
          actorUser: user,
        });

        await onReviewed?.(updated, decision);

        if (advanceToNext && nextReadingInQueue && nextReadingInQueue.id !== reading.id && onSelectReading) {
          onSelectReading(nextReadingInQueue);
        } else {
          onClose?.();
        }
      } catch (err) {
        const parsed = parseApprovalRpcError(err);
        setErrorMsg(parsed.message);
        if (parsed.code === 'ALREADY_PROCESSED') {
          await onReviewed?.(null, 'refresh');
        }
      } finally {
        setSubmitting(false);
      }
    },
    [
      reading,
      submitting,
      selfBlocked,
      isUnlistedFlag,
      approvedReadingInput,
      wasModified,
      correctionReason,
      actionReason,
      approvedPartnerId,
      isMeterReset,
      selfSubmitted,
      isMasterAdmin,
      allowSelfOverride,
      user,
      onReviewed,
      nextReadingInQueue,
      onSelectReading,
      onClose,
    ]
  );

  const handleReopen = useCallback(async () => {
    if (!reading || submitting) return;
    if (!actionReason.trim()) {
      setErrorMsg('A reason is required to re-open an approved meter reading.');
      return;
    }
    setErrorMsg('');
    setSubmitting(true);
    try {
      const updated = await billingMeterApprovalService.reopenReading({
        readingId: reading.id,
        reason: actionReason.trim(),
        actorUser: user,
      });
      setSuccessMsg('Reading re-opened and moved back to Pending Approval.');
      await onReviewed?.(updated, 'reopened');
      setActionMode(null);
      setActionReason('');
    } catch (err) {
      setErrorMsg(parseApprovalRpcError(err).message);
    } finally {
      setSubmitting(false);
    }
  }, [reading, submitting, actionReason, user, onReviewed]);

  // Fast keyboard shortcut: Ctrl/Cmd + Enter approves and advances to next pending reading
  useEffect(() => {
    if (!reading || !isPending) return undefined;
    const handleKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !submitting && !selfBlocked && !isUnlistedFlag && !actionMode) {
        e.preventDefault();
        handleDecision('approved', { advanceToNext: true });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [reading, isPending, submitting, selfBlocked, isUnlistedFlag, actionMode, handleDecision]);

  // Reject / Request Revision / Re-open open an inline reason box at the bottom of the form.
  // Bring it into view and focus it so the click visibly does something (esp. on phones).
  useEffect(() => {
    if (!actionMode) return undefined;
    const frame = requestAnimationFrame(() => {
      const panel = reasonPanelRef.current;
      if (!panel) return;
      panel.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      panel.querySelector('textarea')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [actionMode]);

  if (!reading) return null;

  const statusMeta = READING_STATUS_BADGE[reading.status] || { label: reading.status, cls: '' };
  const effectivePartner = getEffectivePartner(reading);
  const anomalies = Array.isArray(reading.anomaly_flags) ? reading.anomaly_flags : [];
  const zoomLevel = ZOOM_LEVELS[zoomIdx] || 1;

  // Shared inline reason panel for Request Revision, Reject, and Master Admin Re-open
  const renderReasonPanel = ({ id, label, placeholder, confirmClass, confirmLabel, busyLabel, onConfirm }) => (
    <div className="meter-review-reason-panel" ref={reasonPanelRef}>
      <label htmlFor={id} className="meter-review-field-label">
        {label}
      </label>
      <textarea
        id={id}
        rows={2}
        className="meter-review-textarea"
        placeholder={placeholder}
        value={actionReason}
        onChange={(e) => setActionReason(e.target.value)}
        disabled={submitting}
      />
      <div className="meter-review-reason-actions">
        <button
          type="button"
          className="meter-review-ghost-btn"
          onClick={() => {
            setActionMode(null);
            setActionReason('');
          }}
          disabled={submitting}
        >
          Cancel
        </button>
        <button
          type="button"
          className={confirmClass}
          onClick={onConfirm}
          disabled={submitting}
        >
          {submitting ? busyLabel : confirmLabel}
        </button>
      </div>
    </div>
  );

  const hasNext = Boolean(nextReadingInQueue && nextReadingInQueue.id !== reading.id);
  const verifiedNumber =
    approvedReadingInput !== '' && Number.isFinite(Number(approvedReadingInput))
      ? Number(approvedReadingInput)
      : null;
  const resultIsText = isMeterReset || previewUnits === null;
  const resultIsWarning = isMeterReset || (previewUnits !== null && previewUnits < 0);

  return (
    <TaskModal
      isOpen={Boolean(reading)}
      onClose={onClose}
      title="Review meter reading"
      className="meter-review-modal"
    >
      <div className="meter-review-shell" role="dialog" aria-label="Meter Reading Review Workbench">
        {/* Context bar: where this reading comes from + queue position */}
        <div className="meter-review-meta-strip">
          <div className="meter-review-meta-text">
            <strong>{reading.hub?.hub_code || reading.hub?.name || 'Hub'}</strong>
            <span className="meter-review-dot" aria-hidden="true" />
            <span className="billing-dir-mono">{reading.meter?.meter_code || 'UNLISTED'}</span>
            {reading.meter?.meter_label && (
              <>
                <span className="meter-review-dot" aria-hidden="true" />
                <span className="meter-review-muted">{reading.meter.meter_label}</span>
              </>
            )}
            <span className="meter-review-dot" aria-hidden="true" />
            <span className="billing-dir-mono meter-review-muted">{reading.reading_date}</span>
            <span className={`badge-base ${statusMeta.cls}`}>{statusMeta.label}</span>
            {reading.shared_to_whatsapp_at && (
              <span className="meter-review-wa-tag">Shared on WhatsApp</span>
            )}
          </div>
          {queue.length > 1 && currentQueueIndex !== -1 && (
            <div className="meter-review-queue-nav">
              {onSelectReading && prevReadingInQueue && (
                <button
                  type="button"
                  className="meter-review-icon-btn"
                  onClick={() => onSelectReading(prevReadingInQueue)}
                  disabled={submitting}
                  aria-label="Previous pending reading"
                  title="Previous pending reading"
                >
                  <IconChevronLeft size={16} />
                </button>
              )}
              <span className="meter-review-queue-pos">
                {currentQueueIndex + 1} of {queue.length}
              </span>
              {onSelectReading && nextReadingInQueue && (
                <button
                  type="button"
                  className="meter-review-icon-btn"
                  onClick={() => onSelectReading(nextReadingInQueue)}
                  disabled={submitting}
                  aria-label="Next pending reading"
                  title="Next pending reading"
                >
                  <IconChevronRight size={16} />
                </button>
              )}
            </div>
          )}
        </div>

        <div className="meter-review-grid">
          {/* LEFT: the evidence (photo) */}
          <section className="meter-review-photo-pane" aria-label="Meter photo verification">
            <div className="meter-review-photo-frame">
            <div className="meter-review-photo-stage">
              {links.length === 0 ? (
                <p className="billing-dir-empty">No photo attached ({reading.entry_type}).</p>
              ) : photoLoading ? (
                <p className="billing-dir-empty">Loading meter photo...</p>
              ) : photoError ? (
                <StatusMsg msg={{ type: 'error', text: photoError }} />
              ) : activePhotoUrl ? (
                <img
                  src={activePhotoUrl}
                  alt={`Meter ${reading.meter?.meter_code || ''} reading on ${reading.reading_date}`}
                  className={`meter-review-photo-img ${ZOOM_CLASS[zoomLevel]} ${ROTATE_CLASS[rotation]}`}
                />
              ) : (
                <p className="billing-dir-empty">Photo preview unavailable in offline mode.</p>
              )}
            </div>

            <div className="meter-review-photo-toolbar" role="toolbar" aria-label="Photo controls">
              <button
                type="button"
                className="meter-review-icon-btn"
                onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
                disabled={zoomIdx === 0}
                aria-label="Zoom out photo"
              >
                −
              </button>
              <span className="meter-review-zoom-label">{Math.round(zoomLevel * 100)}%</span>
              <button
                type="button"
                className="meter-review-icon-btn"
                onClick={() => setZoomIdx((i) => Math.min(ZOOM_LEVELS.length - 1, i + 1))}
                disabled={zoomIdx === ZOOM_LEVELS.length - 1}
                aria-label="Zoom in photo"
              >
                +
              </button>
              <span className="meter-review-toolbar-divider" aria-hidden="true" />
              <button
                type="button"
                className="meter-review-icon-btn"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                aria-label="Rotate photo 90 degrees"
                title="Rotate 90°"
              >
                <IconRefresh size={15} />
              </button>
            </div>
            </div>

            {links.length > 1 && (
              <div className="meter-review-thumb-strip">
                {links.map((lnk, idx) => (
                  <button
                    key={lnk.path || idx}
                    type="button"
                    className={`meter-review-chip-btn${idx === activePhotoIdx ? ' is-active' : ''}`}
                    onClick={() => {
                      setActivePhotoIdx(idx);
                      setZoomIdx(0);
                      setRotation(0);
                    }}
                  >
                    Photo {idx + 1}
                  </button>
                ))}
              </div>
            )}

            <p className="meter-review-submitter">
              Submitted by <strong>{reading.submitted_by_name || 'Field Operator'}</strong>
              <span className="meter-review-dot" aria-hidden="true" />
              {formatReadingTimestamp(reading.submitted_at)}
            </p>
          </section>

          {/* RIGHT: the decision (numbers, then inputs) */}
          <section className="meter-review-form-pane" aria-label="Reading verification form">
            {errorMsg && (
              <div role="alert">
                <StatusMsg msg={{ type: 'error', text: errorMsg }} />
              </div>
            )}
            {successMsg && (
              <div role="status">
                <StatusMsg msg={{ type: 'success', text: successMsg }} />
              </div>
            )}

            {anomalies.length > 0 && (
              <div className="meter-review-anomaly-bar">
                <IconWarning size={15} />
                <div className="u-flex-wrap-gap-8">
                  {anomalies.map((flag) => (
                    <span key={flag} className="badge-base badge-status-revision">
                      {ANOMALY_FLAG_LABELS[flag] || flag}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* 1. The answer: how many units this reading represents */}
            <div className="meter-review-result" aria-label="Reading calculation summary">
              <span className="meter-review-eyebrow">Units used</span>
              <strong
                className={`billing-dir-mono meter-review-result-value${
                  resultIsText ? ' is-text' : ''
                }${resultIsWarning ? ' is-warning' : ''}`}
              >
                {isMeterReset ? (
                  'Meter reset'
                ) : previewUnits !== null ? (
                  <>
                    {previewUnits >= 0 ? '+' : ''}
                    {formatMeterNumber(previewUnits)}
                    <span className="meter-review-unit-suffix">{meterUnit}</span>
                  </>
                ) : (
                  '—'
                )}
              </strong>
              <div className="meter-review-result-trail">
                <div className="meter-review-trail-item">
                  <span className="meter-review-trail-label">Previous approved</span>
                  <span className="billing-dir-mono meter-review-trail-value">
                    {formatMeterNumber(effectivePrevValue)}
                  </span>
                  <span className="meter-review-trail-sub">
                    {priorReading?.reading_date || 'No prior record'}
                  </span>
                </div>
                <span className="meter-review-trail-arrow" aria-hidden="true">→</span>
                <div className="meter-review-trail-item">
                  <span className="meter-review-trail-label">This reading</span>
                  <span className="billing-dir-mono meter-review-trail-value">
                    {verifiedNumber !== null ? formatMeterNumber(verifiedNumber) : '—'}
                  </span>
                  <span className="meter-review-trail-sub">
                    {meterMultiplier !== 1 ? `×${meterMultiplier} multiplier` : reading.reading_date}
                  </span>
                </div>
              </div>
            </div>

            {reading.notes && (
              <div className="meter-review-note-box">
                <span className="meter-review-eyebrow">Operator note</span>
                <p>{reading.notes}</p>
              </div>
            )}

            {isPending ? (
              <div className="meter-review-fields-group">
                {/* 2. The inputs the checker may change */}
                <div className="form-group">
                  <label htmlFor="checker-approved-reading" className="meter-review-field-label">
                    Verified reading ({meterUnit})
                  </label>
                  <input
                    id="checker-approved-reading"
                    type="number"
                    step="any"
                    min="0"
                    className="meter-review-input meter-review-input--hero billing-dir-mono"
                    value={approvedReadingInput}
                    onChange={(e) => setApprovedReadingInput(e.target.value)}
                    disabled={submitting || isUnlistedFlag}
                  />
                </div>

                {partnerOptions.length > 0 && (
                  <div className="form-group">
                    <label className="meter-review-field-label">Tentative partner</label>
                    <div className="form-input-container">
                      <BaseDropdown
                        value={approvedPartnerId}
                        onChange={setApprovedPartnerId}
                        options={partnerOptions}
                        placeholder={effectivePartner?.partner_name || 'Select partner'}
                        disabled={submitting}
                      />
                    </div>
                  </div>
                )}

                {wasModified && (
                  <div className="form-group">
                    <label htmlFor="checker-correction-reason" className="meter-review-field-label">
                      Correction reason <span className="meter-review-req-tag">Required</span>
                    </label>
                    <input
                      id="checker-correction-reason"
                      type="text"
                      className="meter-review-input"
                      placeholder="e.g., Photo clearly reads 14671, typo in submission"
                      value={correctionReason}
                      onChange={(e) => setCorrectionReason(e.target.value)}
                      disabled={submitting}
                    />
                  </div>
                )}

                {/* 3. Switches (one pattern for every on/off option) */}
                <label className="meter-review-switch-row">
                  <span className="meter-review-switch-text">
                    <span className="meter-review-switch-title">Meter replaced / reset</span>
                    <span className="meter-review-switch-hint">Ignore the previous reading</span>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    className="meter-review-switch"
                    checked={isMeterReset}
                    onChange={(e) => setIsMeterReset(e.target.checked)}
                    disabled={submitting}
                  />
                </label>

                {selfSubmitted && (
                  <div className="meter-review-self-banner" role="note">
                    <IconWarning size={16} />
                    <div className="meter-review-self-body">
                      <p className="meter-review-self-copy">
                        <strong>You submitted this reading.</strong>
                        {isMasterAdmin
                          ? ' A different reviewer should approve it.'
                          : ' Another Editor or Admin must approve it.'}
                      </p>
                      {isMasterAdmin && (
                        <label className="meter-review-switch-row meter-review-switch-row--bare">
                          <span className="meter-review-switch-text">
                            <span className="meter-review-switch-title">Approve anyway</span>
                            <span className="meter-review-switch-hint">Recorded in the audit trail</span>
                          </span>
                          <input
                            type="checkbox"
                            role="switch"
                            className="meter-review-switch meter-review-switch--warn"
                            checked={allowSelfOverride}
                            onChange={(e) => setAllowSelfOverride(e.target.checked)}
                            disabled={submitting}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                )}

                {/* Inline reason box for Request Revision / Reject */}
                {(actionMode === 'revision_requested' || actionMode === 'rejected') &&
                  renderReasonPanel({
                    id: 'checker-action-reason',
                    label:
                      actionMode === 'revision_requested'
                        ? 'Revision note for field operator (required)'
                        : 'Rejection reason (required)',
                    placeholder:
                      actionMode === 'revision_requested'
                        ? 'e.g., Glare on last 2 digits — please retake photo'
                        : 'e.g., Duplicate entry for this date',
                    confirmClass: actionMode === 'rejected' ? 'meter-review-danger-btn' : 'meter-review-warn-btn',
                    confirmLabel: actionMode === 'revision_requested' ? 'Confirm Request Revision' : 'Confirm Reject',
                    busyLabel: 'Saving...',
                    onConfirm: () => handleDecision(actionMode, { advanceToNext: true }),
                  })}
              </div>
            ) : (
              <div className="meter-review-readonly-summary">
                <p>
                  Status: <strong>{statusMeta.label}</strong>
                  {reading.approved_by_name ? ` by ${reading.approved_by_name}` : ''}
                </p>
                {reading.correction_reason && (
                  <p className="meter-review-muted">Correction: {reading.correction_reason}</p>
                )}
                {reading.rejection_reason && (
                  <p className="meter-review-muted">Reason: {reading.rejection_reason}</p>
                )}

                {isApproved &&
                  isMasterAdmin &&
                  actionMode === 'reopen' &&
                  renderReasonPanel({
                    id: 'checker-reopen-reason',
                    label: 'Reason to re-open approved reading (required)',
                    placeholder: 'e.g., Incorrect CT multiplier applied',
                    confirmClass: 'meter-review-warn-btn',
                    confirmLabel: 'Confirm Re-open',
                    busyLabel: 'Re-opening...',
                    onConfirm: handleReopen,
                  })}
              </div>
            )}
          </section>
        </div>

        {/* Action bar: destructive/secondary on the left, one primary on the right */}
        <div className="meter-review-footer">
          {isPending ? (
            <>
              <div className="meter-review-footer-secondary">
                <button
                  type="button"
                  className="meter-review-ghost-btn meter-review-ghost-btn--danger"
                  onClick={() => {
                    setActionMode('rejected');
                    setErrorMsg('');
                  }}
                  disabled={submitting}
                >
                  Reject
                </button>
                <button
                  type="button"
                  className="meter-review-ghost-btn"
                  onClick={() => {
                    setActionMode('revision_requested');
                    setErrorMsg('');
                  }}
                  disabled={submitting}
                >
                  Request revision
                </button>
              </div>
              <button
                type="button"
                className="halo-button meter-review-primary-btn"
                onClick={() => handleDecision('approved', { advanceToNext: true })}
                disabled={submitting || selfBlocked || isUnlistedFlag}
                title={selfBlocked ? 'Turn on “Approve anyway” to approve your own submission' : 'Approve (Ctrl+Enter)'}
              >
                <IconCheck size={16} />
                {submitting ? 'Approving...' : hasNext ? 'Approve & next' : 'Approve Reading'}
              </button>
            </>
          ) : (
            <>
              <span />
              <div className="meter-review-footer-secondary">
                {isApproved && isMasterAdmin && actionMode !== 'reopen' && (
                  <button
                    type="button"
                    className="meter-review-ghost-btn"
                    onClick={() => {
                      setActionMode('reopen');
                      setErrorMsg('');
                    }}
                  >
                    Re-open Approved Reading
                  </button>
                )}
                <button type="button" className="meter-review-ghost-btn" onClick={onClose}>
                  Close
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </TaskModal>
  );
};

export default MeterReviewDrawer;
