import React, { useState, useEffect, useMemo } from 'react';
import TaskModal from '../../components/modals/TaskModal';
import BaseDropdown from '../../components/ui/BaseDropdown';
import { BoardViewToggle } from '../../components/ui/board-menu';
import { IconCopy } from '../../components/ui/Icons';
import StatusMsg from '../../components/ui/StatusMsg';
import MappedMachinesBadges from './components/MappedMachinesBadges';
import { buildActivePartnerOptions } from './utils/billingFormatters';
import {
  billingMeterService,
  METER_UNITS,
  normalizeMeterCode,
  normalizeMappedMachines,
  getMappedMachines,
  getParentMeterId,
  buildParentMeterOptions,
} from '../../services/billing/billingMeterService';
import { formatReadingTimestamp } from '../../services/billing/billingMeterReadingsService';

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
  meters = [],
  userId = null,
  readOnly = false,
  onClose,
  onSuccess,
  onDuplicate = null,
}) => {
  const [activeMode, setActiveMode] = useState(mode || 'edit');
  const [editCode, setEditCode] = useState(meter?.meter_code || '');
  const [editLabel, setEditLabel] = useState(meter?.meter_label || '');
  const [editGroup, setEditGroup] = useState(meter?.meter_group || '');
  const [editUnit, setEditUnit] = useState(meter?.unit || 'kWh');
  const [editMultiplier, setEditMultiplier] = useState(String(meter?.multiplier ?? 1));
  const [editMachinesText, setEditMachinesText] = useState(getMappedMachines(meter).join(', '));
  const [editParentMeterId, setEditParentMeterId] = useState(getParentMeterId(meter) || '');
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
    setActiveMode(readOnly || meter.status === 'spoilt_retired' ? 'history' : mode);
  }, [mode, meter, readOnly]);

  useEffect(() => {
    if (!mode || !meter?.id) return;
    let cancelled = false;
    setError('');
    setEditCode(meter.meter_code || '');
    setEditLabel(meter.meter_label || '');
    setEditGroup(meter.meter_group || '');
    setEditUnit(meter.unit || 'kWh');
    setEditMultiplier(String(meter.multiplier ?? 1));
    setEditMachinesText(getMappedMachines(meter).join(', '));
    setEditParentMeterId(getParentMeterId(meter) || '');
    setToHubId(meter.hub_id || '');
    setToPartnerId(meter.default_tentative_partner_id || '');
    setHandoffReading('');
    setReason('');

    const loadContext = async () => {
      if (activeMode === 'edit') {
        setLoadingMeta(false);
        return;
      }
      setLoadingMeta(true);
      try {
        if (activeMode === 'history') {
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
  }, [mode, activeMode, meter]);

  const modeOptions = useMemo(() => {
    if (!meter || readOnly || meter.status === 'spoilt_retired') return [];
    const opts = [
      { value: 'edit', label: 'Edit' },
      { value: 'move', label: meter.status === 'spare' ? 'Deploy' : 'Move' },
    ];
    if (meter.status === 'active') {
      opts.push({ value: 'spare', label: 'Spare' });
    }
    opts.push({ value: 'retire', label: 'Retire' });
    opts.push({ value: 'history', label: 'History' });
    return opts;
  }, [meter, readOnly]);

  const hubOptions = useMemo(
    () =>
      hubs.map((h) => ({
        value: h.id,
        label: h.hub_code || h.name,
      })),
    [hubs]
  );

  const partnerOptions = useMemo(
    () =>
      buildActivePartnerOptions(partners, {
        includeNoneLabel: 'None (Operator picks on capture)',
      }),
    [partners]
  );

  const previewMachines = useMemo(
    () => normalizeMappedMachines(editMachinesText),
    [editMachinesText]
  );

  // Prevent a meter that already acts as a Master Meter from becoming a sub-meter (no nesting/cycles)
  const childSubMetersCount = useMemo(
    () => (meter?.id ? meters.filter((m) => getParentMeterId(m) === meter.id).length : 0),
    [meters, meter?.id]
  );

  const parentMeterOptions = useMemo(() => {
    const base = buildParentMeterOptions(meters, {
      hubId: meter?.hub_id,
      excludeMeterId: meter?.id,
    });
    // Preserve visibility if the currently linked master meter was retired or moved
    if (editParentMeterId && !base.some((o) => o.value === editParentMeterId)) {
      return [
        ...base,
        { value: editParentMeterId, label: 'Linked Master (Retired / Unavailable)' },
      ];
    }
    return base;
  }, [meters, meter?.hub_id, meter?.id, editParentMeterId]);

  const titles = {
    edit: `Edit Meter — ${meter?.meter_code || ''}`,
    move: `${meter?.status === 'spare' ? 'Deploy' : 'Move'} Meter — ${meter?.meter_code || ''}`,
    spare: `Move to Spare Pool — ${meter?.meter_code || ''}`,
    retire: `Mark Spoilt & Retire — ${meter?.meter_code || ''}`,
    history: `Assignment History — ${meter?.meter_code || ''}`,
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || !meter || activeMode === 'history') return;
    setError('');
    setSubmitting(true);
    try {
      let updated;
      if (activeMode === 'edit') {
        updated = await billingMeterService.updateMeter(meter.id, {
          meter_code: editCode,
          meter_label: editLabel,
          meter_group: editGroup,
          unit: editUnit || 'kWh',
          multiplier: Number(editMultiplier || 1),
          default_tentative_partner_id: toPartnerId || null,
          extra_data: meter.extra_data || {},
          mapped_machines: normalizeMappedMachines(editMachinesText),
          parent_meter_id: childSubMetersCount > 0 ? null : (editParentMeterId || null),
        });
      } else if (activeMode === 'move') {
        updated = await billingMeterService.moveMeter({
          meter,
          toHubId,
          toPartnerId: toPartnerId || null,
          handoffReading,
          reason,
          movedBy: userId,
        });
      } else if (activeMode === 'spare') {
        updated = await billingMeterService.moveToSparePool({
          meter,
          handoffReading,
          reason,
          movedBy: userId,
        });
      } else if (activeMode === 'retire') {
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
      title={titles[activeMode] || 'Manage Meter'}
    >
      <form className="vertical-task-form hub-meter-clean-form billing-form-reset" onSubmit={handleSubmit}>
        <div className="modal-content-area billing-modal-body">
          {meter && (
            <div className="billing-context-strip">
              <span className="badge-base">{meter.meter_code}</span>
              <span className="billing-context-label">{meter.meter_label}</span>
              {meter.serial_number && meter.serial_number !== meter.meter_code && (
                <span className="badge-base">SN: {meter.serial_number}</span>
              )}
            </div>
          )}

          {modeOptions.length > 0 && (
            <BoardViewToggle
              options={modeOptions}
              value={activeMode}
              onChange={(next) => {
                setActiveMode(next);
                setError('');
              }}
              ariaLabel="Meter lifecycle action"
            />
          )}

          {error && (
            <div role="alert">
              <StatusMsg msg={{ type: 'error', text: error }} />
            </div>
          )}

          {activeMode !== 'history' && activeMode !== 'edit' && pendingCount > 0 && (
            <div className="status-message warning" role="status">
              <strong>Pending Readings Warning:</strong> {pendingCount} pending reading
              {pendingCount === 1 ? '' : 's'} exist for this meter — review first or proceed.
              Historical readings remain safely snapshotted to the old hub &amp; partner.
            </div>
          )}

          {activeMode === 'edit' ? (
            <>
              <div className="form-row-grid">
                <div className="form-group">
                  <label htmlFor="edit-meter-code">Meter Code *</label>
                  <div className="form-input-container">
                    <input
                      id="edit-meter-code"
                      type="text"
                      value={editCode}
                      onChange={(e) => setEditCode(normalizeMeterCode(e.target.value))}
                      required
                      placeholder="e.g. MTR01"
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="edit-meter-serial">Serial Number (Locked)</label>
                  <div className="form-input-container">
                    <input
                      id="edit-meter-serial"
                      type="text"
                      value={meter?.serial_number || '—'}
                      disabled
                      readOnly
                    />
                  </div>
                </div>
              </div>

              <div className="form-row-grid">
                <div className="form-group">
                  <label htmlFor="edit-meter-label">Meter Label *</label>
                  <div className="form-input-container">
                    <input
                      id="edit-meter-label"
                      type="text"
                      value={editLabel}
                      onChange={(e) => setEditLabel(e.target.value)}
                      required
                      placeholder="e.g. Bay 01 Fast Charger"
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="edit-meter-group">Zone / Group</label>
                  <div className="form-input-container">
                    <input
                      id="edit-meter-group"
                      type="text"
                      value={editGroup}
                      onChange={(e) => setEditGroup(e.target.value)}
                      placeholder="e.g. Zone A / Main LT"
                    />
                  </div>
                </div>
              </div>

              <div className="form-row-grid">
                <div className="form-group">
                  <label htmlFor="edit-meter-unit">Unit</label>
                  <div className="form-input-container">
                    <BaseDropdown
                      id="edit-meter-unit"
                      value={editUnit}
                      onChange={(val) => setEditUnit(val || 'kWh')}
                      options={METER_UNITS}
                      mode="single"
                      searchable={false}
                      sheetTitle="Meter Unit"
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="edit-meter-mult">Multiplier</label>
                  <div className="form-input-container">
                    <input
                      id="edit-meter-mult"
                      type="number"
                      step="any"
                      min="0.0001"
                      inputMode="decimal"
                      value={editMultiplier}
                      onChange={(e) => setEditMultiplier(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="edit-meter-partner">Default Tentative Partner</label>
                <div className="form-input-container">
                  <BaseDropdown
                    id="edit-meter-partner"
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

              {meter?.status === 'active' && (
                <div className="form-group">
                  <label htmlFor="edit-meter-parent">Master Meter (Optional — if this is a sub-meter)</label>
                  {childSubMetersCount > 0 ? (
                    <span className="billing-dir-muted">
                      This meter is currently a Master Meter for {childSubMetersCount} sub-meter
                      {childSubMetersCount === 1 ? '' : 's'} (counted in totals).
                    </span>
                  ) : (
                    <>
                      <div className="form-input-container">
                        <BaseDropdown
                          id="edit-meter-parent"
                          value={editParentMeterId}
                          onChange={(val) => setEditParentMeterId(val || '')}
                          options={parentMeterOptions}
                          mode="single"
                          searchable={true}
                          sheetTitle="Master Meter"
                          placeholder="None (Counted in totals)"
                        />
                      </div>
                      <span className="billing-dir-muted">
                        Sub-meters are still tracked &amp; approved, but excluded from Approved Units totals so the Master Meter is not double-counted.
                      </span>
                    </>
                  )}
                </div>
              )}

              <div className="form-group">
                <label htmlFor="edit-meter-machines">Mapped Machines (comma or | separated)</label>
                <div className="form-input-container">
                  <input
                    id="edit-meter-machines"
                    type="text"
                    value={editMachinesText}
                    onChange={(e) => setEditMachinesText(e.target.value)}
                    placeholder="e.g. CHG-01, CHG-02, SWAP-03"
                  />
                </div>
                <MappedMachinesBadges machines={previewMachines} />
              </div>
            </>
          ) : activeMode === 'history' ? (
            loadingMeta ? (
              <p className="billing-dir-empty">Loading assignment history...</p>
            ) : history.length === 0 ? (
              <p className="billing-dir-empty">No relocations or lifecycle changes logged yet.</p>
            ) : (
              <ul className="billing-history-list">
                {history.map((ev) => (
                  <li key={ev.id} className="billing-history-item">
                    <div className="u-flex-between">
                      <span className="badge-base">{ev.extra_data?.action || 'move'}</span>
                      <span className="billing-dir-muted">{formatReadingTimestamp(ev.moved_at)}</span>
                    </div>
                    <p className="billing-history-route">
                      <strong>Hub:</strong> {ev.from_hub?.name || 'Spare / Unassigned'} → {ev.to_hub?.name || 'Spare / Unassigned'}
                    </p>
                    {(ev.from_partner || ev.to_partner) && (
                      <p className="billing-history-route">
                        <strong>Partner:</strong> {ev.from_partner?.partner_name || 'None'} → {ev.to_partner?.partner_name || 'None'}
                      </p>
                    )}
                    {ev.handoff_reading !== null && ev.handoff_reading !== undefined && (
                      <p className="billing-history-route">
                        <strong>Handoff Reading:</strong> {ev.handoff_reading} {meter?.unit || 'kWh'}
                      </p>
                    )}
                    {ev.reason && <p className="billing-dir-muted">{ev.reason}</p>}
                  </li>
                ))}
              </ul>
            )
          ) : (
            <>
              {activeMode === 'move' && (
                <div className="form-row-grid">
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
                </div>
              )}

              {activeMode === 'retire' && meter && (
                <div className="status-message error" role="alert">
                  <strong>Permanent Action:</strong> Marking this meter as <code>spoilt_retired</code>{' '}
                  cannot be undone or reactivated. Its bay code (<strong>{meter.meter_code}</strong>) will
                  be freed so a replacement meter can be installed cleanly while preserving all historical readings.
                </div>
              )}

              {(activeMode === 'move' || activeMode === 'spare') && (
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
                  {activeMode === 'retire' ? 'Retirement Reason *' : 'Reason / Notes'}
                </label>
                <div className="form-input-container">
                  <textarea
                    id="lifecycle-reason"
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    required={activeMode === 'retire'}
                    placeholder={
                      activeMode === 'retire'
                        ? 'e.g. Burnt LCD display — replaced with new submeter'
                        : 'e.g. Moved from Whitefield Bay 4 to Indiranagar Bay 2'
                    }
                  />
                </div>
              </div>
            </>
          )}
          {onDuplicate && meter && (
            <div className="u-mt-2">
              <button
                type="button"
                className="sys-inline-action"
                onClick={() => onDuplicate(meter)}
                disabled={submitting}
              >
                <IconCopy size={14} /> Duplicate meter
              </button>
            </div>
          )}
        </div>

        {activeMode !== 'history' && (
          <div className="sys-modal-footer">
            <button type="button" className="sys-btn-ghost sys-footer-cancel" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button
              type="submit"
              className={activeMode === 'retire' ? 'sys-btn-danger' : 'halo-button'}
              disabled={submitting || loadingMeta}
            >
              {submitting
                ? 'Saving...'
                : activeMode === 'edit'
                  ? 'Save Changes'
                  : activeMode === 'move'
                    ? meter?.status === 'spare'
                      ? 'Confirm Deploy'
                      : 'Confirm Move'
                    : activeMode === 'spare'
                      ? 'Move to Spare Pool'
                      : 'Permanently Retire Meter'}
            </button>
          </div>
        )}
      </form>
    </TaskModal>
  );
};

export default HubMeterLifecycleModal;
