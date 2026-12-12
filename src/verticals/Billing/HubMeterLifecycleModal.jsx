import React, { useState, useEffect, useMemo } from 'react';
import TaskModal from '../../components/modals/TaskModal';
import BaseDropdown from '../../components/ui/BaseDropdown';
import StatusMsg from '../../components/ui/StatusMsg';
import { billingMeterService } from '../../services/billing/billingMeterService';

const formatHistoryDate = (iso) => {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

/**
 * HubMeterLifecycleModal
 *
 * Guided modal for Meter Lifecycle actions:
 *   - mode="move"    : Relocate to another Hub / Reassign Default Partner
 *   - mode="spare"   : Move to Spare Pool (hub_id = NULL)
 *   - mode="retire"  : Permanently mark Spoilt & Retired (irreversible, mandatory reason)
 *   - mode="history" : View immutable billing_meter_assignment_history timeline
 */
const HubMeterLifecycleModal = ({
  mode,
  meter,
  hubs = [],
  partners = [],
  userId = null,
  onClose,
  onSuccess,
}) => {
  const [toHubId, setToHubId] = useState(meter?.hub_id || '');
  const [toPartnerId, setToPartnerId] = useState(meter?.default_tentative_partner_id || '');
  const [handoffReading, setHandoffReading] = useState('');
  const [reason, setReason] = useState('');
  const [pendingCount, setPendingCount] = useState(0);
  const [history, setHistory] = useState([]);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!mode || !meter?.id) return;
    let cancelled = false;
    setError('');
    setToHubId(meter.hub_id || '');
    setToPartnerId(meter.default_tentative_partner_id || '');
    setHandoffReading('');
    setReason('');

    const loadContext = async () => {
      setLoadingMeta(true);
      try {
        if (mode === 'history') {
          const rows = await billingMeterService.listAssignmentHistory(meter.id);
          if (!cancelled) setHistory(rows);
        } else {
          const count = await billingMeterService.getPendingReadingsCount(meter.id);
          if (!cancelled) setPendingCount(count);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Unable to load meter details');
      } finally {
        if (!cancelled) setLoadingMeta(false);
      }
    };

    loadContext();
    return () => {
      cancelled = true;
    };
  }, [mode, meter]);

  const hubOptions = useMemo(
    () =>
      hubs.map((h) => ({
        value: h.id,
        label: h.hub_code || h.name,
      })),
    [hubs]
  );

  const partnerOptions = useMemo(
    () => [
      { value: '', label: 'None (Operator picks on capture)' },
      ...partners
        .filter((p) => p.is_active)
        .map((p) => ({
          value: p.id,
          label: `${p.partner_name} (${p.partner_code})`,
        })),
    ],
    [partners]
  );

  const titles = {
    move: `Move / Reassign Meter — ${meter?.meter_code || ''}`,
    spare: `Move to Spare Pool — ${meter?.meter_code || ''}`,
    retire: `Mark Spoilt & Retire — ${meter?.meter_code || ''}`,
    history: `Assignment History — ${meter?.meter_code || ''}`,
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || !meter) return;
    setError('');
    setSubmitting(true);
    try {
      let updated;
      if (mode === 'move') {
        updated = await billingMeterService.moveMeter({
          meter,
          toHubId,
          toPartnerId: toPartnerId || null,
          handoffReading,
          reason,
          movedBy: userId,
        });
      } else if (mode === 'spare') {
        updated = await billingMeterService.moveToSparePool({
          meter,
          handoffReading,
          reason,
          movedBy: userId,
        });
      } else if (mode === 'retire') {
        updated = await billingMeterService.retireSpoiltMeter({
          meter,
          retiredReason: reason,
          movedBy: userId,
        });
      }
      onSuccess?.(updated);
      onClose();
    } catch (err) {
      setError(err.message || 'Action failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <TaskModal
      isOpen={Boolean(mode && meter)}
      onClose={onClose}
      title={titles[mode] || 'Meter Action'}
    >
      <form className="vertical-task-form" onSubmit={handleSubmit} role="dialog" aria-label={titles[mode] || 'Meter Action'}>
        <div className="modal-content-area hub-meter-modal-body">
          {meter && (
            <div className="hub-meter-context-strip">
              <span className="badge-base">{meter.meter_code}</span>
              <span className="hub-meter-context-label">{meter.meter_label}</span>
              {meter.serial_number && (
                <span className="badge-base">SN: {meter.serial_number}</span>
              )}
            </div>
          )}

          {error && (
            <div role="alert">
              <StatusMsg msg={{ type: 'error', text: error }} />
            </div>
          )}

          {mode !== 'history' && pendingCount > 0 && (
            <div className="status-message warning" role="status">
              <strong>Pending Readings Warning:</strong> {pendingCount} pending reading
              {pendingCount === 1 ? '' : 's'} exist for this meter — review first or proceed.
              Historical readings remain safely snapshotted to the old hub &amp; partner.
            </div>
          )}

          {mode === 'history' ? (
            loadingMeta ? (
              <p className="billing-dir-empty">Loading assignment history...</p>
            ) : history.length === 0 ? (
              <p className="billing-dir-empty">No relocations or lifecycle changes logged yet.</p>
            ) : (
              <ul className="hub-meter-history-list">
                {history.map((ev) => (
                  <li key={ev.id} className="hub-meter-history-item">
                    <div className="u-flex-between">
                      <span className="badge-base">{ev.extra_data?.action || 'move'}</span>
                      <span className="hub-meter-history-date">{formatHistoryDate(ev.moved_at)}</span>
                    </div>
                    <p className="hub-meter-history-route">
                      <strong>Hub:</strong> {ev.from_hub?.name || 'Spare / Unassigned'} → {ev.to_hub?.name || 'Spare / Unassigned'}
                    </p>
                    {(ev.from_partner || ev.to_partner) && (
                      <p className="hub-meter-history-route">
                        <strong>Partner:</strong> {ev.from_partner?.partner_name || 'None'} → {ev.to_partner?.partner_name || 'None'}
                      </p>
                    )}
                    {ev.handoff_reading !== null && ev.handoff_reading !== undefined && (
                      <p className="hub-meter-history-route">
                        <strong>Handoff Reading:</strong> {ev.handoff_reading} {meter?.unit || 'kWh'}
                      </p>
                    )}
                    {ev.reason && <p className="hub-meter-history-reason">{ev.reason}</p>}
                  </li>
                ))}
              </ul>
            )
          ) : (
            <>
              {mode === 'move' && (
                <>
                  <div className="form-group">
                    <label htmlFor="lifecycle-to-hub">Destination Hub *</label>
                    <div className="form-input-container">
                      <BaseDropdown
                        id="lifecycle-to-hub"
                        value={toHubId}
                        onChange={(val) => setToHubId(val || '')}
                        options={hubOptions}
                        mode="single"
                        searchable={true}
                        sheetTitle="Destination Hub"
                        placeholder="Select destination hub..."
                      />
                    </div>
                  </div>

                  <div className="form-group">
                    <label htmlFor="lifecycle-to-partner">Default Tentative Partner</label>
                    <div className="form-input-container">
                      <BaseDropdown
                        id="lifecycle-to-partner"
                        value={toPartnerId}
                        onChange={(val) => setToPartnerId(val || '')}
                        options={partnerOptions}
                        mode="single"
                        searchable={true}
                        sheetTitle="Default Tentative Partner"
                        placeholder="None (Operator picks on capture)"
                      />
                    </div>
                  </div>
                </>
              )}

              {mode === 'retire' && meter && (
                <div className="status-message error" role="alert">
                  <strong>Permanent Action:</strong> Marking this meter as <code>spoilt_retired</code>{' '}
                  cannot be undone or reactivated. Its bay code (<strong>{meter.meter_code}</strong>) will
                  be freed so a replacement meter can be installed cleanly while preserving all historical readings.
                </div>
              )}

              {(mode === 'move' || mode === 'spare') && (
                <div className="form-group">
                  <label htmlFor="lifecycle-handoff">
                    Handoff Reading ({meter?.unit || 'kWh'}) — Optional
                  </label>
                  <div className="form-input-container">
                    <input
                      id="lifecycle-handoff"
                      type="number"
                      step="any"
                      min="0"
                      inputMode="decimal"
                      value={handoffReading}
                      onChange={(e) => setHandoffReading(e.target.value)}
                      placeholder="e.g. 14671.5"
                    />
                  </div>
                </div>
              )}

              <div className="form-group">
                <label htmlFor="lifecycle-reason">
                  {mode === 'retire' ? 'Retirement Reason *' : 'Reason / Notes'}
                </label>
                <div className="form-input-container">
                  <textarea
                    id="lifecycle-reason"
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    required={mode === 'retire'}
                    placeholder={
                      mode === 'retire'
                        ? 'e.g. Burnt LCD display — replaced with new submeter'
                        : 'e.g. Moved from Whitefield Bay 4 to Indiranagar Bay 2'
                    }
                  />
                </div>
              </div>
            </>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="halo-button" onClick={onClose} disabled={submitting}>
            {mode === 'history' ? 'Close' : 'Cancel'}
          </button>
          {mode !== 'history' && (
            <button
              type="submit"
              className={`halo-button ${mode === 'retire' ? 'billing-dir-danger-btn' : ''}`}
              disabled={submitting || loadingMeta}
            >
              {submitting
                ? 'Saving...'
                : mode === 'move'
                  ? 'Confirm Move'
                  : mode === 'spare'
                    ? 'Move to Spare Pool'
                    : 'Permanently Retire Meter'}
            </button>
          )}
        </div>
      </form>
    </TaskModal>
  );
};

export default HubMeterLifecycleModal;
