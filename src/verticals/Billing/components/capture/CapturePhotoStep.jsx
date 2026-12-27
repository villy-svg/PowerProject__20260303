import React, { useRef } from 'react';
import {
  IconCamera,
  IconWarning,
  IconArrowLeft,
  IconUpload,
} from '../../../../components/ui/Icons';

/**
 * Step 2: Capture Meter Photo (rear camera primary + gallery fallback).
 */
const CapturePhotoStep = ({
  meterDisplayNumber = '—',
  isUnlistedMode = false,
  selectedMeter = null,
  replacePendingId = null,
  readingDate = '',
  onBack,
  onPhotoSelected,
}) => {
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);
  const partnerName =
    selectedMeter?.default_partner?.partner_name ||
    selectedMeter?.default_partner?.partner_code ||
    'Select on next step';

  return (
    <section className="meter-capture-card" aria-label="Capture meter photo">
      <div className="meter-capture-step-head">
        <button
          type="button"
          className="meter-capture-back-btn"
          onClick={onBack}
        >
          <IconArrowLeft size={16} /> Back to Meters
        </button>
        <span className="meter-capture-step-pill">Step 1 of 2 · Photo</span>
      </div>

      <div className="meter-capture-summary-strip">
        <div>
          <span className="meter-capture-field-label">Meter Number</span>
          <strong className="meter-capture-summary-val">{meterDisplayNumber}</strong>
        </div>
        {!isUnlistedMode && selectedMeter && (
          <div>
            <span className="meter-capture-field-label">Partner</span>
            <strong className="meter-capture-summary-val">{partnerName}</strong>
          </div>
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
          className="halo-button meter-capture-photo-btn"
          onClick={() => cameraInputRef.current?.click()}
        >
          <IconCamera size={17} /> Take Photo
        </button>
        <button
          type="button"
          className="billing-ghost-btn meter-capture-photo-btn"
          onClick={() => galleryInputRef.current?.click()}
        >
          <IconUpload size={17} /> Gallery
        </button>
      </div>
    </section>
  );
};

export default CapturePhotoStep;
