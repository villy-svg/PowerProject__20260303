import React from 'react';
import { IconCheck, IconCopy } from '../../../../components/ui/Icons';

/**
 * Step 4: Reading Saved & Share to WhatsApp with searchable caption.
 */
const CaptureDoneStep = ({
  savedResult,
  onShareWhatsapp,
  onCopyCaption,
  onNextMeter,
}) => {
  if (!savedResult) return null;

  return (
    <section className="meter-capture-card" aria-label="Reading saved and share">
      <div className="meter-capture-done-head">
        <span className="meter-capture-done-icon">
          <IconCheck size={20} />
        </span>
        <div>
          <h2 className="meter-capture-title">Reading Saved</h2>
          <p className="meter-capture-subtitle">
            Saved to PowerProject database (Pending Approval). Share to WhatsApp below.
          </p>
        </div>
      </div>

      <pre className="meter-capture-caption-box">{savedResult.caption}</pre>

      <div className="meter-capture-actions meter-capture-actions--stack">
        <button
          type="button"
          className="halo-button meter-capture-primary-btn"
          onClick={() =>
            onShareWhatsapp(
              savedResult.caption,
              savedResult.compressedFile,
              savedResult.reading?.id
            )
          }
        >
          Share to WhatsApp
        </button>

        <div className="meter-capture-actions__row">
          <button
            type="button"
            className="billing-ghost-btn"
            onClick={() => onCopyCaption(savedResult.caption)}
          >
            <IconCopy size={15} /> Copy Caption
          </button>
          <button
            type="button"
            className="billing-ghost-btn"
            onClick={onNextMeter}
          >
            Next Meter →
          </button>
        </div>
      </div>
    </section>
  );
};

export default CaptureDoneStep;
