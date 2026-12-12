import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import TaskModal from '../../components/modals/TaskModal';
import BaseDropdown from '../../components/ui/BaseDropdown';
import StatusMsg from '../../components/ui/StatusMsg';
import { IconSearch, IconX, IconPlus } from '../../components/ui/Icons';
import { BoardViewToggle } from '../../components/ui/board-menu';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import { billingPartnerService } from '../../services/billing/billingPartnerService';
import {
  billingMeterService,
  METER_UNITS,
  normalizeMeterCode,
} from '../../services/billing/billingMeterService';
import HubMeterBulkImportModal from './HubMeterBulkImportModal';
import HubMeterLifecycleModal from './HubMeterLifecycleModal';
import BillingAccessDenied from './BillingAccessDenied';
import '../../styles/ManagementForms.css';
import '../../components/ui/SearchBar.css';
import './BillingDirectory.css';
import './HubMetersSetup.css';

const STATUS_LENS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'spare', label: 'Spare' },
  { value: 'spoilt_retired', label: 'Retired' },
];

const INITIAL_METER_FORM = {
  hub_id: '',
  meter_code: '',
  meter_label: '',
  meter_group: '',
  serial_number: '',
  default_tentative_partner_id: '',
  unit: 'kWh',
  multiplier: '1',
};

/**
 * HubMetersSetup
 *
 * Sub-Runbook 1B Part 2 — Admin/Editor Hub Meters Directory & Lifecycle.
 * Supports 20–30+ meters per hub with physical walking-order reordering,
 * unified Add Meter modal (Desktop & Phone), bulk CSV/TSV paste import,
 * default tentative partner assignment, and guided Move / Spare / Retire actions.
 */
const HubMetersSetup = ({ user, permissions, actionsRef = null, hideDesktopHeaderActions = false }) => {
  const { isMobile } = useLayoutShell();
  const canManageMeters = Boolean(
    permissions?.canUpdateMeterReadings ||
    permissions?.canDeleteMeterReadings ||
    user?.roleId === 'master_admin'
  );

  const [hubs, setHubs] = useState([]);
  const [partners, setPartners] = useState([]);
  const [selectedHubId, setSelectedHubId] = useState('');
  const [statusLens, setStatusLens] = useState('active');
  const [meters, setMeters] = useState([]);
  const [allKnownSerials, setAllKnownSerials] = useState([]);

  const [loadingBoot, setLoadingBoot] = useState(true);
  const [loadingMeters, setLoadingMeters] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyMeterId, setBusyMeterId] = useState(null);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Unified Add Meter modal state (always accessible regardless of active tab)
  const [meterForm, setMeterForm] = useState(INITIAL_METER_FORM);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [modalError, setModalError] = useState('');

  // Filters & modals
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [isBulkOpen, setIsBulkOpen] = useState(false);
  const [lifecycleModal, setLifecycleModal] = useState({ mode: null, meter: null });

  const successTimerRef = useRef(null);
  useEffect(() => () => {
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
  }, []);

  const flashSuccess = (text) => {
    setSuccessMsg(text);
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
    successTimerRef.current = setTimeout(() => setSuccessMsg(''), 3500);
  };

  // Load hubs and partners independently so a partners error never blocks hubs from loading
  useEffect(() => {
    if (!canManageMeters) return;
    let cancelled = false;
    const boot = async () => {
      setLoadingBoot(true);
      setError('');
      const [hubRes, partnerRes] = await Promise.allSettled([
        billingMeterService.listPhysicalHubs(),
        billingPartnerService.listPartners({ includeInactive: true }),
      ]);
      if (cancelled) return;

      if (hubRes.status === 'fulfilled') {
        const hubRows = hubRes.value || [];
        setHubs(hubRows);
        if (hubRows.length > 0) {
          setSelectedHubId((prev) => prev || hubRows[0].id);
        }
      } else {
        setError(hubRes.reason?.message || 'Unable to load hubs');
      }

      if (partnerRes.status === 'fulfilled') {
        setPartners(partnerRes.value || []);
      }
      setLoadingBoot(false);
    };
    boot();
    return () => {
      cancelled = true;
    };
  }, [canManageMeters]);

  const loadMeters = useCallback(async () => {
    if (!canManageMeters) return;
    if (statusLens === 'active' && !selectedHubId) {
      setMeters([]);
      return;
    }
    setLoadingMeters(true);
    setError('');
    try {
      const rows = await billingMeterService.listMeters({
        hubId: statusLens === 'active' ? selectedHubId : null,
        status: statusLens,
      });
      setMeters(rows);
      setAllKnownSerials((prev) => {
        const set = new Set(prev);
        rows.forEach((r) => {
          if (r.serial_number) set.add(r.serial_number);
        });
        return Array.from(set);
      });
    } catch (err) {
      setError(err.message || 'Unable to load meters');
    } finally {
      setLoadingMeters(false);
    }
  }, [canManageMeters, selectedHubId, statusLens]);

  useEffect(() => {
    loadMeters();
  }, [loadMeters]);

  const hubOptions = useMemo(
    () =>
      hubs.map((h) => ({
        value: h.id,
        label: h.hub_code || h.name,
      })),
    [hubs]
  );

  const placementOptions = useMemo(
    () => [
      ...hubOptions,
      { value: '__spare__', label: 'Spare Pool (Unassigned)' },
    ],
    [hubOptions]
  );

  const selectedHub = useMemo(
    () => hubs.find((h) => h.id === selectedHubId) || null,
    [hubs, selectedHubId]
  );

  const partnerOptions = useMemo(
    () => [
      { value: '', label: 'None' },
      ...partners
        .filter((p) => p.is_active)
        .map((p) => ({
          value: p.id,
          label: `${p.partner_name} (${p.partner_code})`,
        })),
    ],
    [partners]
  );

  const filteredMeters = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return meters;
    return meters.filter((m) =>
      [
        m.meter_code,
        m.meter_label,
        m.meter_group,
        m.serial_number,
        m.default_partner?.partner_name,
        m.default_partner?.partner_code,
        m.hub?.name,
        m.retired_reason,
      ]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(q))
    );
  }, [meters, search]);

  const canReorder = statusLens === 'active' && !search.trim() && meters.length > 1;

  const openAddModal = useCallback(() => {
    setModalError('');
    setMeterForm({
      ...INITIAL_METER_FORM,
      hub_id: statusLens === 'spare' ? '__spare__' : (selectedHubId || hubs[0]?.id || '__spare__'),
    });
    setIsAddModalOpen(true);
  }, [statusLens, selectedHubId, hubs]);

  useEffect(() => {
    if (!actionsRef) return;
    actionsRef.current = {
      openAddModal,
      openBulkImport: () => {
        if (selectedHub) {
          setIsBulkOpen(true);
        } else {
          setError('Select a hub first to bulk import meters.');
        }
      },
    };
    return () => {
      actionsRef.current = null;
    };
  }, [actionsRef, openAddModal, selectedHub]);

  const handleAddMeter = async (e) => {
    e.preventDefault();
    if (saving) return;
    setModalError('');
    setError('');
    setSaving(true);
    try {
      const isSpare = !meterForm.hub_id || meterForm.hub_id === '__spare__';
      const targetHubId = isSpare ? null : meterForm.hub_id;
      const nextOrder = meters.reduce((max, m) => Math.max(max, Number(m.display_order || 0) + 1), 0);
      const created = await billingMeterService.createMeter({
        hub_id: targetHubId,
        meter_code: meterForm.meter_code,
        meter_label: meterForm.meter_label,
        meter_group: meterForm.meter_group,
        serial_number: meterForm.serial_number,
        default_tentative_partner_id: meterForm.default_tentative_partner_id || null,
        unit: meterForm.unit || 'kWh',
        multiplier: Number(meterForm.multiplier || 1),
        display_order: nextOrder,
        status: isSpare ? 'spare' : 'active',
        created_by: user?.id || null,
      });

      const matchesCurrentView =
        (isSpare && statusLens === 'spare') ||
        (!isSpare && statusLens === 'active' && targetHubId === selectedHubId);
      if (matchesCurrentView) {
        setMeters((prev) => [...prev, created]);
      } else if (!isSpare) {
        setStatusLens('active');
        setSelectedHubId(targetHubId);
      } else {
        setStatusLens('spare');
      }

      setMeterForm(INITIAL_METER_FORM);
      setIsAddModalOpen(false);
      flashSuccess(`Added meter ${created.meter_code}.`);
    } catch (err) {
      setModalError(err.message || 'Failed to add meter');
    } finally {
      setSaving(false);
    }
  };

  const handleInlinePartnerChange = async (meter, nextPartnerId) => {
    const normalizedNext = nextPartnerId || null;
    if ((meter.default_tentative_partner_id || null) === normalizedNext || busyMeterId === meter.id) {
      return;
    }
    setError('');
    setBusyMeterId(meter.id);
    try {
      const updated = await billingMeterService.updateMeter(meter.id, {
        default_tentative_partner_id: normalizedNext,
      });
      setMeters((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    } catch (err) {
      setError(err.message || 'Failed to update default partner');
    } finally {
      setBusyMeterId(null);
    }
  };

  const handleMoveOrder = async (index, delta) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= meters.length || busyMeterId) return;
    const reordered = [...meters];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);

    const withOrders = reordered.map((m, idx) => ({ ...m, display_order: idx }));
    setMeters(withOrders);
    setBusyMeterId(moved.id);
    setError('');
    try {
      await billingMeterService.reorderMeters(reordered);
    } catch (err) {
      setError(err.message || 'Failed to save walking order');
      loadMeters();
    } finally {
      setBusyMeterId(null);
    }
  };

  const handleLifecycleSuccess = () => {
    loadMeters();
    flashSuccess('Meter lifecycle updated and logged.');
  };

  if (!canManageMeters) {
    return (
      <BillingAccessDenied message="Only Billing Editors, Admins, or Master Admins can manage Hub Meters setup." />
    );
  }

  return (
    <div className="hub-meters-setup">
      {error && (
        <div role="alert">
          <StatusMsg msg={{ type: 'error', text: error }} />
        </div>
      )}
      {successMsg && (
        <div role="status">
          <StatusMsg msg={{ type: 'success', text: successMsg }} />
        </div>
      )}

      {/* Single unified directory card: sleek toolbar + meter list */}
      <section className="billing-dir-card">
        <div className="billing-dir-toolbar hub-meters-toolbar">
          <div className="hub-meters-toolbar-left">
            <BoardViewToggle
              options={STATUS_LENS_OPTIONS}
              value={statusLens}
              onChange={(next) => {
                setStatusLens(next);
                setError('');
              }}
              ariaLabel="Meter lifecycle status view"
            />

            {statusLens === 'active' && (
              <div className="form-input-container hub-meters-hub-picker">
                <BaseDropdown
                  id="hub-meters-hub-select"
                  value={selectedHubId}
                  onChange={(val) => val && setSelectedHubId(val)}
                  options={hubOptions}
                  mode="single"
                  searchable={true}
                  disabled={loadingBoot || hubs.length === 0}
                  sheetTitle="Select Charging Hub"
                  placeholder={loadingBoot ? 'Loading hubs...' : 'Select Hub...'}
                />
              </div>
            )}
          </div>

          <div className="hub-meters-toolbar-right">
            <div className={`search-input-pill hub-meters-search-pill ${searchFocused ? 'pill-focused' : ''}`}>
              <IconSearch size={14} className="pill-icon" />
              <input
                type="text"
                className="search-input"
                placeholder="Search meters..."
                aria-label="Search hub meters"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setSearchFocused(false)}
                autoComplete="off"
                spellCheck={false}
              />
              {search && (
                <button
                  type="button"
                  className="search-clear-btn"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                >
                  <IconX size={12} />
                </button>
              )}
            </div>

            {(!hideDesktopHeaderActions || isMobile) && (
              <div className="hub-meters-toolbar-actions">
                {selectedHub && (
                  <button
                    type="button"
                    className="halo-button billing-dir-toolbar-btn"
                    onClick={() => setIsBulkOpen(true)}
                  >
                    Bulk Import
                  </button>
                )}

                <button
                  type="button"
                  className="halo-button billing-dir-toolbar-btn"
                  onClick={openAddModal}
                >
                  <IconPlus size={14} /> Add Meter
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="hub-meters-list-header">
          <span className="hub-meters-list-meta">
            {statusLens === 'active'
              ? `${selectedHub?.name || 'No Hub Selected'} · ${filteredMeters.length} active`
              : statusLens === 'spare'
                ? `Spare Pool · ${filteredMeters.length} unassigned`
                : `Retired / Spoilt · ${filteredMeters.length}`}
          </span>
          {canReorder && (
            <span className="hub-meters-list-meta">↑ / ↓ to reorder walking order</span>
          )}
        </div>

        {loadingBoot || loadingMeters ? (
          <p className="billing-dir-empty">Loading meters...</p>
        ) : statusLens === 'active' && !selectedHub ? (
          <p className="billing-dir-empty">No physical hubs found. Create a hub first in Hub Management, or click Add Meter to add to Spare Pool.</p>
        ) : filteredMeters.length === 0 ? (
          <p className="billing-dir-empty">
            {statusLens === 'active'
              ? 'No active meters for this hub yet. Click Add Meter or Bulk Import above.'
              : statusLens === 'spare'
                ? 'No meters currently in the Spare Pool.'
                : 'No retired/spoilt meters recorded.'}
          </p>
        ) : isMobile ? (
          <div className="hub-meters-mobile-stack">
            {filteredMeters.map((meter, idx) => (
              <article key={meter.id} className={`hub-meter-mobile-card ${meter.status === 'spoilt_retired' ? 'is-retired' : ''}`}>
                <div className="u-flex-between">
                  <div className="u-flex-wrap-gap-8 u-items-center">
                    {statusLens === 'active' && <span className="hub-meter-order-num">#{idx + 1}</span>}
                    <span className="badge-base">{meter.meter_code}</span>
                    {meter.meter_group && <span className="badge-base">{meter.meter_group}</span>}
                  </div>
                  <span
                    className={`badge-base ${
                      meter.status === 'spoilt_retired'
                        ? 'badge-danger'
                        : meter.status === 'spare'
                          ? 'badge-warning'
                          : 'badge-success'
                    }`}
                  >
                    {meter.status === 'spoilt_retired' ? 'Retired' : meter.status === 'spare' ? 'Spare' : 'Active'}
                  </span>
                </div>

                <h4 className="hub-meter-mobile-label">{meter.meter_label}</h4>

                <div className="hub-meter-mobile-meta">
                  <span>{meter.unit || 'kWh'} · ×{meter.multiplier ?? 1}</span>
                  {meter.serial_number && <span>SN: {meter.serial_number}</span>}
                  {meter.default_partner?.partner_name && (
                    <span className="hub-meter-partner-chip">{meter.default_partner.partner_name}</span>
                  )}
                </div>

                {meter.status === 'spoilt_retired' && meter.retired_reason && (
                  <p className="hub-meter-retired-note">Retired: {meter.retired_reason}</p>
                )}

                <div className="hub-meter-mobile-actions">
                  {canReorder && (
                    <>
                      <button
                        type="button"
                        className="halo-button hub-meter-icon-btn"
                        disabled={idx === 0 || busyMeterId === meter.id}
                        onClick={() => handleMoveOrder(idx, -1)}
                        aria-label={`Move ${meter.meter_code} up`}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="halo-button hub-meter-icon-btn"
                        disabled={idx === filteredMeters.length - 1 || busyMeterId === meter.id}
                        onClick={() => handleMoveOrder(idx, 1)}
                        aria-label={`Move ${meter.meter_code} down`}
                      >
                        ↓
                      </button>
                    </>
                  )}
                  {meter.status !== 'spoilt_retired' && (
                    <button
                      type="button"
                      className="halo-button billing-dir-row-btn"
                      onClick={() => setLifecycleModal({ mode: 'move', meter })}
                    >
                      {meter.status === 'spare' ? 'Deploy' : 'Move'}
                    </button>
                  )}
                  {meter.status === 'active' && (
                    <button
                      type="button"
                      className="halo-button billing-dir-row-btn"
                      onClick={() => setLifecycleModal({ mode: 'spare', meter })}
                    >
                      Spare
                    </button>
                  )}
                  {meter.status !== 'spoilt_retired' && (
                    <button
                      type="button"
                      className="halo-button billing-dir-row-btn billing-dir-danger-btn"
                      onClick={() => setLifecycleModal({ mode: 'retire', meter })}
                    >
                      Retire
                    </button>
                  )}
                  <button
                    type="button"
                    className="halo-button billing-dir-row-btn"
                    onClick={() => setLifecycleModal({ mode: 'history', meter })}
                  >
                    History
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="billing-dir-table-wrap">
            <table className="billing-dir-table">
              <thead>
                <tr>
                  {statusLens === 'active' && <th>Order</th>}
                  <th>Code</th>
                  <th>Label &amp; Zone</th>
                  <th>Serial #</th>
                  <th>Default Partner</th>
                  <th>Unit / Mult</th>
                  {statusLens === 'spoilt_retired' && <th>Retired Reason</th>}
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredMeters.map((meter, idx) => {
                  const openUpward = filteredMeters.length > 2 && idx >= filteredMeters.length - 2;
                  return (
                    <tr key={meter.id} className={meter.status === 'spoilt_retired' ? 'is-muted' : ''}>
                      {statusLens === 'active' && (
                        <td className="hub-meter-order-cell">
                          <span className="hub-meter-order-num">#{idx + 1}</span>
                          {canReorder && (
                            <span className="hub-meter-order-btns">
                              <button
                                type="button"
                                className="hub-meter-arrow-btn"
                                disabled={idx === 0 || busyMeterId === meter.id}
                                onClick={() => handleMoveOrder(idx, -1)}
                                aria-label={`Move ${meter.meter_code} up`}
                                title="Move up"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="hub-meter-arrow-btn"
                                disabled={idx === filteredMeters.length - 1 || busyMeterId === meter.id}
                                onClick={() => handleMoveOrder(idx, 1)}
                                aria-label={`Move ${meter.meter_code} down`}
                                title="Move down"
                              >
                                ↓
                              </button>
                            </span>
                          )}
                        </td>
                      )}
                      <td>
                        <span className="badge-base">{meter.meter_code}</span>
                      </td>
                      <td>
                        <div className="hub-meter-label-cell">
                          <span className="hub-meter-name">{meter.meter_label}</span>
                          {meter.meter_group && (
                            <span className="hub-meter-sub">{meter.meter_group}</span>
                          )}
                        </div>
                      </td>
                      <td className="hub-meter-mono">{meter.serial_number || '—'}</td>
                      <td className="hub-meter-partner-cell">
                        {meter.status === 'spoilt_retired' ? (
                          <span>{meter.default_partner?.partner_name || '—'}</span>
                        ) : (
                          <div className="form-input-container billing-dir-inline-select">
                            <BaseDropdown
                              id={`meter-partner-${meter.id}`}
                              value={meter.default_tentative_partner_id || ''}
                              onChange={(val) => handleInlinePartnerChange(meter, val)}
                              options={partnerOptions}
                              mode="single"
                              searchable={true}
                              disabled={busyMeterId === meter.id}
                              dropdownDirection={openUpward ? 'up' : 'down'}
                              sheetTitle={`Default Partner — ${meter.meter_code}`}
                              placeholder="None"
                            />
                          </div>
                        )}
                      </td>
                      <td className="hub-meter-mono">
                        {meter.unit || 'kWh'} · ×{meter.multiplier ?? 1}
                      </td>
                      {statusLens === 'spoilt_retired' && (
                        <td className="hub-meter-retired-cell">{meter.retired_reason || '—'}</td>
                      )}
                      <td>
                        <div className="hub-meter-row-actions">
                          {meter.status !== 'spoilt_retired' && (
                            <button
                              type="button"
                              className="halo-button billing-dir-row-btn"
                              onClick={() => setLifecycleModal({ mode: 'move', meter })}
                            >
                              {meter.status === 'spare' ? 'Deploy' : 'Move'}
                            </button>
                          )}
                          {meter.status === 'active' && (
                            <button
                              type="button"
                              className="halo-button billing-dir-row-btn"
                              onClick={() => setLifecycleModal({ mode: 'spare', meter })}
                            >
                              Spare
                            </button>
                          )}
                          {meter.status !== 'spoilt_retired' && (
                            <button
                              type="button"
                              className="halo-button billing-dir-row-btn billing-dir-danger-btn"
                              onClick={() => setLifecycleModal({ mode: 'retire', meter })}
                            >
                              Retire
                            </button>
                          )}
                          <button
                            type="button"
                            className="halo-button billing-dir-row-btn"
                            onClick={() => setLifecycleModal({ mode: 'history', meter })}
                          >
                            History
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Clean, Neat Add Meter Modal (Desktop 2-col / Phone 1-col via TaskModal) */}
      <TaskModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        title="Add Meter"
      >
        <form className="vertical-task-form hub-meter-clean-form" onSubmit={handleAddMeter} role="dialog" aria-label="Add Meter">
          <div className="modal-content-area hub-meter-modal-body">
            {modalError && (
              <div role="alert">
                <StatusMsg msg={{ type: 'error', text: modalError }} />
              </div>
            )}

            <div className="form-row-grid">
              <div className="form-group">
                <label htmlFor="meter-hub-placement">Hub / Placement</label>
                <div className="form-input-container">
                  <BaseDropdown
                    id="meter-hub-placement"
                    value={meterForm.hub_id}
                    onChange={(val) => setMeterForm((prev) => ({ ...prev, hub_id: val || '__spare__' }))}
                    options={placementOptions}
                    mode="single"
                    searchable={true}
                    sheetTitle="Hub / Placement"
                    placeholder="Select Hub or Spare Pool..."
                  />
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="meter-partner-select">Default Partner</label>
                <div className="form-input-container">
                  <BaseDropdown
                    id="meter-partner-select"
                    value={meterForm.default_tentative_partner_id}
                    onChange={(val) =>
                      setMeterForm((prev) => ({ ...prev, default_tentative_partner_id: val || '' }))
                    }
                    options={partnerOptions}
                    mode="single"
                    searchable={true}
                    sheetTitle="Default Partner"
                    placeholder="None"
                  />
                </div>
              </div>
            </div>

            <div className="form-row-grid">
              <div className="form-group">
                <label htmlFor="meter-code-input">Meter Code *</label>
                <div className="form-input-container">
                  <input
                    id="meter-code-input"
                    type="text"
                    value={meterForm.meter_code}
                    onChange={(e) =>
                      setMeterForm((prev) => ({ ...prev, meter_code: normalizeMeterCode(e.target.value) }))
                    }
                    placeholder="e.g. MTR01"
                    required
                  />
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="meter-label-input">Meter Label *</label>
                <div className="form-input-container">
                  <input
                    id="meter-label-input"
                    type="text"
                    value={meterForm.meter_label}
                    onChange={(e) => setMeterForm((prev) => ({ ...prev, meter_label: e.target.value }))}
                    placeholder="e.g. Bay 01 Charger"
                    required
                  />
                </div>
              </div>
            </div>

            <div className="form-row-grid">
              <div className="form-group">
                <label htmlFor="meter-group-input">Zone / Group</label>
                <div className="form-input-container">
                  <input
                    id="meter-group-input"
                    type="text"
                    value={meterForm.meter_group}
                    onChange={(e) => setMeterForm((prev) => ({ ...prev, meter_group: e.target.value }))}
                    placeholder="e.g. Zone A"
                  />
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="meter-serial-input">Serial #</label>
                <div className="form-input-container">
                  <input
                    id="meter-serial-input"
                    type="text"
                    value={meterForm.serial_number}
                    onChange={(e) => setMeterForm((prev) => ({ ...prev, serial_number: e.target.value }))}
                    placeholder="Optional"
                  />
                </div>
              </div>
            </div>

            <div className="form-row-grid">
              <div className="form-group">
                <label htmlFor="meter-unit-select">Unit</label>
                <div className="form-input-container">
                  <BaseDropdown
                    id="meter-unit-select"
                    value={meterForm.unit}
                    onChange={(val) => setMeterForm((prev) => ({ ...prev, unit: val || 'kWh' }))}
                    options={METER_UNITS}
                    mode="single"
                    searchable={false}
                    sheetTitle="Meter Unit"
                  />
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="meter-mult-input">Multiplier</label>
                <div className="form-input-container">
                  <input
                    id="meter-mult-input"
                    type="number"
                    step="any"
                    min="0.0001"
                    inputMode="decimal"
                    value={meterForm.multiplier}
                    onChange={(e) => setMeterForm((prev) => ({ ...prev, multiplier: e.target.value }))}
                    required
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="halo-button"
              onClick={() => setIsAddModalOpen(false)}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" className="halo-button" disabled={saving}>
              {saving ? 'Adding...' : '+ Add Meter'}
            </button>
          </div>
        </form>
      </TaskModal>

      {/* Bulk Paste / CSV Import Modal */}
      <HubMeterBulkImportModal
        isOpen={isBulkOpen}
        onClose={() => setIsBulkOpen(false)}
        hub={selectedHub}
        existingMeters={meters}
        allKnownSerials={allKnownSerials}
        partners={partners}
        userId={user?.id || null}
        onImported={(inserted) => {
          setMeters((prev) => [...prev, ...inserted]);
          flashSuccess(`Imported ${inserted.length} meter${inserted.length === 1 ? '' : 's'} into ${selectedHub?.name}.`);
        }}
      />

      {/* Guided Meter Lifecycle & History Modal */}
      <HubMeterLifecycleModal
        mode={lifecycleModal.mode}
        meter={lifecycleModal.meter}
        hubs={hubs}
        partners={partners}
        userId={user?.id || null}
        onClose={() => setLifecycleModal({ mode: null, meter: null })}
        onSuccess={handleLifecycleSuccess}
      />
    </div>
  );
};

export default HubMetersSetup;
