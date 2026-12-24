import React from 'react';

/**
 * Shared inline reason panel for Request Revision, Reject, Accept Anomaly, and Re-open flows.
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
  <div className="meter-review-reason-panel" ref={panelRef}>
    <label htmlFor={id} className="meter-review-field-label">
      {label}
    </label>
    <textarea
      id={id}
      rows={2}
      className="meter-review-textarea"
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={submitting}
    />
    <div className="meter-review-reason-actions">
      <button
        type="button"
        className="billing-ghost-btn"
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
