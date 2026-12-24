import React, { useState, useEffect, useMemo, useCallback, useRef, useImperativeHandle } from 'react';
import BaseDropdown from '../../components/ui/BaseDropdown';
import StatusMsg from '../../components/ui/StatusMsg';
import { IconPlus } from '../../components/ui/Icons';
import { BoardViewToggle } from '../../components/ui/board-menu';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import { billingPartnerService } from '../../services/billing/billingPartnerService';
import {
  billingMeterService,
  normalizeMappedMachines,
  getMappedMachines,
} from '../../services/billing/billingMeterService';
import HubMeterBulkImportModal from './HubMeterBulkImportModal';
import HubMeterLifecycleModal from './HubMeterLifecycleModal';
import BillingAccessDenied from './BillingAccessDenied';
import BillingAccordionCard from './BillingAccordionCard';
import BillingSearchInput from './components/BillingSearchInput';
import AddMeterModal from './components/AddMeterModal';
import HubMetersList from './components/HubMetersList';
import {
  buildActivePartnerOptions,
  canAccessMeterSetup,
  canCreateMeters,
  canUpdateMeters,
} from './utils/billingFormatters';
import {
  UNASSIGNED_PARTNER_VALUE,
  buildMeterGroups,
} from './utils/meterGrouping';
import '../../styles/ManagementForms.css';
import './BillingDirectory.css';
import './HubMetersSetup.css';

const ALL_HUBS_VALUE = '__all__';
const ALL_PARTNERS_VALUE = '__all__';

const STATUS_LENS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'spare', label: 'Spare' },
  { value: 'spoilt_retired', label: 'Retired' },
];

const GROUP_BY_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'by_hub', label: 'By Hub' },
  { value: 'by_partner', label: 'By Partner' },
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
  const canViewSetup = canAccessMeterSetup(permissions);
  const canCreateSetup = canCreateMeters(permissions, user);
  const canUpdateSetup = canUpdateMeters(permissions, user);

  const [hubs, setHubs] = useState([]);
  const [partners, setPartners] = useState([]);
  const [selectedHubId, setSelectedHubId] = useState(ALL_HUBS_VALUE);
  const [selectedPartnerId, setSelectedPartnerId] = useState(ALL_PARTNERS_VALUE);
  const [statusLens, setStatusLens] = useState('active');
  const [groupBy, setGroupBy] = useState('all');
  const [expandedGroups, setExpandedGroups] = useState({});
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

  // Filter dropdown options for Partner scoping (mirrors MeterReadingsNavigator)
  const partnerFilterOptions = useMemo(
    () =>
      buildActivePartnerOptions(partners, {
        includeAllLabel: 'All Partners',
        allValue: ALL_PARTNERS_VALUE,
        includeUnassignedLabel: 'Unassigned',
        unassignedValue: UNASSIGNED_PARTNER_VALUE,
        labelMode: 'name',
      }),
    [partners]
  );

  const selectedPartner = useMemo(
    () =>
      selectedPartnerId === ALL_PARTNERS_VALUE || selectedPartnerId === UNASSIGNED_PARTNER_VALUE
        ? null
        : partners.find((p) => p.id === selectedPartnerId) || null,
    [partners, selectedPartnerId]
  );

  const hasActiveScopeFilters =
    (statusLens !== 'spare' && selectedHubId !== ALL_HUBS_VALUE) ||
    selectedPartnerId !== ALL_PARTNERS_VALUE;

  const partnerOptions = useMemo(
    () => buildActivePartnerOptions(partners, { includeNoneLabel: 'None' }),
    [partners]
  );

  const inlinePartnerOptions = useMemo(
    () => buildActivePartnerOptions(partners, { includeNoneLabel: 'None', labelMode: 'code' }),
    [partners]
  );

  const toggleSort = useCallback((key) => {
    setSortConfig((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: 'asc' }
    );
  }, []);

  const filteredMeters = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = meters.filter((m) => {
      if (statusLens !== 'spare' && selectedHubId !== ALL_HUBS_VALUE && m.hub_id !== selectedHubId) {
        return false;
      }
      if (selectedPartnerId === UNASSIGNED_PARTNER_VALUE) {
        if (m.default_tentative_partner_id) return false;
      } else if (selectedPartnerId !== ALL_PARTNERS_VALUE) {
        if (m.default_tentative_partner_id !== selectedPartnerId) return false;
      }
      if (!q) return true;
      return [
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
        .some((val) => String(val).toLowerCase().includes(q));
    });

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
  }, [meters, search, sortConfig, statusLens, selectedHubId, selectedPartnerId]);

  const groupedMeters = useMemo(
    () => buildMeterGroups(filteredMeters, groupBy),
    [filteredMeters, groupBy]
  );

  const toggleGroupExpand = useCallback((key) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const allGroupsExpanded =
    groupedMeters.length > 0 && groupedMeters.every((g) => Boolean(expandedGroups[g.key]));

  const handleToggleAllGroups = useCallback(() => {
    setExpandedGroups(
      allGroupsExpanded ? {} : Object.fromEntries(groupedMeters.map((g) => [g.key, true]))
    );
  }, [allGroupsExpanded, groupedMeters]);

  const handleResetScopeFilters = useCallback(() => {
    setSelectedHubId(ALL_HUBS_VALUE);
    setSelectedPartnerId(ALL_PARTNERS_VALUE);
  }, []);

  const openAddModal = useCallback(() => {
    setModalError('');
    const defaultHubId =
      statusLens === 'spare'
        ? '__spare__'
        : selectedHubId && selectedHubId !== ALL_HUBS_VALUE
          ? selectedHubId
          : (hubs[0]?.id || '__spare__');
    const defaultPartnerId =
      selectedPartnerId &&
      selectedPartnerId !== ALL_PARTNERS_VALUE &&
      selectedPartnerId !== UNASSIGNED_PARTNER_VALUE
        ? selectedPartnerId
        : '';
    setMeterForm({
      ...INITIAL_METER_FORM,
      hub_id: defaultHubId,
      default_tentative_partner_id: defaultPartnerId,
    });
    setIsAddModalOpen(true);
  }, [statusLens, selectedHubId, selectedPartnerId, hubs]);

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

  const handleInlinePartnerChange = useCallback(async (meter, nextPartnerId) => {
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
  }, [busyMeterId]);

  const handleLifecycleSuccess = () => {
    loadMeters();
    flashSuccess('Meter updated.');
  };

  const handleDuplicateMeter = useCallback((sourceMeter) => {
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
  }, []);

  const handleOpenLifecycle = useCallback((mode, meter) => {
    setLifecycleModal({ mode, meter });
  }, []);

  if (!canViewSetup) {
    return (
      <BillingAccessDenied message="You do not have permission to access Meter Setup. Contact your Master Admin to request Billing → Meter Setup access." />
    );
  }

  const scopeSummaryParts = [];
  if (statusLens === 'active') {
    scopeSummaryParts.push(isAllHubsView ? 'All Hubs' : (selectedHub?.name || 'Selected Hub'));
  } else if (statusLens === 'spare') {
    scopeSummaryParts.push('Spare Pool');
  } else {
    scopeSummaryParts.push(selectedHub ? `Retired · ${selectedHub.name}` : 'Retired / Spoilt');
  }
  if (selectedPartnerId === UNASSIGNED_PARTNER_VALUE) {
    scopeSummaryParts.push('Unassigned Partner');
  } else if (selectedPartner) {
    scopeSummaryParts.push(selectedPartner.partner_name);
  }
  scopeSummaryParts.push(
    statusLens === 'active'
      ? `${filteredMeters.length} active`
      : statusLens === 'spare'
        ? `${filteredMeters.length} unassigned`
        : `${filteredMeters.length}`
  );
  if (groupBy !== 'all' && groupedMeters.length > 0) {
    const unitLabel = groupBy === 'by_hub' ? 'hub' : 'partner';
    scopeSummaryParts.push(`${groupedMeters.length} ${unitLabel}${groupedMeters.length === 1 ? '' : 's'}`);
  }

  const sharedListProps = {
    isMobile,
    statusLens,
    sortConfig,
    canCreateSetup,
    canUpdateSetup,
    inlinePartnerOptions,
    busyMeterId,
    onToggleSort: toggleSort,
    onInlinePartnerChange: handleInlinePartnerChange,
    onDuplicateMeter: handleDuplicateMeter,
    onOpenLifecycle: handleOpenLifecycle,
  };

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

            <BoardViewToggle
              options={GROUP_BY_OPTIONS}
              value={groupBy}
              onChange={(next) => {
                setGroupBy(next);
                setExpandedGroups({});
              }}
              ariaLabel="Group meters by"
            />
          </div>

          <div className="billing-dir-toolbar-group">
            {statusLens !== 'spare' && (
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

            <div className="form-input-container billing-dir-compact-select hub-meters-partner-picker">
              <BaseDropdown
                id="hub-meters-partner-select"
                value={selectedPartnerId}
                onChange={(val) => setSelectedPartnerId(val || ALL_PARTNERS_VALUE)}
                options={partnerFilterOptions}
                mode="single"
                searchable={true}
                disabled={loadingBoot}
                sheetTitle="Filter by Partner"
                placeholder="All Partners"
              />
            </div>

            <BillingSearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search meters..."
              ariaLabel="Search hub meters"
              className="hub-meters-search-pill"
            />

            {canCreateSetup && (!hideDesktopHeaderActions || isMobile) && (
              <div className="hub-meters-toolbar-actions">
                <button
                  type="button"
                  className="billing-ghost-btn billing-dir-toolbar-btn"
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
          <span className="billing-dir-muted">{scopeSummaryParts.join(' · ')}</span>

          <div className="hub-meters-list-header-actions">
            {hasActiveScopeFilters && (
              <button
                type="button"
                className="billing-dir-text-btn billing-dir-text-btn--danger"
                onClick={handleResetScopeFilters}
              >
                Reset Filters
              </button>
            )}
            {groupBy !== 'all' && groupedMeters.length > 0 && (
              <button
                type="button"
                className="billing-dir-text-btn"
                onClick={handleToggleAllGroups}
              >
                {allGroupsExpanded ? 'Collapse All' : 'Expand All'}
              </button>
            )}
          </div>
        </div>

        {loadingBoot || loadingMeters ? (
          <p className="billing-dir-empty">Loading meters...</p>
        ) : filteredMeters.length === 0 ? (
          <p className="billing-dir-empty">
            {hasActiveScopeFilters || search.trim()
              ? 'No meters match the current filters.'
              : statusLens === 'active'
                ? 'No active meters configured yet. Click Add Meter above.'
                : statusLens === 'spare'
                  ? 'No meters currently in the Spare Pool.'
                  : 'No retired/spoilt meters recorded.'}
          </p>
        ) : groupBy !== 'all' ? (
          <div className="billing-dir-accordion-list">
            {groupedMeters.map((group) => (
              <BillingAccordionCard
                key={group.key}
                badge={group.badge}
                title={group.name}
                rightText={`${group.meters.length} meter${group.meters.length === 1 ? '' : 's'}`}
                meta={<span>{group.metaText}</span>}
                isOpen={Boolean(expandedGroups[group.key])}
                onToggle={() => toggleGroupExpand(group.key)}
              >
                <HubMetersList
                  rows={group.meters}
                  showHub={groupBy === 'by_partner' && statusLens !== 'spare'}
                  {...sharedListProps}
                />
              </BillingAccordionCard>
            ))}
          </div>
        ) : (
          <HubMetersList rows={filteredMeters} showHub={isAllHubsView} {...sharedListProps} />
        )}
      </section>

      <AddMeterModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        meterForm={meterForm}
        setMeterForm={setMeterForm}
        placementOptions={placementOptions}
        partnerOptions={partnerOptions}
        modalError={modalError}
        saving={saving}
        onSubmit={handleAddMeter}
      />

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
