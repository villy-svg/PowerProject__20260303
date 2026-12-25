import React from 'react';
import StatusMsg from '../../../../components/ui/StatusMsg';
import { IconWarning, IconArrowLeft } from '../../../../components/ui/Icons';
import { formatMeterNumber } from '../../../../services/billing/billingMeterReadingsService';

/**
 * Step 3: Pre-Filled Review & Reading Entry form.
 */
const CaptureReviewForm = ({
  confirmedHub,
  meterDisplayNumber = '—',
  isUnlistedMode = false,
  selectedMeter = null,
  prevInfo = null,
  photoPreviewUrl = '',
  unlistedMeterNumber = '',
  readingInput = '',
  partnerId = '',
  partners = [],
  isMeterReset = false,
  unableToRead = false,
  notes = '',
  sanity = { unitsConsumed: null, anomalyFlags: [], warnings: [] },
  formError = '',
  submitting = false,
  onRetakePhoto,
  onPatchSession,
  onSubmit,
}) => (
  <form
    className="meter-capture-card billing-form-reset"
    onSubmit={onSubmit}
    aria-label="Review and submit reading"
  >
    <div className="meter-capture-step-head">
      <button
        type="button"
        className="billing-ghost-btn billing-ghost-btn--sm"
        onClick={onRetakePhoto}
      >
        <IconArrowLeft size={15} /> Retake Photo
      </button>
      <span className="meter-capture-step-pill">Step 2 of 2 · Confirm & Submit</span>
    </div>

    {photoPreviewUrl && (
      <div className="meter-capture-photo-preview">
        <img src={photoPreviewUrl} alt={`Meter ${meterDisplayNumber}`} />
      </div>
    )}

    <div className="meter-capture-summary-strip">
      <div>
        <span className="meter-capture-field-label">Hub</span>
        <strong className="meter-capture-summary-val">{confirmedHub?.hub_code}</strong>
      </div>
      {!isUnlistedMode && selectedMeter && (
        <>
          <div>
            <span className="meter-capture-field-label">Meter #</span>
            <strong className="meter-capture-summary-val">{meterDisplayNumber}</strong>
          </div>
          <div>
            <span className="meter-capture-field-label">Prev Reading</span>
            <strong className="meter-capture-summary-val">
              {prevInfo ? `${formatMeterNumber(prevInfo.value)}` : 'First'}
            </strong>
          </div>
          <div>
            <span className="meter-capture-field-label">CT Factor</span>
            <strong className="meter-capture-summary-val">×{selectedMeter.multiplier || 1}</strong>
          </div>
        </>
      )}
    </div>

    {isUnlistedMode && (
      <div className="form-group">
        <label htmlFor="unlisted-meter-number">Meter Number (on physical meter)</label>
        <input
          id="unlisted-meter-number"
          type="text"
          className="meter-capture-input"
          value={unlistedMeterNumber}
          onChange={(e) => onPatchSession({ unlistedMeterNumber: e.target.value })}
          placeholder="e.g. 24086908"
          required
        />
      </div>
    )}

    {!unableToRead && (
      <div className="form-group">
        <div className="meter-capture-label-row">
          <label htmlFor="capture-reading-value">
            Current Reading ({selectedMeter?.unit || 'kWh'} only)
          </label>
          {sanity.unitsConsumed !== null && (
            <span className="meter-capture-units-preview">
              Units:{' '}
              {sanity.unitsConsumed >= 0
                ? `+${formatMeterNumber(sanity.unitsConsumed)}`
                : formatMeterNumber(sanity.unitsConsumed)}{' '}
              {selectedMeter?.unit || 'kWh'}
            </span>
          )}
        </div>
        <input
          id="capture-reading-value"
          type="text"
          inputMode="decimal"
          className="meter-capture-input meter-capture-input--reading"
          value={readingInput}
          onChange={(e) => onPatchSession({ readingInput: e.target.value })}
          placeholder={prevInfo ? `Previous: ${prevInfo.value}` : 'Enter reading'}
          required={!isUnlistedMode}
          autoFocus
        />
      </div>
    )}

    {sanity.warnings.map((w) => (
      <div
        key={w.code}
        className={`meter-capture-banner meter-capture-banner--${w.severity}`}
      >
        <IconWarning size={16} />
        <span>{w.message}</span>
      </div>
    ))}

    <div className="form-group">
      <label htmlFor="capture-partner-select">
        Partner {selectedMeter?.default_tentative_partner_id ? '(Pre-filled — change only if needed)' : ''}
      </label>
      <select
        id="capture-partner-select"
        className="master-dropdown"
        value={partnerId}
        onChange={(e) => onPatchSession({ partnerId: e.target.value })}
        required={!isUnlistedMode}
      >
        <option value="">Select partner…</option>
        {partners.map((p) => (
          <option key={p.id} value={p.id}>
            {p.partner_code} — {p.partner_name}
          </option>
        ))}
      </select>
    </div>

    {!isUnlistedMode && (
      <div className="meter-capture-toggles">
        <label className="meter-capture-checkbox">
          <input
            type="checkbox"
            checked={isMeterReset}
            disabled={unableToRead}
            onChange={(e) => onPatchSession({ isMeterReset: e.target.checked })}
          />
          <span>Meter Replaced / Reset</span>
        </label>

        <label className="meter-capture-checkbox">
          <input
            type="checkbox"
            checked={unableToRead}
            onChange={(e) => {
              const checked = e.target.checked;
              onPatchSession(
                checked
                  ? { unableToRead: true, isMeterReset: false, readingInput: '' }
                  : { unableToRead: false }
              );
            }}
          />
          <span>Unable to Read / Faulty</span>
        </label>
      </div>
    )}

    <div className="form-group">
      <label htmlFor="capture-notes">
        Notes {unableToRead || isMeterReset ? '(Required)' : '(Optional)'}
      </label>
      <input
        id="capture-notes"
        type="text"
        className="meter-capture-input"
        value={notes}
        onChange={(e) => onPatchSession({ notes: e.target.value })}
        placeholder={
          unableToRead
            ? 'e.g. Blank display / locked room'
            : isMeterReset
              ? 'e.g. Replaced meter on 15th'
              : 'Any remarks for finance…'
        }
        required={unableToRead || isMeterReset}
      />
    </div>

    {formError && <StatusMsg msg={{ type: 'error', text: formError }} />}

    <div className="meter-capture-actions">
      <button
        type="submit"
        className="halo-button meter-capture-primary-btn"
        disabled={submitting}
      >
        {submitting ? 'Saving Reading…' : 'Submit Reading'}
      </button>
    </div>
  </form>
);

export default CaptureReviewForm;
