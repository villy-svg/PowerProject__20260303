// @prod-critical
// @stable
import React from 'react';
import TaskModal from '../../components/modals/TaskModal';
import BaseDropdown from '../../components/ui/BaseDropdown';
import StatusMsg from '../../components/ui/StatusMsg';
import { IconCheck, IconWarning, IconChevronLeft, IconChevronRight } from '../../components/ui/Icons';
import { formatMeterNumber } from '../../services/billing/billingMeterReadingsService';
import { ANOMALY_FLAG_LABELS } from '../../services/billing/billingMeterApprovalService';
import ReadingStatusBadge from './components/ReadingStatusBadge';
import ReviewPhotoPane from './components/ReviewPhotoPane';
import ReviewReasonPanel from './components/ReviewReasonPanel';
import { useMeterReviewActions } from './hooks/useMeterReviewActions';
import './BillingDirectory.css';
import './MeterReviewDrawer.css';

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
  activeMeters = [],
  user = null,
  onClose,
  onReviewed = null,
  onSelectReading = null,
}) => {
  const review = useMeterReviewActions({
    reading,
    queue,
    partners,
    activeMeters,
    user,
    onClose,
    onReviewed,
    onSelectReading,
  });

  if (!reading) return null;

  const resultIsWarning =
    review.isMeterReset || (review.previewUnits !== null && review.previewUnits < 0);

  return (
    <TaskModal
      isOpen={Boolean(reading)}
      onClose={onClose}
      title="Review meter reading"
      ariaLabel="Meter Reading Review Workbench"
      className="meter-review-modal"
    >
      <div className="meter-review-shell">
        {/* Context bar: hub, date, status & anomaly tags + queue position */}
        <div className="meter-review-meta-strip">
          <div className="meter-review-meta-text">
            <strong>{reading.hub?.hub_code || reading.hub?.name || 'Hub'}</strong>
            {review.effectiveMeter?.meter_label && (
              <>
                <span className="meter-review-dot" aria-hidden="true" />
                <span className="meter-review-muted">{review.effectiveMeter.meter_label}</span>
              </>
            )}
            <span className="meter-review-dot" aria-hidden="true" />
            <span className="billing-dir-mono meter-review-muted">{reading.reading_date}</span>
            <ReadingStatusBadge status={reading.status} />
            {review.anomalies.map((flag) => (
              <span key={flag} className="badge-base badge-status-revision">
                {ANOMALY_FLAG_LABELS[flag] || flag}
              </span>
            ))}
            {reading.shared_to_whatsapp_at && (
              <span className="meter-review-wa-tag">Shared on WhatsApp</span>
            )}
          </div>
          {queue.length > 1 && review.currentQueueIndex !== -1 && (
            <div className="meter-review-queue-nav">
              {onSelectReading && review.prevReadingInQueue && (
                <button
                  type="button"
                  className="sys-icon-btn sys-icon-btn--borderless sys-icon-btn--round"
                  onClick={() => onSelectReading(review.prevReadingInQueue)}
                  disabled={review.submitting}
                  aria-label="Previous pending reading"
                  title="Previous pending reading"
                >
                  <IconChevronLeft size={16} />
                </button>
              )}
              <span className="meter-review-queue-pos">
                {review.currentQueueIndex + 1} of {queue.length}
              </span>
              {onSelectReading && review.nextReadingInQueue && (
                <button
                  type="button"
                  className="sys-icon-btn sys-icon-btn--borderless sys-icon-btn--round"
                  onClick={() => onSelectReading(review.nextReadingInQueue)}
                  disabled={review.submitting}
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
          <ReviewPhotoPane reading={reading} />

          {/* RIGHT: primary verification (Meter # + Reading), then secondary context & actions */}
          <section className="meter-review-form-pane billing-form-reset" aria-label="Reading verification form">
            {review.errorMsg && (
              <div role="alert">
                <StatusMsg msg={{ type: 'error', text: review.errorMsg }} />
              </div>
            )}
            {review.successMsg && (
              <div role="status">
                <StatusMsg msg={{ type: 'success', text: review.successMsg }} />
              </div>
            )}

            {/* Highlighted primary check: validate Meter # and Reading directly against the photo */}
            <div className="meter-review-verify-card" aria-label="Primary reading verification">
              <div className="meter-review-verify-meter">
                <span className="meter-review-field-label">Meter #</span>
                <strong
                  className={`billing-dir-mono meter-review-hero-value${
                    review.isUnlinkedMeter && !review.linkedMeterId ? ' is-warning' : ''
                  }`}
                >
                  {review.effectiveMeter?.meter_code ||
                    (review.unlistedMeterNumber ? `UNLISTED (#${review.unlistedMeterNumber})` : 'UNLISTED')}
                </strong>
              </div>

              {review.isPending ? (
                <div className="form-group">
                  <label htmlFor="checker-approved-reading" className="meter-review-field-label">
                    Verified reading ({review.meterUnit})
                  </label>
                  <input
                    id="checker-approved-reading"
                    type="number"
                    inputMode="decimal"
                    enterKeyHint="done"
                    step="any"
                    min="0"
                    className="meter-review-input meter-review-hero-value billing-dir-mono"
                    value={review.approvedReadingInput}
                    onChange={(e) => review.setApprovedReadingInput(e.target.value)}
                    disabled={review.submitting || review.needsMeterLink}
                  />
                </div>
              ) : (
                <div className="meter-review-verify-meter">
                  <span className="meter-review-field-label">Verified reading ({review.meterUnit})</span>
                  <strong className="billing-dir-mono meter-review-hero-value">
                    {review.verifiedNumber !== null ? formatMeterNumber(review.verifiedNumber) : '—'}
                  </strong>
                </div>
              )}

              {/* Kept directly beneath Verified reading so both stay visible above mobile keyboards */}
              {review.isPending && review.wasModified && (
                <div className="form-group">
                  <label htmlFor="checker-correction-reason" className="meter-review-field-label">
                    Correction reason <span className="badge-base badge-status-revision">Required</span>
                  </label>
                  <input
                    id="checker-correction-reason"
                    type="text"
                    enterKeyHint="done"
                    className="meter-review-input"
                    placeholder="e.g., Photo clearly reads 14671, typo in submission"
                    value={review.correctionReason}
                    onChange={(e) => review.setCorrectionReason(e.target.value)}
                    disabled={review.submitting}
                  />
                </div>
              )}
            </div>

            {review.isPending && review.isUnlinkedMeter && (
              <div
                className={`meter-review-blocker-card${review.linkedMeterId ? ' is-linked' : ''}`}
                role="region"
                aria-label="Link unlisted meter"
              >
                <div className="meter-review-blocker-head">
                  {review.linkedMeterId ? <IconCheck size={15} /> : <IconWarning size={15} />}
                  <p className="meter-review-blocker-copy">
                    {review.linkedMeterId ? (
                      <>
                        <strong>Linked to {review.effectiveMeter?.meter_code}</strong>
                        {review.effectiveMeter?.meter_label ? ` (${review.effectiveMeter.meter_label})` : ''}
                        {' — unlisted flag clears automatically on approval.'}
                      </>
                    ) : review.hubMeterOptions.length > 0 ? (
                      <>
                        <strong>
                          Unlinked meter{review.unlistedMeterNumber ? ` #${review.unlistedMeterNumber}` : ''}.
                        </strong>
                        {' Link an active meter in '}
                        {reading.hub?.hub_code || reading.hub?.name || 'this hub'}
                        {' to enable approval.'}
                      </>
                    ) : (
                      <>
                        <strong>
                          Unlinked meter{review.unlistedMeterNumber ? ` #${review.unlistedMeterNumber}` : ''}.
                        </strong>
                        {' Add it in Meter Setup first, or request revision / reject.'}
                      </>
                    )}
                  </p>
                </div>

                {review.matchedHubMeter && review.linkedMeterId !== review.matchedHubMeter.id && (
                  <button
                    type="button"
                    className="sys-btn-ghost meter-review-match-btn"
                    onClick={() => review.handleLinkMeter(review.matchedHubMeter.id)}
                    disabled={review.submitting}
                  >
                    Match found: Link to {review.matchedHubMeter.meter_code}
                    {review.matchedHubMeter.meter_label ? ` · ${review.matchedHubMeter.meter_label}` : ''}
                    {review.matchedHubMeter.default_partner?.partner_name
                      ? ` (${review.matchedHubMeter.default_partner.partner_name})`
                      : ''}
                  </button>
                )}

                {review.hubMeterOptions.length > 0 && (
                  <div className="form-group">
                    <label htmlFor="checker-link-meter" className="meter-review-field-label">
                      Link to hub meter
                    </label>
                    <div className="form-input-container">
                      <BaseDropdown
                        id="checker-link-meter"
                        value={review.linkedMeterId}
                        onChange={review.handleLinkMeter}
                        options={review.hubMeterOptions}
                        placeholder="Select active hub meter..."
                        sheetTitle="Link to Hub Meter"
                        disabled={review.submitting}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {review.isPending && review.isUnableToRead && (
              <div className="meter-review-blocker-card" role="note">
                <div className="meter-review-blocker-head">
                  <IconWarning size={15} />
                  <p className="meter-review-blocker-copy">
                    <strong>Marked Unable to Read by operator.</strong> Enter the verified reading from
                    the photo above to approve, or request revision / reject.
                  </p>
                </div>
              </div>
            )}

            {/* Compact secondary calculation summary */}
            <div className="meter-review-result" aria-label="Reading calculation summary">
              <div className="meter-review-result-head">
                <span className="meter-review-field-label">Units used</span>
                <strong
                  className={`billing-dir-mono meter-review-result-value${
                    resultIsWarning ? ' is-warning' : ''
                  }`}
                >
                  {review.isMeterReset ? (
                    'Meter reset'
                  ) : review.previewUnits !== null ? (
                    <>
                      {review.previewUnits >= 0 ? '+' : ''}
                      {formatMeterNumber(review.previewUnits)}
                      <span className="meter-review-unit-suffix">{review.meterUnit}</span>
                    </>
                  ) : (
                    '—'
                  )}
                </strong>
              </div>
              <div className="meter-review-result-trail">
                <div className="meter-review-trail-item">
                  <span className="meter-review-trail-label">Previous approved</span>
                  <span className="billing-dir-mono meter-review-trail-value">
                    {formatMeterNumber(review.effectivePrevValue)}
                  </span>
                  <span className="meter-review-trail-sub">
                    {review.priorReading?.reading_date || 'No prior record'}
                  </span>
                </div>
                <span className="meter-review-trail-arrow" aria-hidden="true">→</span>
                <div className="meter-review-trail-item">
                  <span className="meter-review-trail-label">This reading</span>
                  <span className="billing-dir-mono meter-review-trail-value">
                    {review.verifiedNumber !== null ? formatMeterNumber(review.verifiedNumber) : '—'}
                  </span>
                  <span className="meter-review-trail-sub">
                    {review.meterMultiplier !== 1
                      ? `×${review.meterMultiplier} multiplier`
                      : reading.reading_date}
                  </span>
                </div>
              </div>
            </div>

            {(review.anomalies.length > 0 ||
              review.acceptedFlags.length > 0 ||
              review.actionMode === 'accept_anomaly') && (
              <div className="meter-review-anomaly-block">
                {review.anomalies.length > 0 && (
                  <div className="meter-review-anomaly-bar">
                    <IconWarning size={15} />
                    <span className="meter-review-anomaly-text">
                      {review.anomalies.map((flag) => ANOMALY_FLAG_LABELS[flag] || flag).join(' · ')}
                    </span>
                    {review.canAcceptAnomalies && review.actionMode !== 'accept_anomaly' && (
                      <button
                        type="button"
                        className="sys-btn-ghost sys-btn-ghost--warn meter-review-accept-btn"
                        onClick={() => review.openActionMode('accept_anomaly', { clearReason: true })}
                        disabled={
                          review.submitting ||
                          (review.selfSubmitted &&
                            (!review.isMasterAdmin || (review.isPending && !review.allowSelfOverride)))
                        }
                        title={
                          review.selfSubmitted && !review.isMasterAdmin
                            ? 'Another Editor or Admin must accept anomalies on your submission'
                            : review.selfSubmitted && review.isPending && !review.allowSelfOverride
                              ? 'Turn on “Approve anyway” to accept anomalies on your own submission'
                              : 'Accept and dismiss anomalies on this reading'
                        }
                      >
                        Accept anomaly
                      </button>
                    )}
                  </div>
                )}

                {review.actionMode === 'accept_anomaly' && (
                  <ReviewReasonPanel
                    id="checker-accept-anomaly-reason"
                    label="Why is this anomaly acceptable? (required)"
                    placeholder="e.g., Meter idle over the weekend, zero usage is expected"
                    value={review.actionReason}
                    onChange={review.setActionReason}
                    confirmClass="sys-btn-ghost sys-btn-ghost--warn"
                    confirmLabel="Confirm Accept"
                    busyLabel="Saving..."
                    submitting={review.submitting}
                    onCancel={review.cancelActionMode}
                    onConfirm={review.handleAcceptAnomalies}
                    panelRef={review.reasonPanelRef}
                  />
                )}

                {review.acceptedFlags.length > 0 && (
                  <p className="meter-review-accepted-note">
                    Accepted: {review.acceptedFlags.map((f) => ANOMALY_FLAG_LABELS[f] || f).join(', ')}
                    {review.flagSource.anomalies_accept_reason
                      ? ` — “${review.flagSource.anomalies_accept_reason}”`
                      : ''}
                  </p>
                )}
              </div>
            )}

            {reading.notes && (
              <div className="meter-review-note-box">
                <span className="meter-review-field-label">Operator note</span>
                <p>{reading.notes}</p>
              </div>
            )}

            {review.isPending ? (
              <div className="meter-review-fields-group">
                {review.partnerOptions.length > 0 && (
                  <div className="form-group">
                    <label className="meter-review-field-label">Tentative partner</label>
                    <div className="form-input-container">
                      <BaseDropdown
                        value={review.approvedPartnerId}
                        onChange={review.setApprovedPartnerId}
                        options={review.partnerOptions}
                        placeholder={review.effectivePartner?.partner_name || 'Select partner'}
                        disabled={review.submitting}
                      />
                    </div>
                  </div>
                )}

                <label className="meter-review-switch-row">
                  <span className="meter-review-switch-text">
                    <span className="meter-review-switch-title">Meter replaced / reset</span>
                    <span className="meter-review-switch-hint">Ignore the previous reading</span>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    className="meter-review-switch"
                    checked={review.isMeterReset}
                    onChange={(e) => review.setIsMeterReset(e.target.checked)}
                    disabled={review.submitting}
                  />
                </label>

                {review.selfSubmitted && (
                  <div className="meter-review-self-banner" role="note">
                    <IconWarning size={16} />
                    <div className="meter-review-self-body">
                      <p className="meter-review-self-copy">
                        <strong>You submitted this reading.</strong>
                        {review.isMasterAdmin
                          ? ' A different reviewer should approve it.'
                          : ' Another Editor or Admin must approve it.'}
                      </p>
                      {review.isMasterAdmin && (
                        <label className="meter-review-switch-row meter-review-switch-row--bare">
                          <span className="meter-review-switch-text">
                            <span className="meter-review-switch-title">Approve anyway</span>
                            <span className="meter-review-switch-hint">Recorded in the audit trail</span>
                          </span>
                          <input
                            type="checkbox"
                            role="switch"
                            className="meter-review-switch meter-review-switch--warn"
                            checked={review.allowSelfOverride}
                            onChange={(e) => review.setAllowSelfOverride(e.target.checked)}
                            disabled={review.submitting}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                )}

                {(review.actionMode === 'revision_requested' || review.actionMode === 'rejected') && (
                  <ReviewReasonPanel
                    id="checker-action-reason"
                    label={
                      review.actionMode === 'revision_requested'
                        ? 'Revision note for field operator (required)'
                        : 'Rejection reason (required)'
                    }
                    placeholder={
                      review.actionMode === 'revision_requested'
                        ? 'e.g., Glare on last 2 digits — please retake photo'
                        : 'e.g., Duplicate entry for this date'
                    }
                    value={review.actionReason}
                    onChange={review.setActionReason}
                    confirmClass={
                      review.actionMode === 'rejected'
                        ? 'sys-btn-ghost sys-btn-ghost--danger'
                        : 'sys-btn-ghost sys-btn-ghost--warn'
                    }
                    confirmLabel={
                      review.actionMode === 'revision_requested'
                        ? 'Confirm Request Revision'
                        : 'Confirm Reject'
                    }
                    busyLabel="Saving..."
                    submitting={review.submitting}
                    onCancel={review.cancelActionMode}
                    onConfirm={() => review.handleDecision(review.actionMode, { advanceToNext: true })}
                    panelRef={review.reasonPanelRef}
                  />
                )}
              </div>
            ) : (
              <div className="meter-review-readonly-summary">
                <p>
                  Status: <strong>{review.statusMeta.label}</strong>
                  {reading.approved_by_name ? ` by ${reading.approved_by_name}` : ''}
                </p>
                {reading.correction_reason && (
                  <p className="meter-review-muted">Correction: {reading.correction_reason}</p>
                )}
                {reading.rejection_reason && (
                  <p className="meter-review-muted">Reason: {reading.rejection_reason}</p>
                )}

                {review.isApproved && review.isMasterAdmin && review.actionMode === 'reopen' && (
                  <ReviewReasonPanel
                    id="checker-reopen-reason"
                    label="Reason to re-open approved reading (required)"
                    placeholder="e.g., Incorrect CT multiplier applied"
                    value={review.actionReason}
                    onChange={review.setActionReason}
                    confirmClass="sys-btn-ghost sys-btn-ghost--warn"
                    confirmLabel="Confirm Re-open"
                    busyLabel="Re-opening..."
                    submitting={review.submitting}
                    onCancel={review.cancelActionMode}
                    onConfirm={review.handleReopen}
                    panelRef={review.reasonPanelRef}
                  />
                )}
              </div>
            )}
          </section>
        </div>

        {/* @stable — Locked borderless compact ALL CAPS footer (.sys-action-bar in systemButtons.css); max 1 .halo-button primary CTA */}
        <div className={`meter-review-footer sys-action-bar${review.isPending ? '' : ' meter-review-footer--readonly'}`}>
          {review.isPending ? (
            <>
              <div className="meter-review-footer-secondary">
                <button
                  type="button"
                  className="sys-btn-ghost sys-btn-ghost--danger"
                  onClick={() => review.openActionMode('rejected')}
                  disabled={review.submitting}
                >
                  Reject
                </button>
                <button
                  type="button"
                  className="sys-btn-ghost"
                  onClick={() => review.openActionMode('revision_requested')}
                  disabled={review.submitting}
                >
                  Request Revision
                </button>
              </div>
              <button
                type="button"
                className="halo-button meter-review-primary-btn"
                onClick={() => review.handleDecision('approved', { advanceToNext: true })}
                disabled={review.submitting || review.selfBlocked || review.needsMeterLink}
                title={
                  review.selfBlocked
                    ? 'Turn on “Approve anyway” to approve your own submission'
                    : review.needsMeterLink
                      ? 'Link an active hub meter above to approve'
                      : 'Approve (Ctrl+Enter)'
                }
              >
                <IconCheck size={16} />
                {review.submitting
                  ? 'Approving...'
                  : review.isUnlinkedMeter && review.linkedMeterId
                    ? review.hasNext
                      ? 'Link, Approve & Next'
                      : 'Link & Approve'
                    : review.hasNext
                      ? 'Approve & Next'
                      : 'Approve Reading'}
              </button>
            </>
          ) : (
            <div className="meter-review-footer-secondary">
              {review.isApproved && review.isMasterAdmin && review.actionMode !== 'reopen' && (
                <button
                  type="button"
                  className="sys-btn-ghost"
                  onClick={() => review.openActionMode('reopen')}
                >
                  Re-open Approved Reading
                </button>
              )}
              <button type="button" className="sys-btn-ghost" onClick={onClose}>
                Close
              </button>
            </div>
          )}
        </div>
      </div>
    </TaskModal>
  );
};

export default MeterReviewDrawer;
