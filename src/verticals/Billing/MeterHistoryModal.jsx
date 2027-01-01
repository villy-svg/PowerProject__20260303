// @stable
import React, { useState, useEffect, useRef } from 'react';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import TaskModal from '../../components/modals/TaskModal';
import StatusMsg from '../../components/ui/StatusMsg';
import { IconRefresh, IconDownload } from '../../components/ui/Icons';
import MappedMachinesBadges from './components/MappedMachinesBadges';
import ReadingStatusBadge from './components/ReadingStatusBadge';
import { useSignedMeterPhoto } from './hooks/useSignedMeterPhoto';
import { downloadMeterPhotoAsJpg } from './utils/meterPhotoDownload';
import {
  billingMeterReadingsService,
  formatMeterNumber,
  formatReadingTimestamp,
  getEffectiveReadingValue,
  getEffectivePartner,
  hasAnomalies,
} from '../../services/billing/billingMeterReadingsService';

const STATUS_DOT_TONE = {
  approved: 'success',
  pending_approval: 'warning',
  revision_requested: 'warning',
  rejected: 'danger',
};

const formatShortDate = (isoDate = '') => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!m) return isoDate || '—';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
};

/**
 * MeterHistoryModal (Sub-Runbook 1E Deep Layer)
 *
 * Opens via shared TaskModal when clicking any meter across By Hub, By Partner,
 * or All Readings Ledger. Displays meter profile, chronological value timeline
 * (compact 4-col table on phone with tap-to-open detail card; full table on desktop),
 * lazy signed-URL photo viewer (Hot & Cold storage compatible), and collapsible audit trail.
 */
const MeterHistoryModal = ({
  meter,
  isMasterAdmin = false,
  canReview = false,
  onClose,
  onRecalculated = null,
  onReviewReading = null,
}) => {
  const { isMobile } = useLayoutShell();
  const [history, setHistory] = useState([]);
  const [events, setEvents] = useState([]);
  const [auditOpen, setAuditOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [activePhoto, setActivePhoto] = useState(null);
  const [downloadingPhoto, setDownloadingPhoto] = useState(false);
  const [expandedRejectedIds, setExpandedRejectedIds] = useState(() => new Set());
  const [selectedRow, setSelectedRow] = useState(null);
  const detailCardRef = useRef(null);

  const selectedPhotoLink =
    activePhoto?.link ||
    (Array.isArray(selectedRow?.links) && selectedRow.links.length > 0 ? selectedRow.links[0] : null);
  const selectedPhotoKey = activePhoto?.key || (selectedRow ? `${selectedRow.id}-0` : '');

  const {
    url: photoUrl,
    loading: photoLoading,
    error: photoError,
  } = useSignedMeterPhoto(selectedPhotoLink, selectedPhotoKey);

  useEffect(() => {
    if (!meter?.id) return;
    let cancelled = false;
    setError('');
    setInfoMsg('');
    setActivePhoto(null);
    setSelectedRow(null);
    setExpandedRejectedIds(new Set());
    setAuditOpen(false);
    setEvents([]);

    const load = async () => {
      setLoading(true);
      try {
        // Render readings immediately on Query #1 completion; load audit events in the background
        // so mobile users aren't blocked waiting for a 2nd sequential network round-trip.
        const rows = await billingMeterReadingsService.listMeterHistory(meter.id);
        if (cancelled) return;
        setHistory(rows);
        setLoading(false);

        if (rows.length > 0) {
          billingMeterReadingsService
            .listReadingEvents(rows.map((r) => r.id))
            .then((evRows) => {
              if (!cancelled) setEvents(evRows);
            })
            .catch(() => {
              // Non-fatal: readings timeline is already displayed
            });
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Unable to load meter history');
          setLoading(false);
        }
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [meter]);

  const handleOpenPhoto = (reading, link, photoIndex = 0) => {
    setSelectedRow(null);
    setActivePhoto({
      link,
      reading,
      photoIndex,
      key: `${reading.id}-${photoIndex}`,
      caption: `${meter.meter_code} · ${reading.reading_date} (${link.tier === 'cold' ? 'Cold Archive' : 'Hot Storage'})`,
    });
  };

  const handleDownloadActivePhoto = async (readingRow, photoIndex = 0) => {
    if (!photoUrl || downloadingPhoto) return;
    setDownloadingPhoto(true);
    try {
      await downloadMeterPhotoAsJpg({
        url: photoUrl,
        reading: readingRow,
        meter,
        photoIndex,
      });
    } finally {
      setDownloadingPhoto(false);
    }
  };

  // Mobile 2-tap progressive disclosure: collapsed rejected rows expand on 1st tap and open the
  // detail card on 2nd tap; normal rows open the detail card directly on tap.
  const handleMobileRowTap = (row) => {
    if (row.status === 'rejected' && !expandedRejectedIds.has(row.id)) {
      setExpandedRejectedIds((prev) => {
        const next = new Set(prev);
        next.add(row.id);
        return next;
      });
      return;
    }
    setActivePhoto(null);
    setSelectedRow(row);
  };

  const handleRecalculate = async () => {
    if (!meter?.id || recalculating) return;
    setError('');
    setInfoMsg('');
    setRecalculating(true);
    try {
      const { updatedCount } = await billingMeterReadingsService.recalculateMeterChain([meter.id]);
      if (updatedCount > 0) {
        const rows = await billingMeterReadingsService.listMeterHistory(meter.id);
        setHistory(rows);
        onRecalculated?.();
      }
      setInfoMsg(
        updatedCount > 0
          ? `Recalculated ${updatedCount} reading${updatedCount === 1 ? '' : 's'} for ${meter.meter_code}.`
          : 'All readings are already up to date.'
      );
    } catch (err) {
      setError(err.message || 'Unable to recalculate meter readings');
    } finally {
      setRecalculating(false);
    }
  };

  useEffect(() => {
    if (selectedRow) {
      detailCardRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  }, [selectedRow]);

  const displayError = error || photoError;
  const selectedCanReview = Boolean(
    selectedRow &&
      canReview &&
      onReviewReading &&
      (selectedRow.status === 'pending_approval' ||
        (selectedRow.status === 'approved' && hasAnomalies(selectedRow)))
  );
  const selectedCanReopen = Boolean(
    selectedRow && !selectedCanReview && isMasterAdmin && onReviewReading && selectedRow.status === 'approved'
  );

  return (
    <TaskModal
      isOpen={Boolean(meter)}
      onClose={onClose}
      title={meter ? `Meter History — ${meter.meter_code}` : 'Meter History'}
      ariaLabel="Meter History"
      hideHeader
      className="large-modal"
    >
      <div className="vertical-task-form">
        {meter && (
          <header className="meter-history-head">
            <div className="meter-history-head-info">
              <span className="billing-context-label">
                {meter.hub?.hub_code || meter.hub?.name || 'Hub'}
              </span>
              <span className="billing-dir-muted" aria-hidden="true">·</span>
              <span className="billing-dir-mono meter-history-context-code">
                {meter.meter_code}
              </span>
              {meter.meter_label && <span className="badge-base">{meter.meter_label}</span>}
              <MappedMachinesBadges meter={meter} inline />
            </div>
            <div className="meter-history-head-right">
              <span className="billing-dir-mono meter-history-context-unit">
                {meter.unit || 'kWh'} ×{meter.multiplier ?? 1}
              </span>
              <button
                type="button"
                className="close-modal-btn"
                onClick={onClose}
                aria-label="Close Meter History"
              >
                &times;
              </button>
            </div>
          </header>
        )}

        <div className="modal-content-area billing-modal-body">

          {displayError && (
            <div role="alert">
              <StatusMsg msg={{ type: 'error', text: displayError }} />
            </div>
          )}

          {infoMsg && (
            <div role="status">
              <StatusMsg msg={{ type: 'success', text: infoMsg }} />
            </div>
          )}

          {activePhoto && (photoLoading || photoUrl) && (
            <div className="meter-photo-lightbox">
              <div className="u-flex-between">
                <span className="billing-dir-muted">{activePhoto.caption}</span>
                <div className="u-flex-center-gap-8">
                  {photoUrl && (
                    <button
                      type="button"
                      className="sys-btn-ghost billing-dir-row-btn"
                      onClick={() =>
                        handleDownloadActivePhoto(activePhoto.reading, activePhoto.photoIndex || 0)
                      }
                      disabled={downloadingPhoto}
                      aria-label="Download meter photo as JPG"
                    >
                      <IconDownload size={14} />
                      {downloadingPhoto ? 'Downloading...' : 'Download JPG'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="sys-btn-ghost billing-dir-row-btn"
                    onClick={() => setActivePhoto(null)}
                  >
                    Close photo
                  </button>
                </div>
              </div>
              {photoLoading ? (
                <p className="billing-dir-empty">Loading signed photo...</p>
              ) : (
                <img
                  src={photoUrl}
                  alt={activePhoto.caption}
                  className="meter-photo-lightbox-img"
                />
              )}
            </div>
          )}

          {selectedRow && (
            <div ref={detailCardRef} className="meter-photo-lightbox" role="region" aria-label="Reading detail card">
              <div className="u-flex-between">
                <div className="u-flex-center-gap-8">
                  <span className="billing-dir-mono">{selectedRow.reading_date}</span>
                  <ReadingStatusBadge status={selectedRow.status} />
                </div>
                <button
                  type="button"
                  className="sys-btn-ghost billing-dir-row-btn"
                  onClick={() => setSelectedRow(null)}
                >
                  Close
                </button>
              </div>
              <div className="meter-history-detail-meta">
                <span className="billing-dir-mono">
                  {formatMeterNumber(selectedRow.previous_reading)} →{' '}
                  {formatMeterNumber(getEffectiveReadingValue(selectedRow))}
                </span>
                {selectedRow.units_consumed !== null && selectedRow.units_consumed !== undefined && (
                  <strong className="meter-nav-units">
                    {formatMeterNumber(selectedRow.units_consumed)} {meter?.unit || 'kWh'}
                  </strong>
                )}
              </div>
              {getEffectivePartner(selectedRow)?.partner_name && (
                <span className="billing-dir-muted">
                  {getEffectivePartner(selectedRow).partner_name}
                </span>
              )}
              {(selectedRow.rejection_reason || selectedRow.correction_reason) && (
                <p className="billing-dir-muted meter-history-detail-note">
                  {selectedRow.rejection_reason || selectedRow.correction_reason}
                </p>
              )}
              {selectedPhotoLink && (
                photoLoading ? (
                  <p className="billing-dir-empty">Loading photo...</p>
                ) : photoUrl ? (
                  <img
                    src={photoUrl}
                    alt={`${meter?.meter_code || 'Meter'} ${selectedRow.reading_date}`}
                    className="meter-photo-lightbox-img"
                  />
                ) : null
              )}
              {(selectedCanReview || selectedCanReopen || (selectedPhotoLink && photoUrl)) && (
                <div className="meter-history-detail-actions">
                  {selectedPhotoLink && photoUrl && (
                    <button
                      type="button"
                      className="sys-btn-ghost billing-dir-row-btn"
                      onClick={() => handleDownloadActivePhoto(selectedRow, 0)}
                      disabled={downloadingPhoto}
                      aria-label="Download meter photo as JPG"
                    >
                      <IconDownload size={14} />
                      {downloadingPhoto ? 'Downloading...' : 'Download JPG'}
                    </button>
                  )}
                  {(selectedCanReview || selectedCanReopen) && (
                    <button
                      type="button"
                      className={`${selectedCanReview ? 'halo-button' : 'sys-btn-ghost'} billing-dir-row-btn`}
                      onClick={() =>
                        onReviewReading({ ...selectedRow, meter, hub: meter?.hub || selectedRow.hub })
                      }
                    >
                      {selectedCanReview ? 'Review' : 'Re-open'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {loading ? (
            <p className="billing-dir-empty">Loading reading timeline...</p>
          ) : history.length === 0 ? (
            <p className="billing-dir-empty">
              No readings recorded for this meter yet. Captured readings (1C) and approvals (1D) will populate here automatically.
            </p>
          ) : isMobile ? (
            <table className="billing-dir-table meter-history-mobile-table" aria-label="Meter reading timeline">
              <thead>
                <tr>
                  <th>Date</th>
                  <th className="meter-history-col-num">Reading</th>
                  <th className="meter-history-col-num">Units</th>
                  <th className="meter-history-col-status" aria-label="Status" />
                </tr>
              </thead>
              <tbody>
                {history.map((row) => {
                  const effVal = getEffectiveReadingValue(row);
                  const isRejected = row.status === 'rejected';
                  const isCollapsed = isRejected && !expandedRejectedIds.has(row.id);
                  const dotTone = STATUS_DOT_TONE[row.status] || 'muted';
                  const hasPrev =
                    row.previous_reading !== null && row.previous_reading !== undefined;

                  return (
                    <tr
                      key={row.id}
                      className={`meter-history-mrow${isCollapsed ? ' is-collapsed' : ''}${
                        isRejected ? ' is-rejected' : ''
                      }${
                        isRejected || row.status === 'superseded' ? ' is-muted' : ''
                      }${selectedRow?.id === row.id ? ' is-selected' : ''}`}
                      data-collapsed={isCollapsed ? 'true' : 'false'}
                      tabIndex={0}
                      onClick={() => handleMobileRowTap(row)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleMobileRowTap(row);
                        }
                      }}
                    >
                      <td className="billing-dir-mono">{formatShortDate(row.reading_date)}</td>
                      <td className="meter-history-col-num">
                        <span className="billing-dir-mono meter-history-val">
                          {formatMeterNumber(effVal)}
                        </span>
                        {!isCollapsed && (hasPrev || row.entry_type === 'baseline') && (
                          <span className="billing-dir-mono meter-history-prev">
                            {hasPrev ? formatMeterNumber(row.previous_reading) : 'Baseline'}
                          </span>
                        )}
                      </td>
                      <td className="meter-history-col-num billing-dir-mono">
                        {row.units_consumed !== null && row.units_consumed !== undefined
                          ? formatMeterNumber(row.units_consumed)
                          : '—'}
                      </td>
                      <td className="meter-history-col-status">
                        <span
                          className={`meter-history-dot meter-history-dot--${dotTone}`}
                          role="img"
                          aria-label={row.status || 'unknown'}
                          title={row.status || ''}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="billing-dir-table-wrap">
              <table className="billing-dir-table billing-dir-table--compact">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Prev</th>
                    <th>Submitted</th>
                    <th>Approved</th>
                    <th>Units</th>
                    <th>Partner</th>
                    <th>Photo</th>
                    <th>Status</th>
                    {(canReview || isMasterAdmin) && onReviewReading && <th>Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {history.map((row) => {
                    const partner = getEffectivePartner(row);
                    const links = Array.isArray(row.links) ? row.links : [];
                    return (
                      <tr key={row.id} className={row.status === 'superseded' ? 'is-muted' : ''}>
                        <td className="billing-dir-mono">{row.reading_date}</td>
                        <td className="billing-dir-mono">{row.previous_reading ?? '—'}</td>
                        <td className="billing-dir-mono">{row.submitted_reading ?? '—'}</td>
                        <td className="billing-dir-mono">{row.approved_reading ?? '—'}</td>
                        <td className="billing-dir-mono">
                          {row.units_consumed !== null && row.units_consumed !== undefined
                            ? `${row.units_consumed} ${meter?.unit || 'kWh'}`
                            : '—'}
                        </td>
                        <td>{partner?.partner_name || '—'}</td>
                        <td>
                          {links.length > 0 ? (
                            <button
                              type="button"
                              className="sys-btn-ghost billing-dir-row-btn"
                              onClick={() => handleOpenPhoto(row, links[0])}
                            >
                              Photo{links.length > 1 ? ` (${links.length})` : ''}
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>
                          <div className="u-flex-wrap-gap-8 u-items-center">
                            <ReadingStatusBadge status={row.status} />
                            {row.entry_type === 'baseline' && (
                              <span className="badge-base">Baseline</span>
                            )}
                          </div>
                        </td>
                        {(canReview || isMasterAdmin) && onReviewReading && (
                          <td>
                            {canReview &&
                            (row.status === 'pending_approval' ||
                              (row.status === 'approved' && hasAnomalies(row))) ? (
                              <button
                                type="button"
                                className="sys-btn-ghost billing-dir-row-btn"
                                onClick={() =>
                                  onReviewReading({ ...row, meter, hub: meter?.hub || row.hub })
                                }
                              >
                                Review
                              </button>
                            ) : isMasterAdmin && row.status === 'approved' ? (
                              <button
                                type="button"
                                className="sys-btn-ghost billing-dir-row-btn"
                                onClick={() =>
                                  onReviewReading({ ...row, meter, hub: meter?.hub || row.hub })
                                }
                              >
                                Re-open
                              </button>
                            ) : (
                              '—'
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {events.length > 0 && (
            <div className="meter-audit-section">
              <button
                type="button"
                className="meter-audit-toggle"
                aria-expanded={auditOpen}
                onClick={() => setAuditOpen((prev) => !prev)}
              >
                <span>Audit trail ({events.length})</span>
                <span className="meter-audit-toggle-hint">{auditOpen ? 'Hide' : 'Show'}</span>
              </button>
              {auditOpen && (
                <ul className="billing-history-list">
                  {events.map((ev) => (
                    <li key={ev.id} className="billing-history-item">
                      <div className="u-flex-between">
                        <span className="badge-base">{ev.action}</span>
                        <span className="billing-dir-muted">{formatReadingTimestamp(ev.created_at)}</span>
                      </div>
                      {(ev.from_status || ev.to_status) && (
                        <p className="billing-history-route">
                          {ev.from_status || '—'} → {ev.to_status || '—'}
                        </p>
                      )}
                      {ev.reason && <p className="billing-dir-muted">{ev.reason}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {isMasterAdmin && history.length > 0 && (
            <div className="meter-history-recalc-row">
              <button
                type="button"
                className="sys-inline-action meter-history-recalc-btn"
                disabled={recalculating}
                onClick={handleRecalculate}
              >
                <IconRefresh size={14} />
                {recalculating ? 'Recalculating...' : 'Recalculate units'}
              </button>
            </div>
          )}
        </div>
      </div>
    </TaskModal>
  );
};

export default MeterHistoryModal;
