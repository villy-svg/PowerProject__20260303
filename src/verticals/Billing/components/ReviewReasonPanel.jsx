import React from 'react';

/**
 * Shared inline reason panel for Request Revision, Reject, Accept Anomaly, and Re-open flows.
 * Composes canonical systemSheets.css .sys-chip--editable + .sys-chip-textarea (single-border).
 */
const ReviewReasonPanel = ({
  id,
  label,
  placeholder,
  value = '',
  onChange,
  confirmClass,
  confirmLabel,
  busyLabel,
  submitting = false,
  onCancel,
  onConfirm,
  panelRef = null,
}) => (
  <div className="sys-chip sys-chip--editable meter-review-reason-panel" ref={panelRef}>
    <label htmlFor={id} className="sys-field-label">
      {label}
    </label>
    <textarea
      id={id}
      rows={2}
      className="sys-chip-textarea"
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={submitting}
    />
    <div className="meter-review-reason-actions">
      <button
        type="button"
        className="sys-btn-ghost"
        onClick={onCancel}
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

export default ReviewReasonPanel;
