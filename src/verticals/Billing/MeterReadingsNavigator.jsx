import React, { useState, useEffect, useMemo, useCallback, useImperativeHandle } from 'react';
import BaseDropdown from '../../components/ui/BaseDropdown';
import StatusMsg from '../../components/ui/StatusMsg';
import { IconSearch, IconX, IconBell, IconWarning } from '../../components/ui/Icons';
import { BoardViewToggle, BoardFilterPill, BoardFilterGroup } from '../../components/ui/board-menu';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import { billingPartnerService } from '../../services/billing/billingPartnerService';
import { getMappedMachines } from '../../services/billing/billingMeterService';
import {
  billingMeterReadingsService,
  BILLING_PERIOD_MODES,
  READING_STATUS_BADGE,
  getDefaultBillingMonthIST,
  getPeriodDateBounds,
  getEffectiveReadingValue,
  getEffectivePartner,
  hasAnomalies,
  isEditedByChecker,
  computeNavigatorMetrics,
  groupMetersByHub,
  groupReadingsByPartner,
  groupReadingsByMonth,
  buildReadingsCsv,
} from '../../services/billing/billingMeterReadingsService';
import MeterHistoryModal from './MeterHistoryModal';
import MeterReadingsBulkImportModal from './MeterReadingsBulkImportModal';
import '../../styles/ManagementForms.css';
import '../../components/ui/SearchBar.css';
import './BillingDirectory.css';
import './MeterReadingsNavigator.css';

const LENS_OPTIONS = [
  { value: 'by_hub', label: 'By Hub' },
  { value: 'by_partner', label: 'By Partner' },
  { value: 'by_month', label: 'By Month' },
  { value: 'ledger', label: 'All Readings' },
];

const STATUS_FILTER_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'pending_approval', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'revision_requested', label: 'Revision Needed' },
  { value: 'rejected', label: 'Rejected' },
];

const CYCLE_MODE_STORAGE_KEY = 'powerpod_billing_cycle_mode';

const readSavedCycleMode = () => {
  try {
    const saved = localStorage.getItem(CYCLE_MODE_STORAGE_KEY);
    if (saved === 'first_to_first' || saved === 'calendar') return saved;
  } catch {
    // Ignore storage unavailability
  }
  return 'first_to_first';
};

const formatUnits = (val) =>
  Math.round(Number(val || 0)).toLocaleString('en-IN', { maximumFractionDigits: 0 });

/**
 * MeterReadingsNavigator (Sub-Runbook 1E)
 *
 * All-hubs command center with live KPI strip, 3 switchable lenses
 * (By Hub / By Partner / All Readings Ledger), Missing Meters drill-down,
 * Meter History modal, and CSV export. Zero Zoho or Google Sheets calls.
 */
const MeterReadingsNavigator = ({
  user = null,
  defaultLens = 'by_hub',
  actionsRef = null,
  hideDesktopExport = false,
}) => {
  const { isMobile } = useLayoutShell();
  const isMasterAdmin = user?.roleId === 'master_admin';

  const [applied, setApplied] = useState(() => ({
    lens: defaultLens,
    periodMode: 'month',
    billingMonth: getDefaultBillingMonthIST(),
    cycleMode: readSavedCycleMode(),
    hubFilter: '',
    partnerFilter: '',
  }));
  const [draft, setDraft] = useState(applied);
  const [applyTick, setApplyTick] = useState(0);
  const { lens, periodMode, billingMonth, cycleMode, hubFilter, partnerFilter } = applied;
  const [showMissingOnly, setShowMissingOnly] = useState(false);

  const [activeMeters, setActiveMeters] = useState([]);
  const [partners, setPartners] = useState([]);
  const [readings, setReadings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Ledger quick filters & search
  const [statusFilter, setStatusFilter] = useState('all');
  const [anomaliesOnly, setAnomaliesOnly] = useState(false);
  const [editedOnly, setEditedOnly] = useState(false);
  const [notSharedOnly, setNotSharedOnly] = useState(false);
  const [includeSuperseded, setIncludeSuperseded] = useState(false);
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  // Expandable hub/partner accordions, history modal & master_admin bulk import / undo
  const [expandedIds, setExpandedIds] = useState({});
  const [selectedMeter, setSelectedMeter] = useState(null);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [bulkImportTab, setBulkImportTab] = useState('import');
  const [lastImportBatch, setLastImportBatch] = useState(null);
  const [undoingLastBatch, setUndoingLastBatch] = useState(false);
  const [statusNotice, setStatusNotice] = useState(null);

  const hasPendingChanges =
    applied.lens !== draft.lens ||
    applied.periodMode !== draft.periodMode ||
    applied.billingMonth !== draft.billingMonth ||
    applied.cycleMode !== draft.cycleMode ||
    applied.hubFilter !== draft.hubFilter ||
    applied.partnerFilter !== draft.partnerFilter;

  const activeDateBounds = useMemo(
    () => getPeriodDateBounds({ periodMode, billingMonth, cycleMode }),
    [periodMode, billingMonth, cycleMode]
  );

  const activePeriodText = periodMode === 'month' ? billingMonth : activeDateBounds.label;

  const activeMobileFilterCount =
    (applied.hubFilter ? 1 : 0) +
    (applied.partnerFilter ? 1 : 0) +
    (applied.periodMode !== 'month' ? 1 : 0);

  const handleDraftLensChange = useCallback((nextLens) => {
    const next = {
      ...draft,
      lens: nextLens,
      periodMode: nextLens === 'by_month' && draft.periodMode === 'month' ? 'all' : draft.periodMode,
    };
    setDraft(next);
    if (isMobile) {
      setShowMissingOnly(false);
      setApplied(next);
      setApplyTick((n) => n + 1);
    }
  }, [draft, isMobile]);

  const fetchNavigatorData = useCallback(async () => {
    const { fromDate, toDate } = activeDateBounds;
    return Promise.allSettled([
      billingMeterReadingsService.listAllActiveMeters(),
      billingPartnerService.listPartners({ includeInactive: true }),
      billingMeterReadingsService.listReadings({
        fromDate,
        toDate,
        hubId: hubFilter || null,
        partnerId: partnerFilter || null,
        includeSuperseded,
        limit: periodMode === 'month' ? 500 : 2000,
      }),
    ]);
  }, [activeDateBounds, hubFilter, partnerFilter, includeSuperseded, periodMode, applyTick]);

  const applyNavigatorResults = useCallback(([metersRes, partnersRes, readingsRes]) => {
    if (metersRes.status === 'fulfilled') setActiveMeters(metersRes.value);
    if (partnersRes.status === 'fulfilled') setPartners(partnersRes.value);
    if (readingsRes.status === 'fulfilled') {
      setReadings(readingsRes.value);
      setError('');
    } else {
      setError(readingsRes.reason?.message || 'Unable to load meter readings');
    }
    setLoading(false);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    const results = await fetchNavigatorData();
    applyNavigatorResults(results);
  }, [fetchNavigatorData, applyNavigatorResults]);

  const handleApplyFilters = useCallback(() => {
    setShowMissingOnly(false);
    try {
      localStorage.setItem(CYCLE_MODE_STORAGE_KEY, draft.cycleMode);
    } catch {
      // Ignore storage write errors
    }
    setLoading(true);
    setApplied({ ...draft });
    setApplyTick((n) => n + 1);
    if (isMobile) setMobileFiltersOpen(false);
  }, [draft, isMobile]);

  useEffect(() => {
    let cancelled = false;
    fetchNavigatorData().then((results) => {
      if (!cancelled) applyNavigatorResults(results);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchNavigatorData, applyNavigatorResults]);

  // Scoped active meters when a Hub or Partner filter is active
  const scopedActiveMeters = useMemo(
    () =>
      activeMeters.filter((m) => {
        if (hubFilter && m.hub_id !== hubFilter) return false;
        if (partnerFilter && m.default_tentative_partner_id !== partnerFilter) return false;
        return true;
      }),
    [activeMeters, hubFilter, partnerFilter]
  );

  const metrics = useMemo(
    () => computeNavigatorMetrics({ activeMeters: scopedActiveMeters, readings }),
    [scopedActiveMeters, readings]
  );

  // Filtered readings for All Readings Ledger & CSV export
  const filteredReadings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return readings.filter((r) => {
      if (!includeSuperseded && r.status === 'superseded') return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (anomaliesOnly && !hasAnomalies(r)) return false;
      if (editedOnly && !isEditedByChecker(r)) return false;
      if (notSharedOnly && r.shared_to_whatsapp_at) return false;
      if (!q) return true;
      const partner = getEffectivePartner(r);
      return [
        r.meter?.meter_code,
        r.meter?.meter_label,
        r.hub?.hub_code,
        r.hub?.name,
        partner?.partner_name,
        partner?.partner_code,
        r.submitted_reading,
        r.approved_reading,
        ...getMappedMachines(r.meter),
      ]
        .filter((v) => v !== null && v !== undefined)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [readings, includeSuperseded, statusFilter, anomaliesOnly, editedOnly, notSharedOnly, search]);

  const hubGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const groups = groupMetersByHub({ activeMeters: scopedActiveMeters, readings });
    if (!q) return groups;
    return groups
      .map((g) => {
        const hubMatches =
          g.hubName.toLowerCase().includes(q) || g.hubCode.toLowerCase().includes(q);
        if (hubMatches) return g;
        const matchingMeters = g.meters.filter(({ meter, latestReading }) => {
          const partner = getEffectivePartner(latestReading) || meter.default_partner;
          return [
            meter.meter_code,
            meter.meter_label,
            meter.meter_group,
            partner?.partner_name,
            ...getMappedMachines(meter),
          ]
            .filter(Boolean)
            .some((v) => String(v).toLowerCase().includes(q));
        });
        return matchingMeters.length > 0 ? { ...g, meters: matchingMeters } : null;
      })
      .filter(Boolean);
  }, [scopedActiveMeters, readings, search]);

  const partnerGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const scopedPartners = partnerFilter
      ? partners.filter((p) => p.id === partnerFilter)
      : partners;
    const groups = groupReadingsByPartner({
      activeMeters: scopedActiveMeters,
      readings,
      partners: scopedPartners,
    });
    if (!q) return groups;
    return groups.filter((g) =>
      [g.partnerName, g.partnerCode, g.whatsappTag]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [scopedActiveMeters, readings, partners, partnerFilter, search]);

  const monthGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const groups = groupReadingsByMonth({ readings, cycleMode });
    if (!q) return groups;
    return groups
      .map((g) => {
        if (g.monthLabel.toLowerCase().includes(q) || g.monthKey.includes(q)) return g;
        const matchingReadings = g.readings.filter((r) => {
          const partner = getEffectivePartner(r);
          return [
            r.meter?.meter_code,
            r.meter?.meter_label,
            r.hub?.hub_code,
            r.hub?.name,
            partner?.partner_name,
            ...getMappedMachines(r.meter),
          ]
            .filter(Boolean)
            .some((v) => String(v).toLowerCase().includes(q));
        });
        return matchingReadings.length > 0 ? { ...g, readings: matchingReadings } : null;
      })
      .filter(Boolean);
  }, [readings, cycleMode, search]);

  const hubFilterOptions = useMemo(() => {
    const seen = new Map();
    activeMeters.forEach((m) => {
      if (m.hub?.id && !seen.has(m.hub.id)) {
        seen.set(m.hub.id, m.hub.hub_code || m.hub.name);
      }
    });
    return [
      { value: '', label: 'All Hubs' },
      ...Array.from(seen.entries())
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ];
  }, [activeMeters]);

  const partnerFilterOptions = useMemo(
    () => [
      { value: '', label: 'All Partners' },
      ...partners
        .filter((p) => p.is_active)
        .map((p) => ({ value: p.id, label: p.partner_name })),
    ],
    [partners]
  );

  const handleExportCsv = useCallback(() => {
    const csv = buildReadingsCsv(filteredReadings);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const periodSlug =
      periodMode === 'month'
        ? `${billingMonth}${cycleMode === 'first_to_first' ? '-1st-to-1st' : ''}`
        : periodMode;
    link.download = `meter-readings-${periodSlug}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [filteredReadings, periodMode, billingMonth, cycleMode]);

  const handleOpenBulkImport = useCallback((tab = 'import') => {
    setBulkImportTab(tab);
    setBulkImportOpen(true);
  }, []);

  const handleBulkImported = useCallback(
    (result) => {
      setStatusNotice(null);
      setLastImportBatch(result);
      loadData();
    },
    [loadData]
  );

  const handleBulkUndone = useCallback(
    (result) => {
      setLastImportBatch((prev) => (prev?.batchId === result.batchId ? null : prev));
      setStatusNotice({
        type: 'success',
        text: `Undid "${result.batchLabel || 'import batch'}" — removed ${result.deletedCount} reading${result.deletedCount === 1 ? '' : 's'}.`,
      });
      loadData();
    },
    [loadData]
  );

  const handleUndoLastBatch = useCallback(async () => {
    if (!lastImportBatch?.batchId || undoingLastBatch) return;
    setError('');
    setUndoingLastBatch(true);
    try {
      const result = await billingMeterReadingsService.undoImportBatch(lastImportBatch.batchId);
      handleBulkUndone({ ...result, batchLabel: lastImportBatch.batchLabel });
    } catch (err) {
      setError(err.message || 'Unable to undo import batch');
    } finally {
      setUndoingLastBatch(false);
    }
  }, [lastImportBatch, undoingLastBatch, handleBulkUndone]);

  useImperativeHandle(
    actionsRef,
    () => ({
      exportCsv: handleExportCsv,
      refresh: loadData,
      openBulkImport: handleOpenBulkImport,
    }),
    [handleExportCsv, loadData, handleOpenBulkImport]
  );

  const toggleExpand = (id) =>
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));

  const renderReadingsTable = (rows, { showPartner = true } = {}) => {
    if (isMobile) {
      return (
        <div className="meter-nav-mobile-cards">
          {rows.map((r) => {
            const partner = getEffectivePartner(r);
            const badge = READING_STATUS_BADGE[r.status] || { label: r.status, cls: '' };
            const canOpenHistory = Boolean(r.meter);
            return (
              <button
                key={r.id}
                type="button"
                disabled={!canOpenHistory}
                className={`meter-nav-reading-card ${r.status === 'superseded' ? 'is-muted' : ''}`}
                onClick={() => canOpenHistory && setSelectedMeter({ ...r.meter, hub: r.hub })}
              >
                <div className="meter-nav-reading-card__top">
                  <div className="meter-nav-reading-card__id">
                    <span className="badge-base">{r.hub?.hub_code || r.hub?.name || '—'}</span>
                    <strong className="meter-nav-reading-card__code">{r.meter?.meter_code || '—'}</strong>
                    {r.meter?.meter_label && (
                      <span className="meter-nav-reading-card__label">{r.meter.meter_label}</span>
                    )}
                  </div>
                  <span className="meter-nav-units">
                    {r.units_consumed != null ? `${formatUnits(r.units_consumed)} ${r.meter?.unit || 'kWh'}` : '—'}
                  </span>
                </div>

                <div className="meter-nav-reading-card__sub">
                  {showPartner && <span>{partner?.partner_name || 'No partner'}</span>}
                  {showPartner && <span>·</span>}
                  <span className="billing-dir-mono">{r.reading_date}</span>
                </div>

                <div className="meter-nav-reading-card__bottom">
                  <span className="billing-dir-mono">
                    {r.previous_reading ?? '—'} → {getEffectiveReadingValue(r) ?? '—'}
                  </span>
                  <div className="meter-nav-reading-card__badges">
                    <span className={`badge-base ${badge.cls}`}>{badge.label}</span>
                    {hasAnomalies(r) && <span className="badge-base badge-danger">Anomaly</span>}
                    {isEditedByChecker(r) && <span className="badge-base badge-info">Edited</span>}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      );
    }

    return (
      <table className="billing-dir-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Hub</th>
            <th>Meter</th>
            {showPartner && <th>Partner</th>}
            <th>Prev → Value</th>
            <th>Units</th>
            <th>Status</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const partner = getEffectivePartner(r);
            const badge = READING_STATUS_BADGE[r.status] || { label: r.status, cls: '' };
            return (
              <tr key={r.id} className={r.status === 'superseded' ? 'is-muted' : ''}>
                <td className="billing-dir-mono">{r.reading_date}</td>
                <td><span className="badge-base">{r.hub?.hub_code || r.hub?.name || '—'}</span></td>
                <td>
                  <span className="badge-base">{r.meter?.meter_code || '—'}</span>{' '}
                  <span className="billing-dir-muted">{r.meter?.meter_label || ''}</span>
                </td>
                {showPartner && <td>{partner?.partner_name || '—'}</td>}
                <td className="billing-dir-mono">
                  {r.previous_reading ?? '—'} → {getEffectiveReadingValue(r) ?? '—'}
                </td>
                <td className="billing-dir-mono">
                  {r.units_consumed != null ? `${formatUnits(r.units_consumed)} ${r.meter?.unit || 'kWh'}` : '—'}
                </td>
                <td>
                  <div className="u-flex-wrap-gap-8 u-items-center">
                    <span className={`badge-base ${badge.cls}`}>{badge.label}</span>
                    {hasAnomalies(r) && <span className="badge-base badge-danger">Anomaly</span>}
                    {isEditedByChecker(r) && <span className="badge-base badge-info">Edited</span>}
                  </div>
                </td>
                <td>
                  {r.meter && (
                    <button
                      type="button"
                      className="halo-button billing-dir-row-btn"
                      onClick={() => setSelectedMeter({ ...r.meter, hub: r.hub })}
                    >
                      History
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  };

  return (
    <div className="meter-nav-root">
      {error && (
        <div role="alert">
          <StatusMsg msg={{ type: 'error', text: error }} />
        </div>
      )}

      {statusNotice && (
        <div role="status">
          <StatusMsg msg={statusNotice} />
        </div>
      )}

      {isMasterAdmin && lastImportBatch && (
        <div className="meter-undo-banner" role="status" aria-label="Recent bulk import undo">
          <div className="meter-undo-banner-copy">
            <strong>
              Imported {lastImportBatch.insertedCount} historical reading
              {lastImportBatch.insertedCount === 1 ? '' : 's'}
            </strong>{' '}
            across {lastImportBatch.meterCount} meter
            {lastImportBatch.meterCount === 1 ? '' : 's'} ({lastImportBatch.batchLabel}).
          </div>
          <div className="meter-undo-banner-actions">
            <button
              type="button"
              className="halo-button billing-dir-row-btn billing-dir-danger-btn"
              disabled={undoingLastBatch}
              onClick={handleUndoLastBatch}
            >
              {undoingLastBatch ? 'Undoing...' : 'Undo Import'}
            </button>
            <button
              type="button"
              className="halo-button billing-dir-row-btn"
              disabled={undoingLastBatch}
              onClick={() => handleOpenBulkImport('batches')}
            >
              All Batches
            </button>
            <button
              type="button"
              className="halo-button billing-dir-row-btn"
              disabled={undoingLastBatch}
              onClick={() => setLastImportBatch(null)}
              aria-label="Dismiss undo banner"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Top Layer — Compact Summary Strip + Attendance-Style Queue Icons */}
      <div className="meter-nav-summary-bar" role="region" aria-label="Meter Readings Summary">
        <div className="meter-nav-kpi-grid">
          <button
            type="button"
            className={`meter-nav-kpi-card ${showMissingOnly ? 'is-active' : ''}`}
            onClick={() => setShowMissingOnly((prev) => !prev)}
            title="Click to view Missing / Uncaptured Meters"
          >
            <span className="meter-nav-kpi-label">Coverage</span>
            <strong className="meter-nav-kpi-value">
              {metrics.capturedCount} / {metrics.totalActiveMeters}
            </strong>
            <span className="meter-nav-kpi-sub">
              {metrics.missingMeters.length} missing · tap to inspect
            </span>
          </button>

          <div className="meter-nav-kpi-card meter-nav-kpi-card--static">
            <span className="meter-nav-kpi-label">Approved Units</span>
            <strong className="meter-nav-kpi-value meter-nav-kpi-value--success">
              {formatUnits(metrics.totalApprovedUnits)} kWh
            </strong>
            <span className="meter-nav-kpi-sub">{activeDateBounds.label}</span>
          </div>
        </div>

        <div className="meter-nav-queue-icons">
          <button
            type="button"
            className={`meter-nav-icon-btn${metrics.pendingCount > 0 ? ' meter-nav-icon-btn--warn' : ''}${!showMissingOnly && lens === 'ledger' && statusFilter === 'pending_approval' ? ' is-active' : ''}`}
            aria-pressed={!showMissingOnly && lens === 'ledger' && statusFilter === 'pending_approval'}
            aria-label={metrics.pendingCount > 0 ? `Pending Approvals (${metrics.pendingCount})` : 'Pending Approvals'}
            title={`Pending Approvals (${metrics.pendingCount})`}
            onClick={() => {
              const isAlreadyActive = !showMissingOnly && lens === 'ledger' && statusFilter === 'pending_approval';
              setShowMissingOnly(false);
              setAnomaliesOnly(false);
              if (isAlreadyActive) {
                setStatusFilter('all');
              } else {
                setDraft((prev) => ({ ...prev, lens: 'ledger' }));
                setApplied((prev) => ({ ...prev, lens: 'ledger' }));
                setStatusFilter('pending_approval');
              }
            }}
          >
            <IconBell size={18} strokeWidth={1.8} />
            {metrics.pendingCount > 0 && (
              <span className="meter-nav-icon-badge meter-nav-icon-badge--warn" aria-hidden="true">
                {metrics.pendingCount > 99 ? '99+' : metrics.pendingCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`meter-nav-icon-btn${metrics.anomalyCount > 0 ? ' meter-nav-icon-btn--danger' : ''}${!showMissingOnly && lens === 'ledger' && anomaliesOnly ? ' is-active' : ''}`}
            aria-pressed={!showMissingOnly && lens === 'ledger' && anomaliesOnly}
            aria-label={metrics.anomalyCount > 0 ? `Anomalies Flagged (${metrics.anomalyCount})` : 'Anomalies Flagged'}
            title={`Anomalies Flagged (${metrics.anomalyCount})`}
            onClick={() => {
              const isAlreadyActive = !showMissingOnly && lens === 'ledger' && anomaliesOnly;
              setShowMissingOnly(false);
              setStatusFilter('all');
              if (isAlreadyActive) {
                setAnomaliesOnly(false);
              } else {
                setDraft((prev) => ({ ...prev, lens: 'ledger' }));
                setApplied((prev) => ({ ...prev, lens: 'ledger' }));
                setAnomaliesOnly(true);
              }
            }}
          >
            <IconWarning size={18} strokeWidth={1.8} />
            {metrics.anomalyCount > 0 && (
              <span className="meter-nav-icon-badge meter-nav-icon-badge--danger" aria-hidden="true">
                {metrics.anomalyCount > 99 ? '99+' : metrics.anomalyCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Middle Layer — Unified Navigation Card */}
      <section className="billing-dir-card">
        {/* Row 1: Group By + Search (+ Mobile Filters toggle) */}
        <div className="billing-dir-toolbar u-mb-12">
          <div className="billing-dir-toolbar-group meter-nav-lens-group">
            {!isMobile && <span className="meter-nav-bar-label">Group</span>}
            <div className="meter-nav-lens-scroll">
              <BoardViewToggle
                options={
                  isMobile
                    ? [
                        { value: 'by_hub', label: 'Hub' },
                        { value: 'by_partner', label: 'Partner' },
                        { value: 'by_month', label: 'Month' },
                        { value: 'ledger', label: 'All' },
                      ]
                    : LENS_OPTIONS
                }
                value={draft.lens}
                onChange={handleDraftLensChange}
                ariaLabel="Group readings by"
              />
            </div>
          </div>

          <div className="billing-dir-toolbar-group meter-nav-search-actions">
            <div className={`search-input-pill meter-nav-search-pill ${searchFocused ? 'pill-focused' : ''}`}>
              <IconSearch size={14} className="pill-icon" />
              <input
                type="text"
                className="search-input"
                placeholder="Search hub, meter, partner..."
                aria-label="Search meter readings"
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

            {isMobile && (
              <button
                type="button"
                className={`halo-button billing-dir-toolbar-btn meter-nav-mobile-filter-btn ${
                  mobileFiltersOpen || activeMobileFilterCount > 0 ? 'meter-nav-apply-btn--pending' : ''
                }`}
                aria-expanded={mobileFiltersOpen}
                onClick={() => setMobileFiltersOpen((prev) => !prev)}
              >
                {mobileFiltersOpen
                  ? 'Close'
                  : activeMobileFilterCount > 0
                    ? `Filters (${activeMobileFilterCount})`
                    : 'Filters'}
              </button>
            )}

            {!hideDesktopExport && !isMobile && (
              <>
                {isMasterAdmin && (
                  <button
                    type="button"
                    className="halo-button billing-dir-toolbar-btn"
                    onClick={() => handleOpenBulkImport('import')}
                  >
                    Bulk Import
                  </button>
                )}
                <button
                  type="button"
                  className="halo-button billing-dir-toolbar-btn"
                  onClick={handleExportCsv}
                  disabled={filteredReadings.length === 0}
                >
                  Export CSV
                </button>
              </>
            )}
          </div>
        </div>

        {/* Row 2: Filter By + Explicit Apply (structured panel on mobile, inline bar on desktop) */}
        {!isMobile ? (
          <div className="meter-nav-filter-bar billing-dir-toolbar--divided u-mb-12">
            <div className="billing-dir-toolbar-group">
              <span className="meter-nav-bar-label">Filter</span>

              <div className="form-input-container billing-dir-compact-select meter-nav-period-filter">
                <BaseDropdown
                  id="meter-nav-period-mode"
                  value={draft.periodMode}
                  onChange={(val) => setDraft((prev) => ({ ...prev, periodMode: val || 'month' }))}
                  options={BILLING_PERIOD_MODES}
                  mode="single"
                  searchable={false}
                  sheetTitle="Period"
                  placeholder="Single Month"
                />
              </div>

              {draft.periodMode === 'month' && (
                <div className="form-input-container billing-dir-compact-select meter-nav-month-input">
                  <input
                    type="month"
                    aria-label="Billing Month"
                    value={draft.billingMonth}
                    onChange={(e) =>
                      e.target.value &&
                      setDraft((prev) => ({ ...prev, billingMonth: e.target.value }))
                    }
                  />
                </div>
              )}

              <div className="form-input-container billing-dir-compact-select meter-nav-hub-filter">
                <BaseDropdown
                  id="meter-nav-hub-filter"
                  value={draft.hubFilter}
                  onChange={(val) => setDraft((prev) => ({ ...prev, hubFilter: val || '' }))}
                  options={hubFilterOptions}
                  mode="single"
                  searchable={true}
                  sheetTitle="Filter by Hub"
                  placeholder="All Hubs"
                />
              </div>

              <div className="form-input-container billing-dir-compact-select meter-nav-partner-filter">
                <BaseDropdown
                  id="meter-nav-partner-filter"
                  value={draft.partnerFilter}
                  onChange={(val) => setDraft((prev) => ({ ...prev, partnerFilter: val || '' }))}
                  options={partnerFilterOptions}
                  mode="single"
                  searchable={true}
                  sheetTitle="Filter by Partner"
                  placeholder="All Partners"
                />
              </div>

              <BoardFilterPill
                active={draft.cycleMode === 'first_to_first'}
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    cycleMode: prev.cycleMode === 'first_to_first' ? 'calendar' : 'first_to_first',
                  }))
                }
                title="Toggle 1st-to-1st billing cycle vs Calendar month"
              >
                1st → 1st
              </BoardFilterPill>
            </div>

            <div className="meter-nav-filter-actions">
              <button
                type="button"
                className={`halo-button billing-dir-toolbar-btn ${hasPendingChanges ? 'meter-nav-apply-btn--pending' : ''}`}
                disabled={loading}
                onClick={handleApplyFilters}
              >
                {loading ? 'Applying...' : 'Apply'}
              </button>
            </div>
          </div>
        ) : mobileFiltersOpen ? (
          <div className="meter-nav-mobile-drawer u-mb-12" role="region" aria-label="Filter readings">
            <div className="meter-nav-drawer-section">
              <span className="meter-nav-bar-label">Period</span>
              <div className={`meter-nav-drawer-grid ${draft.periodMode === 'month' ? 'meter-nav-drawer-grid--2col' : ''}`}>
                <div className="form-input-container billing-dir-compact-select">
                  <BaseDropdown
                    id="meter-nav-period-mode"
                    value={draft.periodMode}
                    onChange={(val) => setDraft((prev) => ({ ...prev, periodMode: val || 'month' }))}
                    options={BILLING_PERIOD_MODES}
                    mode="single"
                    searchable={false}
                    sheetTitle="Period"
                    placeholder="Single Month"
                  />
                </div>

                {draft.periodMode === 'month' && (
                  <div className="form-input-container billing-dir-compact-select meter-nav-month-input">
                    <input
                      type="month"
                      aria-label="Billing Month"
                      value={draft.billingMonth}
                      onChange={(e) =>
                        e.target.value &&
                        setDraft((prev) => ({ ...prev, billingMonth: e.target.value }))
                      }
                    />
                  </div>
                )}
              </div>

              <div className="meter-nav-drawer-cycle-row">
                <span className="meter-nav-drawer-cycle-label">Billing Cycle</span>
                <BoardFilterPill
                  active={draft.cycleMode === 'first_to_first'}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      cycleMode: prev.cycleMode === 'first_to_first' ? 'calendar' : 'first_to_first',
                    }))
                  }
                  title="Toggle 1st-to-1st billing cycle vs Calendar month"
                >
                  {draft.cycleMode === 'first_to_first' ? '1st → 1st' : 'Calendar Month'}
                </BoardFilterPill>
              </div>
            </div>

            <div className="meter-nav-drawer-section">
              <span className="meter-nav-bar-label">Scope</span>
              <div className="meter-nav-drawer-grid meter-nav-drawer-grid--2col">
                <div className="form-input-container billing-dir-compact-select">
                  <BaseDropdown
                    id="meter-nav-hub-filter"
                    value={draft.hubFilter}
                    onChange={(val) => setDraft((prev) => ({ ...prev, hubFilter: val || '' }))}
                    options={hubFilterOptions}
                    mode="single"
                    searchable={true}
                    sheetTitle="Filter by Hub"
                    placeholder="All Hubs"
                  />
                </div>

                <div className="form-input-container billing-dir-compact-select">
                  <BaseDropdown
                    id="meter-nav-partner-filter"
                    value={draft.partnerFilter}
                    onChange={(val) => setDraft((prev) => ({ ...prev, partnerFilter: val || '' }))}
                    options={partnerFilterOptions}
                    mode="single"
                    searchable={true}
                    sheetTitle="Filter by Partner"
                    placeholder="All Partners"
                  />
                </div>
              </div>
            </div>

            <div className="meter-nav-drawer-footer">
              <button
                type="button"
                className="halo-button billing-dir-toolbar-btn meter-nav-apply-btn--pending meter-nav-drawer-apply-btn"
                disabled={loading}
                onClick={handleApplyFilters}
              >
                {loading ? 'Applying...' : 'Apply'}
              </button>

              <div className="meter-nav-drawer-utils">
                <button
                  type="button"
                  className="meter-nav-drawer-util-btn"
                  onClick={handleExportCsv}
                  disabled={filteredReadings.length === 0}
                >
                  Export CSV
                </button>

                {isMasterAdmin && (
                  <button
                    type="button"
                    className="meter-nav-drawer-util-btn"
                    onClick={() => handleOpenBulkImport('import')}
                  >
                    Bulk Import
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {/* Ledger Extra Filters */}
        {!showMissingOnly && lens === 'ledger' && (
          <div className="meter-nav-ledger-filters">
            <div className="form-input-container billing-dir-compact-select meter-nav-status-filter">
              <BaseDropdown
                id="meter-nav-status-filter"
                value={statusFilter}
                onChange={(val) => setStatusFilter(val || 'all')}
                options={STATUS_FILTER_OPTIONS}
                mode="single"
                searchable={false}
                sheetTitle="Reading Status"
              />
            </div>

            <BoardFilterGroup ariaLabel="Reading quick filters" className="meter-nav-pill-wrap">
              <BoardFilterPill active={anomaliesOnly} onClick={() => setAnomaliesOnly((p) => !p)}>
                {isMobile ? 'Anomalies' : 'Anomalies Only'}
              </BoardFilterPill>
              <BoardFilterPill active={editedOnly} onClick={() => setEditedOnly((p) => !p)}>
                {isMobile ? 'Edited' : 'Edited by Checker'}
              </BoardFilterPill>
              <BoardFilterPill active={notSharedOnly} onClick={() => setNotSharedOnly((p) => !p)}>
                Not Shared
              </BoardFilterPill>
              <BoardFilterPill active={includeSuperseded} onClick={() => setIncludeSuperseded((p) => !p)}>
                {isMobile ? 'Superseded' : 'Include Superseded'}
              </BoardFilterPill>
            </BoardFilterGroup>
          </div>
        )}

        {/* Missing / Uncaptured Meters Drill-Down */}
        {loading ? (
          <p className="billing-dir-empty">Loading meter readings...</p>
        ) : showMissingOnly ? (
          <div className="meter-nav-missing-panel">
            <div className="u-flex-between u-mb-12">
              <span className="billing-dir-muted">
                Missing / Uncaptured Meters for {activePeriodText} ({metrics.missingMeters.length})
              </span>
              <button
                type="button"
                className="halo-button billing-dir-row-btn"
                onClick={() => setShowMissingOnly(false)}
              >
                Back to {LENS_OPTIONS.find((o) => o.value === lens)?.label}
              </button>
            </div>
            {metrics.missingMeters.length === 0 ? (
              <p className="billing-dir-empty">100% of active meters have been captured for {activePeriodText}.</p>
            ) : isMobile ? (
              <div className="meter-nav-mobile-cards">
                {metrics.missingMeters.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className="meter-nav-reading-card"
                    onClick={() => setSelectedMeter(m)}
                  >
                    <div className="meter-nav-reading-card__top">
                      <div className="meter-nav-reading-card__id">
                        <span className="badge-base">{m.hub?.hub_code || m.hub?.name || '—'}</span>
                        <strong className="meter-nav-reading-card__code">{m.meter_code}</strong>
                      </div>
                      <span className="badge-base">Missing</span>
                    </div>
                    <div className="meter-nav-reading-card__sub">
                      <span>{m.meter_label}{m.meter_group ? ` · ${m.meter_group}` : ''}</span>
                      <span>·</span>
                      <span>{m.default_partner?.partner_name || 'No partner'}</span>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="billing-dir-table-wrap">
                <table className="billing-dir-table">
                  <thead>
                    <tr>
                      <th>Hub</th>
                      <th>Meter Code</th>
                      <th>Label &amp; Zone</th>
                      <th>Default Partner</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {metrics.missingMeters.map((m) => (
                      <tr key={m.id}>
                        <td><span className="badge-base">{m.hub?.hub_code || m.hub?.name || '—'}</span></td>
                        <td><span className="badge-base">{m.meter_code}</span></td>
                        <td>{m.meter_label}{m.meter_group ? ` · ${m.meter_group}` : ''}</td>
                        <td>{m.default_partner?.partner_name || '—'}</td>
                        <td>
                          <button
                            type="button"
                            className="halo-button billing-dir-row-btn"
                            onClick={() => setSelectedMeter(m)}
                          >
                            History
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : lens === 'by_hub' ? (
          hubGroups.length === 0 ? (
            <p className="billing-dir-empty">
              No active hub meters found yet. Add meters in Hub Meters Setup to populate this command center.
            </p>
          ) : (
            <div className="meter-nav-accordion-list">
              {hubGroups.map((group) => {
                const isOpen = Boolean(expandedIds[group.hubId]);
                return (
                  <div key={group.hubId} className="meter-nav-group-card">
                    <button
                      type="button"
                      className="meter-nav-group-head"
                      aria-expanded={isOpen}
                      onClick={() => toggleExpand(group.hubId)}
                    >
                      <div className="meter-nav-group-top">
                        <div className="meter-nav-group-title">
                          <span className="badge-base">{group.hubCode || 'HUB'}</span>
                          <strong className="meter-nav-group-name">{group.hubName}</strong>
                        </div>
                        <span className="meter-nav-units">{formatUnits(group.approvedUnits)} kWh</span>
                      </div>
                      <div className="meter-nav-group-meta">
                        <span className={group.capturedCount === group.totalMeters && group.totalMeters > 0 ? 'meter-nav-meta--ok' : ''}>
                          {group.capturedCount}/{group.totalMeters} captured
                        </span>
                        {group.missingCount > 0 && (
                          <span>· {group.missingCount} missing</span>
                        )}
                        {group.pendingCount > 0 && (
                          <span className="meter-nav-meta--warn">· {group.pendingCount} pending</span>
                        )}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="meter-nav-group-body billing-dir-table-wrap">
                        {isMobile ? (
                          <div className="meter-nav-mobile-cards">
                            {group.meters.map(({ meter, latestReading }) => {
                              const partner = getEffectivePartner(latestReading) || meter.default_partner;
                              const effVal = getEffectiveReadingValue(latestReading);
                              const badge = latestReading
                                ? READING_STATUS_BADGE[latestReading.status] || { label: latestReading.status, cls: '' }
                                : { label: 'Missing', cls: '' };
                              return (
                                <button
                                  key={meter.id}
                                  type="button"
                                  className="meter-nav-reading-card"
                                  onClick={() => setSelectedMeter(meter)}
                                >
                                  <div className="meter-nav-reading-card__top">
                                    <div className="meter-nav-reading-card__id">
                                      <strong className="meter-nav-reading-card__code">{meter.meter_code}</strong>
                                      {meter.meter_label && (
                                        <span className="meter-nav-reading-card__label">{meter.meter_label}</span>
                                      )}
                                    </div>
                                    <span className="meter-nav-units">
                                      {latestReading?.units_consumed != null
                                        ? `${formatUnits(latestReading.units_consumed)} ${meter.unit || 'kWh'}`
                                        : '—'}
                                    </span>
                                  </div>

                                  <div className="meter-nav-reading-card__sub">
                                    <span>{partner?.partner_name || 'No partner'}</span>
                                    {latestReading && (
                                      <>
                                        <span>·</span>
                                        <span className="billing-dir-mono">
                                          {latestReading.previous_reading ?? '—'} → {effVal ?? '—'}
                                        </span>
                                      </>
                                    )}
                                  </div>

                                  <div className="meter-nav-reading-card__bottom">
                                    <span className={`badge-base ${badge.cls}`}>{badge.label}</span>
                                    {latestReading && (
                                      <span className={`badge-base ${latestReading.shared_to_whatsapp_at ? 'badge-success' : ''}`}>
                                        {latestReading.shared_to_whatsapp_at ? 'Shared' : 'Not Shared'}
                                      </span>
                                    )}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                        <table className="billing-dir-table">
                          <thead>
                            <tr>
                              <th>Meter</th>
                              <th>Partner</th>
                              <th>Prev → Current</th>
                              <th>Units</th>
                              <th>WhatsApp</th>
                              <th>Status</th>
                              <th>Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {group.meters.map(({ meter, latestReading }) => {
                              const partner = getEffectivePartner(latestReading) || meter.default_partner;
                              const effVal = getEffectiveReadingValue(latestReading);
                              const badge = latestReading
                                ? READING_STATUS_BADGE[latestReading.status] || { label: latestReading.status, cls: '' }
                                : { label: 'Missing', cls: '' };
                              return (
                                <tr key={meter.id}>
                                  <td>
                                    <span className="badge-base">{meter.meter_code}</span>{' '}
                                    <span className="billing-dir-muted">{meter.meter_label}</span>
                                  </td>
                                  <td>{partner?.partner_name || '—'}</td>
                                  <td className="billing-dir-mono">
                                    {latestReading
                                      ? `${latestReading.previous_reading ?? '—'} → ${effVal ?? '—'}`
                                      : '—'}
                                  </td>
                                  <td className="billing-dir-mono">
                                    {latestReading?.units_consumed != null
                                      ? `${formatUnits(latestReading.units_consumed)} ${meter.unit || 'kWh'}`
                                      : '—'}
                                  </td>
                                  <td>
                                    {latestReading ? (
                                      <span className={`badge-base ${latestReading.shared_to_whatsapp_at ? 'badge-success' : ''}`}>
                                        {latestReading.shared_to_whatsapp_at ? 'Shared' : 'Not Shared'}
                                      </span>
                                    ) : '—'}
                                  </td>
                                  <td>
                                    <span className={`badge-base ${badge.cls}`}>{badge.label}</span>
                                  </td>
                                  <td>
                                    <button
                                      type="button"
                                      className="halo-button billing-dir-row-btn"
                                      onClick={() => setSelectedMeter(meter)}
                                    >
                                      History
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : lens === 'by_partner' ? (
          partnerGroups.length === 0 ? (
            <p className="billing-dir-empty">
              No partner-linked meters or readings for {activePeriodText}. Assign Default Partners in Hub Meters Setup or capture readings.
            </p>
          ) : (
            <div className="meter-nav-accordion-list">
              {partnerGroups.map((group) => {
                const isOpen = Boolean(expandedIds[group.partnerId]);
                return (
                  <div key={group.partnerId} className="meter-nav-group-card">
                    <button
                      type="button"
                      className="meter-nav-group-head"
                      aria-expanded={isOpen}
                      onClick={() => toggleExpand(group.partnerId)}
                    >
                      <div className="meter-nav-group-top">
                        <div className="meter-nav-group-title">
                          {group.partnerCode && <span className="badge-base">{group.partnerCode}</span>}
                          <strong className="meter-nav-group-name">{group.partnerName}</strong>
                        </div>
                        <span className="meter-nav-units">{formatUnits(group.approvedUnits)} kWh</span>
                      </div>
                      <div className="meter-nav-group-meta">
                        <span>
                          {group.meterCount} meter{group.meterCount === 1 ? '' : 's'} · {group.hubCount} hub{group.hubCount === 1 ? '' : 's'}
                        </span>
                        {group.missingCount > 0 && (
                          <span>· {group.missingCount} missing</span>
                        )}
                        {group.pendingCount > 0 && (
                          <span className="meter-nav-meta--warn">· {group.pendingCount} pending</span>
                        )}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="meter-nav-group-body billing-dir-table-wrap">
                        {group.readings.length === 0 ? (
                          <p className="billing-dir-empty">No readings captured for {group.partnerName} in {activePeriodText} yet.</p>
                        ) : (
                          renderReadingsTable(group.readings, { showPartner: false })
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : lens === 'by_month' ? (
          monthGroups.length === 0 ? (
            <p className="billing-dir-empty">
              No meter readings found for {activePeriodText}.
            </p>
          ) : (
            <div className="meter-nav-accordion-list">
              {monthGroups.map((group) => {
                const isOpen = Boolean(expandedIds[group.monthKey]);
                return (
                  <div key={group.monthKey} className="meter-nav-group-card">
                    <button
                      type="button"
                      className="meter-nav-group-head"
                      aria-expanded={isOpen}
                      onClick={() => toggleExpand(group.monthKey)}
                    >
                      <div className="meter-nav-group-top">
                        <div className="meter-nav-group-title">
                          <span className="badge-base">{group.monthKey}</span>
                          <strong className="meter-nav-group-name">{group.monthLabel}</strong>
                        </div>
                        <span className="meter-nav-units">{formatUnits(group.approvedUnits)} kWh</span>
                      </div>
                      <div className="meter-nav-group-meta">
                        <span>
                          {group.meterCount} meter{group.meterCount === 1 ? '' : 's'} · {group.hubCount} hub{group.hubCount === 1 ? '' : 's'}
                        </span>
                        {group.pendingCount > 0 && (
                          <span className="meter-nav-meta--warn">· {group.pendingCount} pending</span>
                        )}
                        {group.anomalyCount > 0 && (
                          <span className="meter-nav-meta--danger">· {group.anomalyCount} alert{group.anomalyCount === 1 ? '' : 's'}</span>
                        )}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="meter-nav-group-body billing-dir-table-wrap">
                        {renderReadingsTable(group.readings, { showPartner: true })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : filteredReadings.length === 0 ? (
          <p className="billing-dir-empty">
            No meter readings match the current filters for {activePeriodText}.
          </p>
        ) : (
          <div className="billing-dir-table-wrap">
            {renderReadingsTable(filteredReadings, { showPartner: true })}
          </div>
        )}
      </section>

      <MeterHistoryModal
        meter={selectedMeter}
        isMasterAdmin={isMasterAdmin}
        onClose={() => setSelectedMeter(null)}
        onRecalculated={loadData}
      />

      {isMasterAdmin && (
        <MeterReadingsBulkImportModal
          isOpen={bulkImportOpen}
          onClose={() => setBulkImportOpen(false)}
          meters={activeMeters}
          partners={partners}
          userId={user?.id || null}
          initialTab={bulkImportTab}
          onImported={handleBulkImported}
          onUndone={handleBulkUndone}
        />
      )}
    </div>
  );
};

export default MeterReadingsNavigator;
