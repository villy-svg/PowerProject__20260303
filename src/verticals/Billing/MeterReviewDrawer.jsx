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
      hideHeader
      className="meter-review-modal"
    >
      {/* Unified single header (neutral Sentence-case title + queue nav + close) */}
      <header className="task-modal-header">
        <h2>Review meter reading</h2>
        <div className="meter-review-header-right">
          {queue.length > 1 && review.currentQueueIndex !== -1 && (
            <>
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
              <span className="meter-review-header-divider" aria-hidden="true" />
            </>
          )}
          <button
            type="button"
            className="close-modal-btn"
            onClick={onClose}
            aria-label="Close Modal"
          >
            &times;
          </button>
        </div>
      </header>

      <div className="meter-review-shell">
        <div className="meter-review-grid">
          <ReviewPhotoPane
            reading={reading}
            meter={review.effectiveMeter}
            partner={review.effectivePartner}
          />

          {/* RIGHT: rail-aligned context strip, primary verification chips, then flat hairline rows */}
          <section className="meter-review-form-pane" aria-label="Reading verification form">
            {/* Context strip: canonical hub badge, meter label, date, status & WhatsApp indicator */}
            <div className="meter-review-meta-strip">
              <div className="meter-review-meta-text">
                <span className="hub-badge">{reading.hub?.hub_code || reading.hub?.name || 'Hub'}</span>
                {review.effectiveMeter?.meter_label && (
                  <span className="meter-review-muted">{review.effectiveMeter.meter_label}</span>
                )}
                <span className="meter-review-dot" aria-hidden="true" />
                <span className="meter-review-muted">{reading.reading_date}</span>
                <ReadingStatusBadge status={reading.status} />
                {reading.shared_to_whatsapp_at && (
                  <span className="meter-review-wa-tag">Shared on WhatsApp</span>
                )}
              </div>
            </div>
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

            {/* Top Part (Option 1): uniform 2-col summary chips + crisp-bordered editable reading chip */}
            <div className="meter-review-verify-card" aria-label="Primary reading verification">
              <div className="sys-chip-grid">
                <div className="sys-chip">
                  <span className="sys-field-label">Meter #</span>
                  <strong
                    className={`sys-field-value${
                      review.isUnlinkedMeter && !review.linkedMeterId ? ' sys-field-value--warning' : ''
                    }`}
                  >
                    {review.effectiveMeter?.serial_number ||
                      review.effectiveMeter?.meter_code ||
                      (review.unlistedMeterNumber ? `UNLISTED (#${review.unlistedMeterNumber})` : 'UNLISTED')}
                  </strong>
                  {review.effectiveMeter?.serial_number &&
                    review.effectiveMeter?.meter_code &&
                    review.effectiveMeter.serial_number !== review.effectiveMeter.meter_code && (
                      <span className="sys-field-sub">{review.effectiveMeter.meter_code}</span>
                    )}
                </div>
                <div className="sys-chip">
                  <span className="sys-field-label">Operator</span>
                  <span className="sys-field-value meter-review-submitter">
                    {reading.submitted_by_name || '—'}
                  </span>
                </div>
              </div>

              {review.isPending ? (
                <div className="sys-chip sys-chip--editable">
                  <label htmlFor="checker-approved-reading" className="sys-field-label">
                    Verified reading ({review.meterUnit})
                  </label>
                  <input
                    id="checker-approved-reading"
                    type="number"
                    inputMode="decimal"
                    enterKeyHint="done"
                    step="any"
                    min="0"
                    className="sys-chip-input"
                    value={review.approvedReadingInput}
                    onChange={(e) => review.setApprovedReadingInput(e.target.value)}
                    disabled={review.submitting || review.needsMeterLink}
                  />
                </div>
              ) : (
                <div className="sys-chip">
                  <span className="sys-field-label">Verified reading ({review.meterUnit})</span>
                  <strong className="sys-field-value">
                    {review.verifiedNumber !== null ? formatMeterNumber(review.verifiedNumber) : '—'}
                  </strong>
                </div>
              )}

              {/* Kept directly beneath Verified reading so both stay visible above mobile keyboards */}
              {review.isPending && review.wasModified && (
                <div className="sys-chip sys-chip--editable">
                  <label htmlFor="checker-correction-reason" className="sys-field-label">
                    Correction reason <span className="badge-base badge-warning">Required</span>
                  </label>
                  <input
                    id="checker-correction-reason"
                    type="text"
                    enterKeyHint="done"
                    className="sys-chip-input"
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
                  <div className="sys-chip sys-chip--editable">
                    <label htmlFor="checker-link-meter" className="sys-field-label">
                      Link to hub meter
                    </label>
                    <BaseDropdown
                      id="checker-link-meter"
                      value={review.linkedMeterId}
                      onChange={review.handleLinkMeter}
                      options={review.hubMeterOptions}
                      placeholder="Select active hub meter..."
                      sheetTitle="Link to hub meter"
                      disabled={review.submitting}
                    />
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

            {/* Bottom Part (Option 2): calm flat hairline rows aligned on the exact same 12px inner rail */}
            <div className="sys-flat-list">
              <div
                className="sys-flat-row sys-flat-row--first sys-flat-row--stack"
                aria-label="Reading calculation summary"
              >
                <div className="sys-flat-row__head">
                  <span className="sys-field-label">Units used</span>
                  <strong
                    className={`sys-field-value${resultIsWarning ? ' sys-field-value--warning' : ''}`}
                  >
                    {review.isMeterReset
                      ? 'Meter reset'
                      : review.previewUnits !== null
                        ? `${review.previewUnits >= 0 ? '+' : ''}${formatMeterNumber(review.previewUnits)} ${review.meterUnit}`
                        : '—'}
                  </strong>
                </div>
                <span className="sys-field-sub">
                  {formatMeterNumber(review.effectivePrevValue)} (
                  {review.priorReading?.reading_date || 'No prior record'}) →{' '}
                  {review.verifiedNumber !== null ? formatMeterNumber(review.verifiedNumber) : '—'} (
                  {review.meterMultiplier !== 1
                    ? `×${review.meterMultiplier} multiplier`
                    : reading.reading_date}
                  )
                </span>
              </div>

              {review.isPending && review.partnerOptions.length > 0 && (
                <div className="sys-flat-row">
                  <span className="sys-field-label">Tentative partner</span>
                  <div className="sys-flat-row__control">
                    <BaseDropdown
                      value={review.approvedPartnerId}
                      onChange={review.setApprovedPartnerId}
                      options={review.partnerOptions}
                      placeholder={review.effectivePartner?.partner_name || 'Select partner'}
                      sheetTitle="Tentative partner"
                      disabled={review.submitting}
                    />
                  </div>
                </div>
              )}

              {review.isPending && (
                <label className="sys-flat-row sys-flat-row--clickable">
                  <span className="sys-flat-row__text">
                    <span className="sys-field-value">Meter replaced / reset</span>
                    <span className="sys-field-sub">Ignore the previous reading</span>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    className="sys-switch"
                    checked={review.isMeterReset}
                    onChange={(e) => review.setIsMeterReset(e.target.checked)}
                    disabled={review.submitting}
                  />
                </label>
              )}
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
                    confirmLabel="Accept anomaly"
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
                <span className="sys-field-label">Operator note</span>
                <p className="sys-field-value">{reading.notes}</p>
              </div>
            )}

            {review.isPending ? (
              (review.selfSubmitted ||
                review.actionMode === 'revision_requested' ||
                review.actionMode === 'rejected') && (
                <div className="meter-review-fields-group">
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
                          <label className="sys-flat-row sys-flat-row--bare sys-flat-row--clickable">
                            <span className="sys-flat-row__text">
                              <span className="sys-field-value">Approve anyway</span>
                              <span className="sys-field-sub">Recorded in the audit trail</span>
                            </span>
                            <input
                              type="checkbox"
                              role="switch"
                              className="sys-switch sys-switch--warn"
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
                          ? 'sys-btn-danger'
                          : 'sys-btn-ghost sys-btn-ghost--warn'
                      }
                      confirmLabel={
                        review.actionMode === 'revision_requested'
                          ? 'Request revision'
                          : 'Reject reading'
                      }
                      busyLabel="Saving..."
                      submitting={review.submitting}
                      onCancel={review.cancelActionMode}
                      onConfirm={() => review.handleDecision(review.actionMode, { advanceToNext: true })}
                      panelRef={review.reasonPanelRef}
                    />
                  )}
                </div>
              )
            ) : (
              <div className="meter-review-readonly-summary">
                {reading.approved_by_name && (
                  <p className="sys-field-sub">
                    {review.statusMeta.label} by <strong className="sys-field-value">{reading.approved_by_name}</strong>
                  </p>
                )}
                {reading.correction_reason && (
                  <p className="meter-review-muted">Correction: {reading.correction_reason}</p>
                )}
                {reading.rejection_reason && (
                  <p className="meter-review-muted">Reason: {reading.rejection_reason}</p>
                )}

                {review.isApproved && review.isMasterAdmin && review.actionMode !== 'reopen' && (
                  <button
                    type="button"
                    className="sys-inline-action"
                    onClick={() => review.openActionMode('reopen')}
                  >
                    Re-open approved reading
                  </button>
                )}

                {review.isApproved && review.isMasterAdmin && review.actionMode === 'reopen' && (
                  <ReviewReasonPanel
                    id="checker-reopen-reason"
                    label="Reason to re-open approved reading (required)"
                    placeholder="e.g., Incorrect CT multiplier applied"
                    value={review.actionReason}
                    onChange={review.setActionReason}
                    confirmClass="sys-btn-ghost sys-btn-ghost--warn"
                    confirmLabel="Re-open"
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

        {/* Canonical borderless equidistant footer (§16 Pattern 1) — omitted in read-only mode (header × closes) */}
        {review.isPending && (
          <div className="sys-modal-footer sys-modal-footer--equal sys-action-bar meter-review-footer">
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
              Revise
            </button>
            <button
              type="button"
              className="halo-button"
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
              {review.submitting
                ? 'Approving...'
                : review.isUnlinkedMeter && review.linkedMeterId
                  ? 'Link & approve'
                  : 'Approve'}
            </button>
          </div>
        )}
      </div>
    </TaskModal>
  );
};

export default MeterReviewDrawer;
