import React, { useRef } from 'react';
import {
  IconCamera,
  IconWarning,
  IconArrowLeft,
  IconUpload,
} from '../../../../components/ui/Icons';
import { formatMeterNumber } from '../../../../services/billing/billingMeterReadingsService';

/**
 * Step 2: Capture Meter Photo (rear camera primary + gallery fallback).
 */
const CapturePhotoStep = ({
  meterDisplayNumber = '—',
  isUnlistedMode = false,
  selectedMeter = null,
  prevInfo = null,
  replacePendingId = null,
  readingDate = '',
  onBack,
  onPhotoSelected,
}) => {
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  return (
    <section className="meter-capture-card" aria-label="Capture meter photo">
      <div className="meter-capture-step-head">
        <button
          type="button"
          className="billing-ghost-btn billing-ghost-btn--sm"
          onClick={onBack}
        >
          <IconArrowLeft size={15} /> Back to Meters
        </button>
        <span className="meter-capture-step-pill">Step 1 of 2 · Photo</span>
      </div>

      <div className="meter-capture-summary-strip">
        <div>
          <span className="meter-capture-field-label">Meter Number</span>
          <strong className="meter-capture-summary-val">{meterDisplayNumber}</strong>
        </div>
        {!isUnlistedMode && selectedMeter && (
          <>
            <div>
              <span className="meter-capture-field-label">Partner</span>
              <strong className="meter-capture-summary-val">
                {selectedMeter.default_partner?.partner_code || 'Select on next step'}
              </strong>
            </div>
            <div>
              <span className="meter-capture-field-label">Expected Unit</span>
              <strong className="meter-capture-summary-val">{selectedMeter.unit || 'kWh'}</strong>
            </div>
            <div>
              <span className="meter-capture-field-label">Previous Reading</span>
              <strong className="meter-capture-summary-val">
                {prevInfo
                  ? `${formatMeterNumber(prevInfo.value)} ${selectedMeter.unit || 'kWh'}`
                  : 'First reading'}
              </strong>
            </div>
          </>
        )}
      </div>

      {replacePendingId && (
        <div className="meter-capture-banner meter-capture-banner--warning">
          <IconWarning size={16} />
          <span>
            A pending reading already exists for this meter on {readingDate}. Submitting will replace it.
          </span>
        </div>
      )}

      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="billing-hidden-file-input"
        aria-label="Take meter photo with camera"
        onChange={(e) => {
          onPhotoSelected(e.target.files?.[0], 'camera');
          e.target.value = '';
        }}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        className="billing-hidden-file-input"
        aria-label="Upload meter photo from gallery"
        onChange={(e) => {
          onPhotoSelected(e.target.files?.[0], 'gallery');
          e.target.value = '';
        }}
      />

      <div className="meter-capture-photo-cta">
        <button
          type="button"
          className="halo-button meter-capture-primary-btn meter-capture-camera-btn"
          onClick={() => cameraInputRef.current?.click()}
        >
          <IconCamera size={20} /> Take Meter Photo
        </button>
        <button
          type="button"
          className="billing-ghost-btn"
          onClick={() => galleryInputRef.current?.click()}
        >
          <IconUpload size={16} /> Choose from Gallery
        </button>
      </div>
    </section>
  );
};

export default CapturePhotoStep;
