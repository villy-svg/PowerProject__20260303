import React, { useState, useEffect, useMemo, useCallback, useRef, useImperativeHandle } from 'react';
import TaskModal from '../../components/modals/TaskModal';
import BaseDropdown from '../../components/ui/BaseDropdown';
import StatusMsg from '../../components/ui/StatusMsg';
import { IconSearch, IconX, IconPlus, IconSettings, IconClock, IconCopy } from '../../components/ui/Icons';
import { BoardViewToggle } from '../../components/ui/board-menu';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import { billingPartnerService } from '../../services/billing/billingPartnerService';
import {
  billingMeterService,
  METER_UNITS,
  normalizeMeterCode,
  normalizeMappedMachines,
  getMappedMachines,
} from '../../services/billing/billingMeterService';
import HubMeterBulkImportModal from './HubMeterBulkImportModal';
import HubMeterLifecycleModal from './HubMeterLifecycleModal';
import BillingAccessDenied from './BillingAccessDenied';
import '../../styles/ManagementForms.css';
import '../../components/ui/SearchBar.css';
import './BillingDirectory.css';
import './HubMetersSetup.css';

const ALL_HUBS_VALUE = '__all__';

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
  mapped_machines_text: '',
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
  const isMasterAdmin = user?.roleId === 'master_admin';
  const canViewSetup =
    permissions?.canAccessMeterSetup !== false &&
    (permissions?.canReadMeterSetup ?? permissions?.canRead) !== false;
  const canCreateSetup = Boolean(
    (permissions?.canCreateMeterSetup ?? permissions?.canCreate) || isMasterAdmin
  );
  const canUpdateSetup = Boolean(
    (permissions?.canUpdateMeterSetup ?? permissions?.canUpdate) || isMasterAdmin
  );

  const [hubs, setHubs] = useState([]);
  const [partners, setPartners] = useState([]);
  const [selectedHubId, setSelectedHubId] = useState(ALL_HUBS_VALUE);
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

  // Filters, sorting & modals
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [sortConfig, setSortConfig] = useState({ key: 'meter', dir: 'asc' });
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
    if (!canViewSetup) return;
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
        setHubs(hubRes.value || []);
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
  }, [canViewSetup]);

  const loadMeters = useCallback(async () => {
    if (!canViewSetup) return;
    setLoadingMeters(true);
    setError('');
    try {
      const targetHubId =
        statusLens === 'active' && selectedHubId !== ALL_HUBS_VALUE
          ? selectedHubId
          : null;
      const rows = await billingMeterService.listMeters({
        hubId: targetHubId,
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
  }, [canViewSetup, selectedHubId, statusLens]);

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

  const hubFilterOptions = useMemo(
    () => [{ value: ALL_HUBS_VALUE, label: 'All Hubs' }, ...hubOptions],
    [hubOptions]
  );

  const placementOptions = useMemo(
    () => [
      ...hubOptions,
      { value: '__spare__', label: 'Spare Pool (Unassigned)' },
    ],
    [hubOptions]
  );

  const isAllHubsView = statusLens === 'active' && selectedHubId === ALL_HUBS_VALUE;

  const selectedHub = useMemo(
    () => (selectedHubId === ALL_HUBS_VALUE ? null : hubs.find((h) => h.id === selectedHubId) || null),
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

  const inlinePartnerOptions = useMemo(
    () => [
      { value: '', label: 'None' },
      ...partners
        .filter((p) => p.is_active)
        .map((p) => ({
          value: p.id,
          label: p.partner_code || p.partner_name,
        })),
    ],
    [partners]
  );

  const toggleSort = (key) => {
    setSortConfig((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: 'asc' }
    );
  };

  const filteredMeters = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = !q
      ? meters
      : meters.filter((m) =>
          [
            m.meter_code,
            m.meter_label,
            m.meter_group,
            m.serial_number,
            m.default_partner?.partner_name,
            m.default_partner?.partner_code,
            m.hub?.name,
            m.hub?.hub_code,
            m.retired_reason,
            ...getMappedMachines(m),
          ]
            .filter(Boolean)
            .some((val) => String(val).toLowerCase().includes(q))
        );

    const getSortValue = (m) => {
      switch (sortConfig.key) {
        case 'hub':
          return m.hub?.hub_code || m.hub?.name || '';
        case 'partner':
          return m.default_partner?.partner_code || m.default_partner?.partner_name || '';
        case 'unit':
          return `${m.unit || 'kWh'} ${m.multiplier ?? 1}`;
        case 'retired_reason':
          return m.retired_reason || '';
        case 'meter':
        default:
          return m.serial_number || m.meter_code || '';
      }
    };

    const dirMultiplier = sortConfig.dir === 'desc' ? -1 : 1;
    return list.slice().sort((a, b) => {
      const av = String(getSortValue(a));
      const bv = String(getSortValue(b));
      return av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' }) * dirMultiplier;
    });
  }, [meters, search, sortConfig]);

  const openAddModal = useCallback(() => {
    setModalError('');
    const defaultHubId =
      statusLens === 'spare'
        ? '__spare__'
        : selectedHubId && selectedHubId !== ALL_HUBS_VALUE
          ? selectedHubId
          : (hubs[0]?.id || '__spare__');
    setMeterForm({
      ...INITIAL_METER_FORM,
      hub_id: defaultHubId,
    });
    setIsAddModalOpen(true);
  }, [statusLens, selectedHubId, hubs]);

  useImperativeHandle(
    actionsRef,
    () => ({
      openAddModal,
      openBulkImport: () => setIsBulkOpen(true),
    }),
    [openAddModal]
  );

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
        mapped_machines: normalizeMappedMachines(meterForm.mapped_machines_text),
        created_by: user?.id || null,
      });

      const matchesCurrentView =
        (isSpare && statusLens === 'spare') ||
        (!isSpare && statusLens === 'active' && (selectedHubId === ALL_HUBS_VALUE || targetHubId === selectedHubId));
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

  const handleLifecycleSuccess = () => {
    loadMeters();
    flashSuccess('Meter updated.');
  };

  const handleDuplicateMeter = (sourceMeter) => {
    if (!sourceMeter) return;
    setLifecycleModal({ mode: null, meter: null });
    setModalError('');
    setMeterForm({
      hub_id: sourceMeter.hub_id || '__spare__',
      meter_code: '',
      meter_label: sourceMeter.meter_label || '',
      meter_group: sourceMeter.meter_group || '',
      serial_number: '',
      default_tentative_partner_id: sourceMeter.default_tentative_partner_id || '',
      unit: sourceMeter.unit || 'kWh',
      multiplier: String(sourceMeter.multiplier ?? 1),
      mapped_machines_text: getMappedMachines(sourceMeter).join(', '),
    });
    setIsAddModalOpen(true);
  };

  const renderSortHeader = (key, label, className = '') => {
    const isActive = sortConfig.key === key;
    return (
      <th
        className={className || undefined}
        aria-sort={isActive ? (sortConfig.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      >
        <button
          type="button"
          className={`hub-meter-sort-btn ${isActive ? 'is-active' : ''}`}
          onClick={() => toggleSort(key)}
        >
          <span>{label}</span>
          <span className="hub-meter-sort-icon" aria-hidden="true">
            {isActive ? (sortConfig.dir === 'asc' ? '↑' : '↓') : '↕'}
          </span>
        </button>
      </th>
    );
  };

  if (!canViewSetup) {
    return (
      <BillingAccessDenied message="You do not have permission to access Meter Setup. Contact your Master Admin to request Billing → Meter Setup access." />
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
        <div className="billing-dir-toolbar billing-dir-toolbar--divided">
          <div className="billing-dir-toolbar-group">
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
              <div className="form-input-container billing-dir-compact-select hub-meters-hub-picker">
                <BaseDropdown
                  id="hub-meters-hub-select"
                  value={selectedHubId}
                  onChange={(val) => setSelectedHubId(val || ALL_HUBS_VALUE)}
                  options={hubFilterOptions}
                  mode="single"
                  searchable={true}
                  disabled={loadingBoot}
                  sheetTitle="Filter by Charging Hub"
                  placeholder={loadingBoot ? 'Loading hubs...' : 'All Hubs'}
                />
              </div>
            )}
          </div>

          <div className="billing-dir-toolbar-group">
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

            {canCreateSetup && (!hideDesktopHeaderActions || isMobile) && (
              <div className="hub-meters-toolbar-actions">
                <button
                  type="button"
                  className="halo-button billing-dir-toolbar-btn"
                  onClick={() => setIsBulkOpen(true)}
                >
                  Bulk Import
                </button>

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
          <span className="billing-dir-muted">
            {statusLens === 'active'
              ? `${isAllHubsView ? 'All Hubs' : (selectedHub?.name || 'Selected Hub')} · ${filteredMeters.length} active`
              : statusLens === 'spare'
                ? `Spare Pool · ${filteredMeters.length} unassigned`
                : `Retired / Spoilt · ${filteredMeters.length}`}
          </span>
        </div>

        {loadingBoot || loadingMeters ? (
          <p className="billing-dir-empty">Loading meters...</p>
        ) : filteredMeters.length === 0 ? (
          <p className="billing-dir-empty">
            {statusLens === 'active'
              ? isAllHubsView
                ? 'No active meters configured yet. Click Add Meter above.'
                : 'No active meters for this hub yet. Click Add Meter or Bulk Import above.'
              : statusLens === 'spare'
                ? 'No meters currently in the Spare Pool.'
                : 'No retired/spoilt meters recorded.'}
          </p>
        ) : isMobile ? (
          <div className="hub-meters-mobile-stack">
            {filteredMeters.map((meter) => {
              const primaryId = meter.serial_number || meter.meter_code;
              const subParts = [
                meter.serial_number && meter.meter_code !== meter.serial_number ? meter.meter_code : null,
                meter.meter_label,
                meter.meter_group,
              ].filter(Boolean);

              return (
                <article key={meter.id} className={`hub-meter-mobile-card ${meter.status === 'spoilt_retired' ? 'is-retired' : ''}`}>
                  <div className="u-flex-between">
                    <div className="u-flex-wrap-gap-8 u-items-center">
                      {isAllHubsView && (meter.hub?.hub_code || meter.hub?.name) && (
                        <span className="badge-base">{meter.hub?.hub_code || meter.hub?.name}</span>
                      )}
                      <h4 className="hub-meter-mobile-label">{primaryId}</h4>
                    </div>
                    <div className="u-flex-wrap-gap-8 u-items-center">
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
                      {canCreateSetup && (
                        <button
                          type="button"
                          className="hub-meter-gear-btn"
                          aria-label={`Duplicate ${primaryId}`}
                          title="Duplicate meter"
                          onClick={() => handleDuplicateMeter(meter)}
                        >
                          <IconCopy size={15} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="hub-meter-gear-btn"
                        aria-label={!canUpdateSetup || meter.status === 'spoilt_retired' ? `History ${primaryId}` : `Manage ${primaryId}`}
                        title={!canUpdateSetup || meter.status === 'spoilt_retired' ? 'Assignment history' : 'Manage meter'}
                        onClick={() =>
                          setLifecycleModal({
                            mode: !canUpdateSetup || meter.status === 'spoilt_retired' ? 'history' : 'edit',
                            meter,
                          })
                        }
                      >
                        {!canUpdateSetup || meter.status === 'spoilt_retired' ? <IconClock size={16} /> : <IconSettings size={16} />}
                      </button>
                    </div>
                  </div>

                  {subParts.length > 0 && (
                    <span className="billing-dir-muted">{subParts.join(' · ')}</span>
                  )}

                  {(() => {
                    const mobileMachines = getMappedMachines(meter);
                    return mobileMachines.length > 0 ? (
                      <div className="u-flex-wrap-gap-8">
                        {mobileMachines.map((machine) => (
                          <span key={machine} className="badge-base">
                            {machine}
                          </span>
                        ))}
                      </div>
                    ) : null;
                  })()}

                  <div className="hub-meter-mobile-meta">
                    <span>{meter.unit || 'kWh'} · ×{meter.multiplier ?? 1}</span>
                    {meter.default_partner?.partner_code && (
                      <span className="badge-base">{meter.default_partner.partner_code}</span>
                    )}
                  </div>

                  {meter.status === 'spoilt_retired' && meter.retired_reason && (
                    <p className="hub-meter-retired-note">Retired: {meter.retired_reason}</p>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="billing-dir-table-wrap">
            <table className="billing-dir-table hub-meters-table">
              <thead>
                <tr>
                  {isAllHubsView && renderSortHeader('hub', 'Hub', 'hub-meter-col-hub')}
                  {renderSortHeader('meter', 'Meter')}
                  {renderSortHeader('partner', 'Partner', 'hub-meter-col-partner')}
                  {renderSortHeader('unit', 'Unit', 'hub-meter-col-unit')}
                  {statusLens === 'spoilt_retired' && renderSortHeader('retired_reason', 'Retired Reason')}
                  <th className="hub-meter-col-actions">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredMeters.map((meter, idx) => {
                  const openUpward = filteredMeters.length > 2 && idx >= filteredMeters.length - 2;
                  const primarySerial = meter.serial_number || meter.meter_code;
                  const showDistinctCode =
                    Boolean(meter.serial_number) && meter.meter_code !== meter.serial_number;
                  const metaParts = [
                    showDistinctCode ? meter.meter_code : null,
                    meter.meter_label,
                    meter.meter_group,
                  ].filter(Boolean);

                  const mappedMachines = getMappedMachines(meter);
                  return (
                    <tr key={meter.id} className={meter.status === 'spoilt_retired' ? 'is-muted' : ''}>
                      {isAllHubsView && (
                        <td>
                          <span className="badge-base">
                            {meter.hub?.hub_code || meter.hub?.name || '—'}
                          </span>
                        </td>
                      )}
                      <td>
                        <div className="hub-meter-label-cell">
                          <span className="hub-meter-name hub-meter-serial-primary">{primarySerial}</span>
                          {metaParts.length > 0 && (
                            <span className="billing-dir-muted">{metaParts.join(' · ')}</span>
                          )}
                          {mappedMachines.length > 0 && (
                            <div className="u-flex-wrap-gap-8">
                              {mappedMachines.map((machine) => (
                                <span key={machine} className="badge-base">
                                  {machine}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </td>
                      <td>
                        {!canUpdateSetup || meter.status === 'spoilt_retired' ? (
                          <span className="badge-base">
                            {meter.default_partner?.partner_code || meter.default_partner?.partner_name || '—'}
                          </span>
                        ) : (
                          <div className="hub-meter-partner-inline">
                            <BaseDropdown
                              id={`meter-partner-${meter.id}`}
                              value={meter.default_tentative_partner_id || ''}
                              onChange={(val) => handleInlinePartnerChange(meter, val)}
                              options={inlinePartnerOptions}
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
                      <td className="billing-dir-mono">
                        {meter.unit || 'kWh'} · ×{meter.multiplier ?? 1}
                      </td>
                      {statusLens === 'spoilt_retired' && (
                        <td className="hub-meter-retired-cell">{meter.retired_reason || '—'}</td>
                      )}
                      <td className="hub-meter-actions-cell">
                        {canCreateSetup && (
                          <button
                            type="button"
                            className="hub-meter-gear-btn"
                            aria-label={`Duplicate ${primarySerial}`}
                            title="Duplicate meter"
                            onClick={() => handleDuplicateMeter(meter)}
                          >
                            <IconCopy size={15} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="hub-meter-gear-btn"
                          aria-label={!canUpdateSetup || meter.status === 'spoilt_retired' ? `History ${primarySerial}` : `Manage ${primarySerial}`}
                          title={!canUpdateSetup || meter.status === 'spoilt_retired' ? 'Assignment history' : 'Manage meter'}
                          onClick={() =>
                            setLifecycleModal({
                              mode: !canUpdateSetup || meter.status === 'spoilt_retired' ? 'history' : 'edit',
                              meter,
                            })
                          }
                        >
                          {!canUpdateSetup || meter.status === 'spoilt_retired' ? <IconClock size={16} /> : <IconSettings size={16} />}
                        </button>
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
          <div className="modal-content-area billing-modal-body">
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

            <div className="form-group">
              <label htmlFor="meter-machines-input">Mapped Machines (comma or | separated)</label>
              <div className="form-input-container">
                <input
                  id="meter-machines-input"
                  type="text"
                  value={meterForm.mapped_machines_text}
                  onChange={(e) =>
                    setMeterForm((prev) => ({ ...prev, mapped_machines_text: e.target.value }))
                  }
                  placeholder="e.g. CHG-01, CHG-02, SWAP-03"
                />
              </div>
              {(() => {
                const previewMachines = normalizeMappedMachines(meterForm.mapped_machines_text);
                return previewMachines.length > 0 ? (
                  <div className="u-flex-wrap-gap-8">
                    {previewMachines.map((machine) => (
                      <span key={machine} className="badge-base">
                        {machine}
                      </span>
                    ))}
                  </div>
                ) : null;
              })()}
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

      {/* Bulk Paste / CSV Import Modal (By Hub, By Partner across Hubs, or Multi-Hub Sheet) */}
      <HubMeterBulkImportModal
        isOpen={isBulkOpen}
        onClose={() => setIsBulkOpen(false)}
        hub={selectedHub}
        hubs={hubs}
        existingMeters={meters}
        allKnownSerials={allKnownSerials}
        partners={partners}
        userId={user?.id || null}
        onImported={(inserted) => {
          loadMeters();
          flashSuccess(`Imported ${inserted.length} meter${inserted.length === 1 ? '' : 's'}.`);
        }}
      />

      {/* Guided Meter Lifecycle & History Modal */}
      <HubMeterLifecycleModal
        mode={lifecycleModal.mode}
        meter={lifecycleModal.meter}
        hubs={hubs}
        partners={partners}
        userId={user?.id || null}
        readOnly={!canUpdateSetup}
        onClose={() => setLifecycleModal({ mode: null, meter: null })}
        onSuccess={handleLifecycleSuccess}
        onDuplicate={canCreateSetup ? handleDuplicateMeter : null}
      />
    </div>
  );
};

export default HubMetersSetup;
