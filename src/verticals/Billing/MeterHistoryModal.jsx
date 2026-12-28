// @stable
import React, { useState, useEffect } from 'react';
import TaskModal from '../../components/modals/TaskModal';
import StatusMsg from '../../components/ui/StatusMsg';
import MappedMachinesBadges from './components/MappedMachinesBadges';
import ReadingStatusBadge from './components/ReadingStatusBadge';
import { useSignedMeterPhoto } from './hooks/useSignedMeterPhoto';
import {
  billingMeterReadingsService,
  formatReadingTimestamp,
  getEffectivePartner,
  hasAnomalies,
} from '../../services/billing/billingMeterReadingsService';

/**
 * MeterHistoryModal (Sub-Runbook 1E Deep Layer)
 *
 * Opens via shared TaskModal when clicking any meter across By Hub, By Partner,
 * or All Readings Ledger. Displays meter profile, chronological value timeline,
 * lazy signed-URL photo lightbox (Hot & Cold storage compatible), and audit events.
 */
const MeterHistoryModal = ({
  meter,
  isMasterAdmin = false,
  canReview = false,
  onClose,
  onRecalculated = null,
  onReviewReading = null,
}) => {
  const [history, setHistory] = useState([]);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [activePhoto, setActivePhoto] = useState(null);

  const {
    url: photoUrl,
    loading: photoLoading,
    error: photoError,
  } = useSignedMeterPhoto(activePhoto?.link || null, activePhoto?.key || '');

  useEffect(() => {
    if (!meter?.id) return;
    let cancelled = false;
    setError('');
    setInfoMsg('');
    setActivePhoto(null);

    const load = async () => {
      setLoading(true);
      try {
        const rows = await billingMeterReadingsService.listMeterHistory(meter.id);
        if (cancelled) return;
        setHistory(rows);
        if (rows.length > 0) {
          const evRows = await billingMeterReadingsService.listReadingEvents(rows.map((r) => r.id));
          if (!cancelled) setEvents(evRows);
        } else {
          setEvents([]);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Unable to load meter history');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [meter]);

  const handleOpenPhoto = (reading, link) => {
    setActivePhoto({
      link,
      key: `${reading.id}-0`,
      caption: `${meter.meter_code} · ${reading.reading_date} (${link.tier === 'cold' ? 'Cold Archive' : 'Hot Storage'})`,
    });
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

  const displayError = error || photoError;

  return (
    <TaskModal
      isOpen={Boolean(meter)}
      onClose={onClose}
      title={meter ? `Meter History — ${meter.meter_code}` : 'Meter History'}
      ariaLabel="Meter History"
      className="large-modal"
    >
      <div className="vertical-task-form">
        <div className="modal-content-area billing-modal-body">
          {meter && (
            <div className="billing-context-strip">
              <span className="badge-base">{meter.hub?.hub_code || meter.hub?.name || 'Hub'}</span>
              <span className="badge-base">{meter.meter_code}</span>
              <span className="billing-context-label">{meter.meter_label}</span>
              {meter.meter_group && <span className="badge-base">{meter.meter_group}</span>}
              <span className="badge-base">
                {meter.unit || 'kWh'} · ×{meter.multiplier ?? 1}
              </span>
              <MappedMachinesBadges meter={meter} inline />
            </div>
          )}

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
                <button
                  type="button"
                  className="sys-btn-ghost billing-dir-row-btn"
                  onClick={() => setActivePhoto(null)}
                >
                  Close Photo
                </button>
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

          {loading ? (
            <p className="billing-dir-empty">Loading reading timeline...</p>
          ) : history.length === 0 ? (
            <p className="billing-dir-empty">
              No readings recorded for this meter yet. Captured readings (1C) and approvals (1D) will populate here automatically.
            </p>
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
                                className="halo-button billing-dir-row-btn"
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
              <h4 className="meter-audit-title">Audit Trail ({events.length})</h4>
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
            </div>
          )}
        </div>

        {/* @stable — Locked borderless equal-size compact ALL CAPS footer; max 1 .halo-button primary CTA */}
        <div className="modal-footer meter-history-footer sys-action-bar">
          <button type="button" className="sys-btn-ghost" onClick={onClose}>
            Close
          </button>
          {isMasterAdmin && history.length > 0 && (
            <button
              type="button"
              className="halo-button"
              disabled={recalculating}
              onClick={handleRecalculate}
            >
              {recalculating ? 'Recalculating...' : 'Recalculate Units'}
            </button>
          )}
        </div>
      </div>
    </TaskModal>
  );
};

export default MeterHistoryModal;
