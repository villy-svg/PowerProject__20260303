import React, { useState, useMemo, useEffect, useCallback } from 'react';
import ReactDOM from 'react-dom';
import { useBackButtonClose } from '../../../app/contexts/AppNavigationContext';
import StatusMsg from '../../../components/ui/StatusMsg';
import { IconRefresh, IconDownload } from '../../../components/ui/Icons';
import { useSignedMeterPhoto } from '../hooks/useSignedMeterPhoto';
import { downloadMeterPhotoAsJpg } from '../utils/meterPhotoDownload';

const ZOOM_LEVELS = [1, 1.5, 2, 3];
const ZOOM_CLASS = { 1.5: 'is-zoom-15', 2: 'is-zoom-2', 3: 'is-zoom-3' };
const ROTATE_CLASS = { 90: 'is-rot-90', 180: 'is-rot-180', 270: 'is-rot-270' };

/**
 * Left evidence pane for MeterReviewDrawer: signed meter photo display,
 * tap-to-open fullscreen lightbox, zoom/rotate/JPG-download toolbar,
 * and multi-photo selector strip.
 */
const ReviewPhotoPane = ({ reading, meter = null, partner = null }) => {
  const readingId = reading?.id ?? null;
  const [downloading, setDownloading] = useState(false);
  // Scope photo viewer controls to readingId so switching readings resets immediately without useEffect
  const [viewer, setViewer] = useState({
    readingId,
    activePhotoIdx: 0,
    zoomIdx: 0,
    rotation: 0,
    lightboxOpen: false,
  });

  const isSameReading = viewer.readingId === readingId;
  const activePhotoIdx = isSameReading ? viewer.activePhotoIdx : 0;
  const zoomIdx = isSameReading ? viewer.zoomIdx : 0;
  const rotation = isSameReading ? viewer.rotation : 0;
  const lightboxOpen = isSameReading ? viewer.lightboxOpen : false;

  const updateViewer = (updater) => {
    setViewer((prev) => {
      const base =
        prev.readingId === readingId
          ? prev
          : { readingId, activePhotoIdx: 0, zoomIdx: 0, rotation: 0, lightboxOpen: false };
      return { ...base, ...updater(base), readingId };
    });
  };

  const closeLightbox = useCallback(() => {
    setViewer((prev) => ({ ...prev, readingId, lightboxOpen: false }));
  }, [readingId]);

  useBackButtonClose(lightboxOpen, closeLightbox);

  useEffect(() => {
    if (!lightboxOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeLightbox();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [lightboxOpen, closeLightbox]);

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
  const photoAlt = `Meter ${meter?.meter_code || reading.meter?.meter_code || ''} reading on ${reading.reading_date}`;
  const photoClassName = ['meter-review-photo-img', ZOOM_CLASS[zoomLevel], ROTATE_CLASS[rotation]]
    .filter(Boolean)
    .join(' ');

  const handleDownload = useCallback(async () => {
    if (!activePhotoUrl || downloading) return;
    setDownloading(true);
    try {
      await downloadMeterPhotoAsJpg({
        url: activePhotoUrl,
        reading,
        meter,
        partner,
        photoIndex: activePhotoIdx,
      });
    } finally {
      setDownloading(false);
    }
  }, [activePhotoUrl, downloading, reading, meter, partner, activePhotoIdx]);

  const renderToolbar = (extraClass = '') => (
    <div
      className={`meter-review-photo-toolbar${extraClass ? ` ${extraClass}` : ''}`}
      role="toolbar"
      aria-label="Photo controls"
    >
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
      <span className="meter-review-toolbar-divider" aria-hidden="true" />
      <button
        type="button"
        className="sys-icon-btn sys-icon-btn--borderless sys-icon-btn--round"
        onClick={handleDownload}
        disabled={!activePhotoUrl || downloading}
        aria-label="Download meter photo as JPG"
        title="Download JPG"
      >
        <IconDownload size={15} />
      </button>
    </div>
  );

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
            <button
              type="button"
              className="meter-review-photo-trigger"
              onClick={() => updateViewer(() => ({ lightboxOpen: true }))}
              aria-label="Open meter photo fullscreen"
              title="Tap to view fullscreen"
            >
              <img src={activePhotoUrl} alt={photoAlt} className={photoClassName} />
            </button>
          ) : (
            <p className="billing-dir-empty">Photo preview unavailable in offline mode.</p>
          )}
        </div>

        {renderToolbar()}
      </div>

      {links.length > 1 && (
        <div className="sys-seg-group meter-review-thumb-strip" role="group" aria-label="Meter photos">
          {links.map((lnk, idx) => (
            <button
              key={lnk.path || idx}
              type="button"
              className={`sys-seg-btn${idx === activePhotoIdx ? ' is-active' : ''}`}
              aria-pressed={idx === activePhotoIdx}
              onClick={() =>
                updateViewer(() => ({ activePhotoIdx: idx, zoomIdx: 0, rotation: 0 }))
              }
            >
              Photo {idx + 1}
            </button>
          ))}
        </div>
      )}

      {lightboxOpen && activePhotoUrl && ReactDOM.createPortal(
        <div
          className="meter-review-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Fullscreen meter photo"
          onClick={closeLightbox}
        >
          <div className="meter-review-lightbox-head" onClick={(e) => e.stopPropagation()}>
            <span className="billing-dir-mono meter-review-lightbox-title">
              {reading.meter?.meter_code || reading.reading_date}
              {links.length > 1 ? ` · Photo ${activePhotoIdx + 1}/${links.length}` : ''}
            </span>
            <button
              type="button"
              className="sys-icon-btn sys-icon-btn--borderless sys-icon-btn--round meter-review-lightbox-close"
              onClick={closeLightbox}
              aria-label="Close fullscreen photo"
            >
              &times;
            </button>
          </div>
          <div className="meter-review-lightbox-stage">
            <img
              src={activePhotoUrl}
              alt={photoAlt}
              className={photoClassName}
              onClick={(e) => e.stopPropagation()}
            />
          </div>
          <div className="meter-review-lightbox-foot" onClick={(e) => e.stopPropagation()}>
            {renderToolbar('meter-review-photo-toolbar--static')}
          </div>
        </div>,
        document.body
      )}
    </section>
  );
};

export default ReviewPhotoPane;
