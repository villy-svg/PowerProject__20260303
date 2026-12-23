import React, { useState, useEffect, useMemo, useCallback, useImperativeHandle } from 'react';
import BaseDropdown from '../../components/ui/BaseDropdown';
import StatusMsg from '../../components/ui/StatusMsg';
import {
  IconSearch,
  IconX,
  IconBell,
  IconWarning,
  IconFilter,
  IconEye,
  IconClock,
  IconCheck,
} from '../../components/ui/Icons';
import {
  BoardViewToggle,
  BoardFilterPill,
  BoardFilterGroup,
  DataOperationsDropdown,
} from '../../components/ui/board-menu';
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
import {
  billingMeterApprovalService,
  isSelfSubmission,
} from '../../services/billing/billingMeterApprovalService';
import MeterHistoryModal from './MeterHistoryModal';
import MeterReadingsBulkImportModal from './MeterReadingsBulkImportModal';
import MeterReviewDrawer from './MeterReviewDrawer';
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

const MOBILE_LENS_OPTIONS = [
  { value: 'by_hub', label: 'Hub' },
  { value: 'by_partner', label: 'Partner' },
  { value: 'by_month', label: 'Month' },
  { value: 'ledger', label: 'All' },
];

// Shared case-insensitive substring matcher across reading/meter/group search filters
const matchesQuery = (values, q) =>
  values.some((v) => v !== null && v !== undefined && String(v).toLowerCase().includes(q));

const STATUS_FILTER_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'pending_approval', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'revision_requested', label: 'Revision Needed' },
  { value: 'rejected', label: 'Rejected' },
];

const CYCLE_MODE_OPTIONS = [
  { value: 'first_to_first', label: '1st → 1st' },
  { value: 'calendar', label: 'Calendar Month' },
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

// Maps READING_STATUS_BADGE tone class to a borderless dot modifier (avoids global .badge-warning box styles)
const getStatusDotToneClass = (badgeCls) => {
  if (badgeCls === 'badge-warning') return 'meter-nav-status-dot--warning';
  if (badgeCls === 'badge-success') return 'meter-nav-status-dot--success';
  if (badgeCls === 'badge-danger') return 'meter-nav-status-dot--danger';
  return '';
};

// Short human-friendly period label for the inline summary strip (e.g., "Dec 2026" or "All Time")
const formatCompactPeriod = ({ periodMode, billingMonth, fallbackLabel }) => {
  if (periodMode === 'month' && billingMonth) {
    const match = /^(\d{4})-(\d{2})$/.exec(billingMonth);
    if (match) {
      const date = new Date(Number(match[1]), Number(match[2]) - 1, 1);
      return date.toLocaleString('en-US', { month: 'short', year: 'numeric' });
    }
    return billingMonth;
  }
  const modeEntry = BILLING_PERIOD_MODES.find((m) => m.value === periodMode);
  return modeEntry?.label || fallbackLabel || 'Period';
};

/**
 * MeterReadingsNavigator (Sub-Runbook 1E)
 *
 * All-hubs command center with live KPI strip, 3 switchable lenses
 * (By Hub / By Partner / All Readings Ledger), Missing Meters drill-down,
 * Meter History modal, and CSV export. Zero Zoho or Google Sheets calls.
 */
const MeterReadingsNavigator = ({
  user = null,
  canReview = false,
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
  // Unified collapsible filter panel for both desktop & mobile to eliminate permanent filter-wall clutter
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);

  // Expandable hub/partner accordions, history modal, review drawer & master_admin bulk import / undo
  const [expandedIds, setExpandedIds] = useState({});
  const [selectedMeter, setSelectedMeter] = useState(null);
  const [reviewingReading, setReviewingReading] = useState(null);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [bulkImportTab, setBulkImportTab] = useState('import');
  const [lastImportBatch, setLastImportBatch] = useState(null);
  const [undoingLastBatch, setUndoingLastBatch] = useState(false);
  const [statusNotice, setStatusNotice] = useState(null);
  // Bulk-approve selection state for fast clearing of multiple pending readings
  const [selectedPendingIds, setSelectedPendingIds] = useState(() => new Set());
  const [bulkApproving, setBulkApproving] = useState(false);
  const [bulkAllowSelfOverride, setBulkAllowSelfOverride] = useState(false);

  const activeDateBounds = useMemo(
    () => getPeriodDateBounds({ periodMode, billingMonth, cycleMode }),
    [periodMode, billingMonth, cycleMode]
  );

  const activePeriodText = periodMode === 'month' ? billingMonth : activeDateBounds.label;

  const compactPeriodLabel = useMemo(
    () =>
      formatCompactPeriod({
        periodMode,
        billingMonth,
        fallbackLabel: activeDateBounds.label,
      }),
    [periodMode, billingMonth, activeDateBounds.label]
  );

  const extraFilterCount =
    (anomaliesOnly ? 1 : 0) +
    (editedOnly ? 1 : 0) +
    (notSharedOnly ? 1 : 0) +
    (includeSuperseded ? 1 : 0);

  const isDefaultPeriod = lens === 'by_month' ? periodMode === 'all' : periodMode === 'month';

  const activeFilterCount =
    (hubFilter ? 1 : 0) +
    (partnerFilter ? 1 : 0) +
    (!isDefaultPeriod ? 1 : 0) +
    (cycleMode !== 'first_to_first' ? 1 : 0) +
    (!showMissingOnly && lens === 'ledger' && statusFilter !== 'all' ? 1 : 0) +
    (!showMissingOnly && lens === 'ledger' ? extraFilterCount : 0);

  const handleResetFilters = useCallback(() => {
    setShowMissingOnly(false);
    setStatusFilter('all');
    setAnomaliesOnly(false);
    setEditedOnly(false);
    setNotSharedOnly(false);
    setIncludeSuperseded(false);
    setApplied((prev) => {
      try {
        localStorage.setItem(CYCLE_MODE_STORAGE_KEY, 'first_to_first');
      } catch {
        // Ignore storage write errors
      }
      return {
        ...prev,
        periodMode: prev.lens === 'by_month' ? 'all' : 'month',
        billingMonth: getDefaultBillingMonthIST(),
        cycleMode: 'first_to_first',
        hubFilter: '',
        partnerFilter: '',
      };
    });
  }, []);

  const updateFilter = useCallback((patch) => {
    setShowMissingOnly(false);
    setApplied((prev) => {
      const next = typeof patch === 'function' ? patch(prev) : { ...prev, ...patch };
      if (next.cycleMode && next.cycleMode !== prev.cycleMode) {
        try {
          localStorage.setItem(CYCLE_MODE_STORAGE_KEY, next.cycleMode);
        } catch {
          // Ignore storage write errors
        }
      }
      return next;
    });
  }, []);

  const handleLensChange = useCallback(
    (nextLens) => {
      updateFilter((prev) => ({
        ...prev,
        lens: nextLens,
        periodMode: nextLens === 'by_month' && prev.periodMode === 'month' ? 'all' : prev.periodMode,
      }));
    },
    [updateFilter]
  );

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
  }, [activeDateBounds, hubFilter, partnerFilter, includeSuperseded, periodMode]);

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
      return matchesQuery(
        [
          r.meter?.meter_code,
          r.meter?.meter_label,
          r.hub?.hub_code,
          r.hub?.name,
          partner?.partner_name,
          partner?.partner_code,
          r.submitted_reading,
          r.approved_reading,
          ...getMappedMachines(r.meter),
        ],
        q
      );
    });
  }, [readings, includeSuperseded, statusFilter, anomaliesOnly, editedOnly, notSharedOnly, search]);

  const pendingQueue = useMemo(
    () => filteredReadings.filter((r) => r.status === 'pending_approval'),
    [filteredReadings]
  );

  // Whether a pending row can be bulk-approved by the current reviewer (respects Maker-Checker)
  const isRowBulkApprovable = useCallback(
    (r) => {
      if (!canReview || r?.status !== 'pending_approval') return false;
      if (!r.meter_id) return false;
      if (r.submitted_reading === null || r.submitted_reading === undefined) return false;
      if (isSelfSubmission(r, user?.id) && !isMasterAdmin) return false;
      return true;
    },
    [canReview, user?.id, isMasterAdmin]
  );

  const toggleSelectRow = useCallback((id) => {
    setSelectedPendingIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAllInRows = useCallback(
    (rows) => {
      const approvableIds = rows.filter(isRowBulkApprovable).map((r) => r.id);
      setSelectedPendingIds((prev) => {
        const allSelected = approvableIds.length > 0 && approvableIds.every((id) => prev.has(id));
        const next = new Set(prev);
        if (allSelected) {
          approvableIds.forEach((id) => next.delete(id));
        } else {
          approvableIds.forEach((id) => next.add(id));
        }
        return next;
      });
    },
    [isRowBulkApprovable]
  );

  const handleBulkApprove = useCallback(
    async (targetRows) => {
      if (bulkApproving || !targetRows || targetRows.length === 0) return;
      const containsSelf = targetRows.some((r) => isSelfSubmission(r, user?.id));
      if (containsSelf && !bulkAllowSelfOverride) {
        setError('Some selected readings were submitted by you. Check "Override self-approval" to approve them.');
        return;
      }
      setError('');
      setStatusNotice(null);
      setBulkApproving(true);
      let approvedCount = 0;
      const approvedIds = new Set();
      const failedMessages = [];

      for (const row of targetRows) {
        try {
          await billingMeterApprovalService.reviewReading({
            readingId: row.id,
            decision: 'approved',
            approvedReading: row.submitted_reading,
            approvedPartnerId: row.approved_tentative_partner_id || row.tentative_partner_id || null,
            isMeterReset: Boolean(row.is_meter_reset),
            allowSelfOverride: isMasterAdmin && bulkAllowSelfOverride,
            actorUser: user,
          });
          approvedCount += 1;
          approvedIds.add(row.id);
        } catch (err) {
          failedMessages.push(`${row.meter?.meter_code || row.id}: ${err.message || 'failed'}`);
        }
      }

      setSelectedPendingIds((prev) => {
        const next = new Set(prev);
        approvedIds.forEach((id) => next.delete(id));
        return next;
      });
      setBulkAllowSelfOverride(false);
      setBulkApproving(false);

      if (approvedCount > 0) {
        setStatusNotice({
          type: 'success',
          text: `Approved ${approvedCount} meter reading${approvedCount === 1 ? '' : 's'}.`,
        });
      }
      if (failedMessages.length > 0) {
        setError(`Skipped ${failedMessages.length}: ${failedMessages.slice(0, 2).join('; ')}`);
      }
      loadData();
    },
    [bulkApproving, bulkAllowSelfOverride, isMasterAdmin, user, loadData]
  );

  const hubGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const groups = groupMetersByHub({ activeMeters: scopedActiveMeters, readings });
    if (!q) return groups;
    return groups
      .map((g) => {
        if (matchesQuery([g.hubName, g.hubCode], q)) return g;
        const matchingMeters = g.meters.filter(({ meter, latestReading }) => {
          const partner = getEffectivePartner(latestReading) || meter.default_partner;
          return matchesQuery(
            [
              meter.meter_code,
              meter.meter_label,
              meter.meter_group,
              partner?.partner_name,
              ...getMappedMachines(meter),
            ],
            q
          );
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
      matchesQuery([g.partnerName, g.partnerCode, g.whatsappTag], q)
    );
  }, [scopedActiveMeters, readings, partners, partnerFilter, search]);

  const monthGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const groups = groupReadingsByMonth({ readings, cycleMode });
    if (!q) return groups;
    return groups
      .map((g) => {
        if (matchesQuery([g.monthLabel, g.monthKey], q)) return g;
        const matchingReadings = g.readings.filter((r) => {
          const partner = getEffectivePartner(r);
          return matchesQuery(
            [
              r.meter?.meter_code,
              r.meter?.meter_label,
              r.hub?.hub_code,
              r.hub?.name,
              partner?.partner_name,
              ...getMappedMachines(r.meter),
            ],
            q
          );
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

  const isPendingQueueActive = !showMissingOnly && lens === 'ledger' && statusFilter === 'pending_approval';
  const isAnomalyQueueActive = !showMissingOnly && lens === 'ledger' && anomaliesOnly;

  // Shared filter inputs reused across desktop bar and mobile drawer
  const renderPeriodDropdown = (extraClass = '') => (
    <div className={`form-input-container billing-dir-compact-select ${extraClass}`.trim()}>
      <BaseDropdown
        id="meter-nav-period-mode"
        value={periodMode}
        onChange={(val) => updateFilter({ periodMode: val || 'month' })}
        options={BILLING_PERIOD_MODES}
        mode="single"
        searchable={false}
        sheetTitle="Period"
        placeholder="Single Month"
      />
    </div>
  );

  const renderMonthInput = () =>
    periodMode === 'month' ? (
      <div className="form-input-container billing-dir-compact-select meter-nav-month-input">
        <input
          type="month"
          aria-label="Billing Month"
          value={billingMonth}
          onChange={(e) => e.target.value && updateFilter({ billingMonth: e.target.value })}
        />
      </div>
    ) : null;

  const renderHubDropdown = (extraClass = '') => (
    <div className={`form-input-container billing-dir-compact-select ${extraClass}`.trim()}>
      <BaseDropdown
        id="meter-nav-hub-filter"
        value={hubFilter}
        onChange={(val) => updateFilter({ hubFilter: val || '' })}
        options={hubFilterOptions}
        mode="single"
        searchable={true}
        sheetTitle="Filter by Hub"
        placeholder="All Hubs"
      />
    </div>
  );

  const renderPartnerDropdown = (extraClass = '') => (
    <div className={`form-input-container billing-dir-compact-select ${extraClass}`.trim()}>
      <BaseDropdown
        id="meter-nav-partner-filter"
        value={partnerFilter}
        onChange={(val) => updateFilter({ partnerFilter: val || '' })}
        options={partnerFilterOptions}
        mode="single"
        searchable={true}
        sheetTitle="Filter by Partner"
        placeholder="All Partners"
      />
    </div>
  );

  const renderStatusDropdown = (id) => (
    <div className="form-input-container billing-dir-compact-select meter-nav-status-filter">
      <BaseDropdown
        id={id}
        value={statusFilter}
        onChange={(val) => setStatusFilter(val || 'all')}
        options={STATUS_FILTER_OPTIONS}
        mode="single"
        searchable={false}
        sheetTitle="Reading Status"
      />
    </div>
  );

  const renderReadingsTable = (rows, { showPartner = true } = {}) => {
    if (isMobile) {
      return (
        <div className="meter-nav-mobile-cards">
          {rows.map((r) => {
            const partner = getEffectivePartner(r);
            const badge = READING_STATUS_BADGE[r.status] || { label: r.status, cls: '' };
            const canReviewRow = canReview && r.status === 'pending_approval';
            const canOpenHistory = Boolean(r.meter);
            return (
              <button
                key={r.id}
                type="button"
                disabled={!canReviewRow && !canOpenHistory}
                className={`meter-nav-reading-card ${r.status === 'superseded' ? 'is-muted' : ''}`}
                onClick={() => {
                  if (canReviewRow) {
                    setReviewingReading(r);
                  } else if (canOpenHistory) {
                    setSelectedMeter({ ...r.meter, hub: r.hub });
                  }
                }}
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

    const approvableRows = canReview ? rows.filter(isRowBulkApprovable) : [];
    const showBulkSelect = approvableRows.length > 0;
    const selectedInViewRows = showBulkSelect
      ? approvableRows.filter((r) => selectedPendingIds.has(r.id))
      : [];
    const selectedInViewCount = selectedInViewRows.length;
    const allSelectedInView = showBulkSelect && selectedInViewCount === approvableRows.length;
    const hasSelfInView = selectedInViewRows.some((r) => isSelfSubmission(r, user?.id));

    return (
      <>
        {selectedInViewCount > 0 && (
          <div className="meter-nav-bulk-bar" role="region" aria-label="Bulk approve selected readings">
            <span className="meter-nav-bulk-count">
              <strong>{selectedInViewCount}</strong> selected
            </span>
            <div className="meter-nav-bulk-actions">
              {hasSelfInView && isMasterAdmin && (
                <label className="meter-nav-bulk-override">
                  <input
                    type="checkbox"
                    checked={bulkAllowSelfOverride}
                    onChange={(e) => setBulkAllowSelfOverride(e.target.checked)}
                    disabled={bulkApproving}
                  />
                  <span>Override self-approval</span>
                </label>
              )}
              <button
                type="button"
                className="halo-button billing-dir-row-btn"
                onClick={() => handleBulkApprove(selectedInViewRows)}
                disabled={bulkApproving || (hasSelfInView && !bulkAllowSelfOverride)}
              >
                <IconCheck size={13} />
                {bulkApproving ? 'Approving...' : `Approve ${selectedInViewCount}`}
              </button>
              <button
                type="button"
                className="meter-nav-reset-btn"
                onClick={() => {
                  setSelectedPendingIds((prev) => {
                    const next = new Set(prev);
                    selectedInViewRows.forEach((r) => next.delete(r.id));
                    return next;
                  });
                  setBulkAllowSelfOverride(false);
                }}
                disabled={bulkApproving}
              >
                Clear
              </button>
            </div>
          </div>
        )}
        <table className="billing-dir-table meter-nav-table">
        <thead>
          <tr>
            {showBulkSelect && (
              <th className="meter-nav-col-check">
                <input
                  type="checkbox"
                  checked={allSelectedInView}
                  onChange={() => toggleSelectAllInRows(rows)}
                  aria-label="Select all pending readings"
                />
              </th>
            )}
            <th>Meter</th>
            {showPartner && <th>Partner</th>}
            <th>Usage</th>
            <th>Status</th>
            <th className="meter-nav-col-action" aria-label="Action" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const partner = getEffectivePartner(r);
            const badge = READING_STATUS_BADGE[r.status] || { label: r.status, cls: '' };
            const canSelectRow = isRowBulkApprovable(r);
            return (
              <tr key={r.id} className={r.status === 'superseded' ? 'is-muted' : ''}>
                {showBulkSelect && (
                  <td className="meter-nav-col-check">
                    {canSelectRow ? (
                      <input
                        type="checkbox"
                        checked={selectedPendingIds.has(r.id)}
                        onChange={() => toggleSelectRow(r.id)}
                        aria-label={`Select ${r.meter?.meter_code || 'reading'} for bulk approval`}
                      />
                    ) : null}
                  </td>
                )}
                <td>
                  <div className="meter-nav-cell-stack">
                    {r.meter ? (
                      <button
                        type="button"
                        className="meter-nav-meter-link"
                        onClick={() => setSelectedMeter({ ...r.meter, hub: r.hub })}
                        title="View meter reading history"
                      >
                        <span className="meter-nav-code">{r.meter.meter_code}</span>
                        {r.meter.meter_label && (
                          <span className="meter-nav-sub-inline">{r.meter.meter_label}</span>
                        )}
                      </button>
                    ) : (
                      <span>—</span>
                    )}
                    <span className="meter-nav-cell-sub">
                      <span>{r.hub?.hub_code || r.hub?.name || '—'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="billing-dir-mono">{r.reading_date}</span>
                    </span>
                  </div>
                </td>
                {showPartner && <td className="meter-nav-partner-cell">{partner?.partner_name || '—'}</td>}
                <td>
                  <div className="meter-nav-cell-stack">
                    <span className="meter-nav-usage-val">
                      {r.units_consumed != null ? `${formatUnits(r.units_consumed)} ${r.meter?.unit || 'kWh'}` : '—'}
                    </span>
                    <span className="meter-nav-cell-sub billing-dir-mono">
                      {r.previous_reading ?? '—'} → {getEffectiveReadingValue(r) ?? '—'}
                    </span>
                  </div>
                </td>
                <td>
                  <div className="meter-nav-status-inline">
                    <span className={`meter-nav-status-dot ${getStatusDotToneClass(badge.cls)}`.trim()}>
                      {badge.label.toLowerCase()}
                    </span>
                    {hasAnomalies(r) && <span className="meter-nav-status-flag meter-nav-status-flag--danger">anomaly</span>}
                    {isEditedByChecker(r) && <span className="meter-nav-status-flag">edited</span>}
                  </div>
                </td>
                <td className="meter-nav-col-action">
                  {canReview && r.status === 'pending_approval' ? (
                    <button
                      type="button"
                      className="meter-nav-row-icon-btn meter-nav-row-icon-btn--review"
                      onClick={() => setReviewingReading(r)}
                      aria-label="Review"
                      title="Review reading"
                    >
                      <IconEye size={15} strokeWidth={1.8} />
                    </button>
                  ) : r.meter ? (
                    <button
                      type="button"
                      className="meter-nav-row-icon-btn"
                      onClick={() => setSelectedMeter({ ...r.meter, hub: r.hub })}
                      aria-label="History"
                      title="View meter history"
                    >
                      <IconClock size={15} strokeWidth={1.7} />
                    </button>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </>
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

      {/* Unified Navigation Card — single primary toolbar + quiet inline status strip + collapsible filters */}
      <section className="billing-dir-card">
        {/* Row 1: Lens Switcher + Search + Filters Toggle */}
        <div className="billing-dir-toolbar meter-nav-row-compact">
          <div className="billing-dir-toolbar-group meter-nav-lens-group">
            <div className="meter-nav-lens-scroll">
              <BoardViewToggle
                options={isMobile ? MOBILE_LENS_OPTIONS : LENS_OPTIONS}
                value={lens}
                onChange={handleLensChange}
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
                placeholder="Search..."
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

            <button
              type="button"
              className={`meter-nav-filter-toggle ${
                filtersOpen ? 'is-open' : ''
              } ${activeFilterCount > 0 ? 'has-active' : ''}`.trim()}
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((prev) => !prev)}
            >
              <IconFilter size={14} strokeWidth={1.8} />
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <span className="meter-nav-filter-count" aria-hidden="true">
                  {activeFilterCount}
                </span>
              )}
            </button>

            {!hideDesktopExport && !isMobile && (
              <DataOperationsDropdown
                label="Actions"
                isOpen={actionsMenuOpen}
                onToggle={setActionsMenuOpen}
              >
                <button
                  type="button"
                  className="master-action-btn"
                  onClick={() => {
                    handleExportCsv();
                    setActionsMenuOpen(false);
                  }}
                  disabled={filteredReadings.length === 0}
                >
                  Export CSV
                </button>
                {isMasterAdmin && (
                  <button
                    type="button"
                    className="master-action-btn"
                    onClick={() => {
                      handleOpenBulkImport('import');
                      setActionsMenuOpen(false);
                    }}
                  >
                    Bulk Import
                  </button>
                )}
              </DataOperationsDropdown>
            )}
          </div>
        </div>

        {/* Collapsible Filter Panel — Period, Billing Cycle, Scope & Ledger Flags tucked behind Filters button */}
        {filtersOpen && (
          <div className="meter-nav-filter-panel" role="region" aria-label="Filter readings">
            <div className="meter-nav-filter-panel__row">
              <div className="meter-nav-filter-field">
                <div className="meter-nav-field-head">
                  <span className="meter-nav-bar-label">Period</span>
                  <span className="meter-nav-date-bounds">{activeDateBounds.label}</span>
                </div>
                <div className="meter-nav-filter-controls">
                  {renderPeriodDropdown('meter-nav-period-filter')}
                  {renderMonthInput()}
                  <div className="form-input-container billing-dir-compact-select meter-nav-cycle-filter">
                    <BaseDropdown
                      id="meter-nav-cycle-mode"
                      value={cycleMode}
                      onChange={(val) => updateFilter({ cycleMode: val || 'first_to_first' })}
                      options={CYCLE_MODE_OPTIONS}
                      mode="single"
                      searchable={false}
                      sheetTitle="Billing Cycle"
                      placeholder="1st → 1st"
                    />
                  </div>
                </div>
              </div>

              <div className="meter-nav-filter-field">
                <span className="meter-nav-bar-label">Scope</span>
                <div className="meter-nav-filter-controls">
                  {renderHubDropdown('meter-nav-hub-filter')}
                  {renderPartnerDropdown('meter-nav-partner-filter')}
                </div>
              </div>
            </div>

            {!showMissingOnly && lens === 'ledger' && (
              <div className="meter-nav-filter-panel__row meter-nav-filter-panel__row--ledger">
                {renderStatusDropdown('meter-nav-status-filter')}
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

            {(activeFilterCount > 0 || isMobile) && (
              <div className="meter-nav-filter-panel__footer">
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    className="meter-nav-reset-btn"
                    onClick={handleResetFilters}
                  >
                    Reset Filters
                  </button>
                )}

                {isMobile && (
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
                )}
              </div>
            )}
          </div>
        )}

        {/* Quiet Inline Status Strip — replaces heavy floating KPI boxes with calm scannable metrics */}
        <div className="meter-nav-status-strip" role="region" aria-label="Meter Readings Summary">
          <div className="meter-nav-status-metrics">
            <button
              type="button"
              className="meter-nav-status-btn meter-nav-status-period"
              onClick={() => setFiltersOpen((prev) => !prev)}
              title={`Billing period: ${activeDateBounds.label}. Click to change period or filters.`}
            >
              {compactPeriodLabel}
            </button>

            <span className="meter-nav-status-sep" aria-hidden="true">·</span>

            <button
              type="button"
              className={`meter-nav-status-btn meter-nav-status-metric${showMissingOnly ? ' is-active' : ''}`}
              aria-pressed={showMissingOnly}
              aria-label={`Coverage: ${metrics.capturedCount} of ${metrics.totalActiveMeters} captured, ${metrics.missingMeters.length} missing`}
              onClick={() => setShowMissingOnly((prev) => !prev)}
              title="Click to inspect Missing / Uncaptured Meters"
            >
              <strong className="meter-nav-status-strong">
                {metrics.capturedCount} / {metrics.totalActiveMeters}
              </strong>
              <span className="meter-nav-status-label">captured</span>
            </button>

            <span className="meter-nav-status-sep" aria-hidden="true">·</span>

            <span className="meter-nav-status-item meter-nav-status-metric" title={`Approved units for ${activeDateBounds.label}`}>
              <strong className="meter-nav-status-strong meter-nav-kpi-value--success">
                {formatUnits(metrics.totalApprovedUnits)} kWh
              </strong>
              <span className="meter-nav-status-label">approved</span>
            </span>
          </div>

          <div className="meter-nav-queue-icons">
            <button
              type="button"
              className={`meter-nav-icon-btn${metrics.pendingCount > 0 ? ' meter-nav-icon-btn--warn' : ''}${isPendingQueueActive ? ' is-active' : ''}`}
              aria-pressed={isPendingQueueActive}
              aria-label={metrics.pendingCount > 0 ? `Pending Approvals (${metrics.pendingCount})` : 'Pending Approvals'}
              title={`Pending Approvals (${metrics.pendingCount})`}
              onClick={() => {
                setShowMissingOnly(false);
                setAnomaliesOnly(false);
                if (isPendingQueueActive) {
                  setStatusFilter('all');
                } else {
                  setApplied((prev) => ({ ...prev, lens: 'ledger' }));
                  setStatusFilter('pending_approval');
                }
              }}
            >
              <IconBell size={15} strokeWidth={1.8} />
              {metrics.pendingCount > 0 && (
                <span className="meter-nav-icon-badge meter-nav-icon-badge--warn" aria-hidden="true">
                  {metrics.pendingCount > 99 ? '99+' : metrics.pendingCount}
                </span>
              )}
            </button>

            <button
              type="button"
              className={`meter-nav-icon-btn${metrics.anomalyCount > 0 ? ' meter-nav-icon-btn--danger' : ''}${isAnomalyQueueActive ? ' is-active' : ''}`}
              aria-pressed={isAnomalyQueueActive}
              aria-label={metrics.anomalyCount > 0 ? `Anomalies Flagged (${metrics.anomalyCount})` : 'Anomalies Flagged'}
              title={`Anomalies Flagged (${metrics.anomalyCount})`}
              onClick={() => {
                setShowMissingOnly(false);
                setStatusFilter('all');
                if (isAnomalyQueueActive) {
                  setAnomaliesOnly(false);
                } else {
                  setApplied((prev) => ({ ...prev, lens: 'ledger' }));
                  setAnomaliesOnly(true);
                }
              }}
            >
              <IconWarning size={15} strokeWidth={1.8} />
              {metrics.anomalyCount > 0 && (
                <span className="meter-nav-icon-badge meter-nav-icon-badge--danger" aria-hidden="true">
                  {metrics.anomalyCount > 99 ? '99+' : metrics.anomalyCount}
                </span>
              )}
            </button>
          </div>
        </div>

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
                        <span>
                          {group.capturedCount}/{group.totalMeters} captured
                        </span>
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
                        <table className="billing-dir-table meter-nav-table">
                          <thead>
                            <tr>
                              <th>Meter</th>
                              <th>Partner</th>
                              <th>Usage</th>
                              <th>Status</th>
                              <th className="meter-nav-col-action" aria-label="Action" />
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
                                    <div className="meter-nav-cell-stack">
                                      <span className="meter-nav-code">{meter.meter_code}</span>
                                      {meter.meter_label && (
                                        <span className="meter-nav-cell-sub">{meter.meter_label}</span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="meter-nav-partner-cell">{partner?.partner_name || '—'}</td>
                                  <td>
                                    <div className="meter-nav-cell-stack">
                                      <span className="meter-nav-usage-val">
                                        {latestReading?.units_consumed != null
                                          ? `${formatUnits(latestReading.units_consumed)} ${meter.unit || 'kWh'}`
                                          : '—'}
                                      </span>
                                      {latestReading && (
                                        <span className="meter-nav-cell-sub billing-dir-mono">
                                          {latestReading.previous_reading ?? '—'} → {effVal ?? '—'}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td>
                                    <div className="meter-nav-cell-stack">
                                      <span className={`meter-nav-status-dot ${getStatusDotToneClass(badge.cls)}`.trim()}>
                                        {badge.label.toLowerCase()}
                                      </span>
                                      {latestReading && (
                                        <span className="meter-nav-cell-sub">
                                          {latestReading.shared_to_whatsapp_at ? 'Shared on WhatsApp' : 'Not shared'}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="meter-nav-col-action">
                                    <button
                                      type="button"
                                      className="meter-nav-row-icon-btn"
                                      onClick={() => setSelectedMeter(meter)}
                                      aria-label="History"
                                      title="View meter history"
                                    >
                                      <IconClock size={15} strokeWidth={1.7} />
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
        canReview={canReview}
        onClose={() => setSelectedMeter(null)}
        onRecalculated={loadData}
        onReviewReading={(row) => {
          setSelectedMeter(null);
          setReviewingReading(row);
        }}
      />

      {canReview && (
        <MeterReviewDrawer
          reading={reviewingReading}
          queue={pendingQueue}
          partners={partners}
          user={user}
          onClose={() => setReviewingReading(null)}
          onSelectReading={setReviewingReading}
          onReviewed={loadData}
        />
      )}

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
