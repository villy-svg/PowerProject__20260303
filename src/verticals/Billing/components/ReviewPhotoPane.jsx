import React, { useState, useMemo } from 'react';
import StatusMsg from '../../../components/ui/StatusMsg';
import { IconRefresh } from '../../../components/ui/Icons';
import { formatReadingTimestamp } from '../../../services/billing/billingMeterReadingsService';
import { useSignedMeterPhoto } from '../hooks/useSignedMeterPhoto';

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
 * Left evidence pane for MeterReviewDrawer: signed meter photo display,
 * zoom/rotate toolbar, multi-photo selector strip, and submitter attribution.
 */
const ReviewPhotoPane = ({ reading }) => {
  const readingId = reading?.id ?? null;
  // Scope photo viewer controls to readingId so switching readings resets immediately without useEffect
  const [viewer, setViewer] = useState({
    readingId,
    activePhotoIdx: 0,
    zoomIdx: 0,
    rotation: 0,
  });

  const isSameReading = viewer.readingId === readingId;
  const activePhotoIdx = isSameReading ? viewer.activePhotoIdx : 0;
  const zoomIdx = isSameReading ? viewer.zoomIdx : 0;
  const rotation = isSameReading ? viewer.rotation : 0;

  const updateViewer = (updater) => {
    setViewer((prev) => {
      const base =
        prev.readingId === readingId
          ? prev
          : { readingId, activePhotoIdx: 0, zoomIdx: 0, rotation: 0 };
      return { ...base, ...updater(base), readingId };
    });
  };

  const links = useMemo(
    () => (Array.isArray(reading?.links) ? reading.links : []),
    [reading]
  );

  const activeLink = links[activePhotoIdx] || null;
  const {
    url: activePhotoUrl,
    loading: photoLoading,
    error: photoError,
  } = useSignedMeterPhoto(activeLink, readingId ? `${readingId}-${activePhotoIdx}` : '');

  const zoomLevel = ZOOM_LEVELS[zoomIdx] || 1;

  return (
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
            className="sys-icon-btn sys-icon-btn--borderless sys-icon-btn--round"
            onClick={() => updateViewer((v) => ({ zoomIdx: Math.max(0, v.zoomIdx - 1) }))}
            disabled={zoomIdx === 0}
            aria-label="Zoom out photo"
          >
            −
          </button>
          <span className="meter-review-zoom-label">{Math.round(zoomLevel * 100)}%</span>
          <button
            type="button"
            className="sys-icon-btn sys-icon-btn--borderless sys-icon-btn--round"
            onClick={() =>
              updateViewer((v) => ({ zoomIdx: Math.min(ZOOM_LEVELS.length - 1, v.zoomIdx + 1) }))
            }
            disabled={zoomIdx === ZOOM_LEVELS.length - 1}
            aria-label="Zoom in photo"
          >
            +
          </button>
          <span className="meter-review-toolbar-divider" aria-hidden="true" />
          <button
            type="button"
            className="sys-icon-btn sys-icon-btn--borderless sys-icon-btn--round"
            onClick={() => updateViewer((v) => ({ rotation: (v.rotation + 90) % 360 }))}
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
              onClick={() =>
                updateViewer(() => ({ activePhotoIdx: idx, zoomIdx: 0, rotation: 0 }))
              }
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
  );
};

export default ReviewPhotoPane;
