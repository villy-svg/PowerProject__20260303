import { useState, useEffect, useMemo, useCallback } from 'react';
import { billingPartnerService } from '../../../services/billing/billingPartnerService';
import { getMappedMachines } from '../../../services/billing/billingMeterService';
import { getTodayDateIST } from '../../../services/billing/billingUtils';
import {
  billingMeterReadingsService,
  BILLING_PERIOD_MODES,
  getDefaultBillingMonthIST,
  getPeriodDateBounds,
  getPeriodFetchBounds,
  filterReadingsForPeriod,
  getEffectivePartner,
  isLiveNavigatorReading,
  hasAnomalies,
  isEditedByChecker,
  summarizeReadingsByMeter,
  computeNavigatorMetrics,
  groupMetersByHub,
  groupReadingsByPartner,
  groupReadingsByMonth,
  buildReadingsCsv,
} from '../../../services/billing/billingMeterReadingsService';
import {
  billingMeterApprovalService,
  isSelfSubmission,
} from '../../../services/billing/billingMeterApprovalService';
import { buildActivePartnerOptions } from '../utils/billingFormatters';

export const LENS_OPTIONS = [
  { value: 'by_hub', label: 'By Hub' },
  { value: 'by_partner', label: 'By Partner' },
  { value: 'by_month', label: 'By Month' },
  { value: 'ledger', label: 'All Readings' },
];

export const MOBILE_LENS_OPTIONS = [
  { value: 'by_hub', label: 'Hub' },
  { value: 'by_partner', label: 'Partner' },
  { value: 'by_month', label: 'Month' },
  { value: 'ledger', label: 'All' },
];

export const STATUS_FILTER_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'pending_approval', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'revision_requested', label: 'Revision Needed' },
];

export const CYCLE_MODE_OPTIONS = [
  { value: 'first_to_first', label: '1st → 1st' },
  { value: 'calendar', label: 'Calendar Month' },
];

const CYCLE_MODE_STORAGE_KEY = 'powerpod_billing_cycle_mode';

const matchesQuery = (values, q) =>
  values.some((v) => v !== null && v !== undefined && String(v).toLowerCase().includes(q));

const readSavedCycleMode = () => {
  try {
    const saved = localStorage.getItem(CYCLE_MODE_STORAGE_KEY);
    if (saved === 'first_to_first' || saved === 'calendar') return saved;
  } catch {
    // Ignore storage unavailability
  }
  return 'first_to_first';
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
 * State, data fetching, filtering, grouping memos, bulk approval, and CSV export
 * for MeterReadingsNavigator.
 */
export function useMeterReadingsNavigator({ user = null, canReview = false, defaultLens = 'by_hub' } = {}) {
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

  const activeFetchBounds = useMemo(
    () => getPeriodFetchBounds({ periodMode, billingMonth, cycleMode }),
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

  // Fetch relatively static meters & partners once on mount (and on manual refresh)
  // so period/hub/partner filter taps only trigger a single readings query on mobile.
  const loadStaticMetadata = useCallback(async () => {
    const [metersRes, partnersRes] = await Promise.allSettled([
      billingMeterReadingsService.listAllActiveMeters(),
      billingPartnerService.listPartners({ includeInactive: true }),
    ]);
    return { metersRes, partnersRes };
  }, []);

  const fetchReadingsOnly = useCallback(async () => {
    const { fromDate, toDate } = activeFetchBounds;
    return billingMeterReadingsService.listReadings({
      fromDate,
      toDate,
      hubId: hubFilter || null,
      partnerId: partnerFilter || null,
      includeSuperseded,
      limit: periodMode === 'month' ? 500 : 2000,
    });
  }, [activeFetchBounds, hubFilter, partnerFilter, includeSuperseded, periodMode]);

  useEffect(() => {
    let cancelled = false;
    loadStaticMetadata().then(({ metersRes, partnersRes }) => {
      if (cancelled) return;
      if (metersRes.status === 'fulfilled') setActiveMeters(metersRes.value);
      if (partnersRes.status === 'fulfilled') setPartners(partnersRes.value);
    });
    return () => {
      cancelled = true;
    };
  }, [loadStaticMetadata]);

  useEffect(() => {
    let cancelled = false;
    fetchReadingsOnly()
      .then((rows) => {
        if (cancelled) return;
        setReadings(rows);
        setError('');
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err?.message || 'Unable to load meter readings');
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchReadingsOnly]);

  const loadData = useCallback(async () => {
    setLoading(true);
    const [metaRes, readingsRes] = await Promise.allSettled([
      loadStaticMetadata(),
      fetchReadingsOnly(),
    ]);
    if (metaRes.status === 'fulfilled') {
      if (metaRes.value.metersRes.status === 'fulfilled') {
        setActiveMeters(metaRes.value.metersRes.value);
      }
      if (metaRes.value.partnersRes.status === 'fulfilled') {
        setPartners(metaRes.value.partnersRes.value);
      }
    }
    if (readingsRes.status === 'fulfilled') {
      setReadings(readingsRes.value);
      setError('');
    } else {
      setError(readingsRes.reason?.message || 'Unable to load meter readings');
    }
    setLoading(false);
  }, [loadStaticMetadata, fetchReadingsOnly]);

  const handleReadingReviewed = useCallback(
    async (updated, action) => {
      if (updated && (action === 'reopened' || action === 'anomalies_accepted')) {
        setReviewingReading((prev) =>
          prev && prev.id === updated.id
            ? {
                ...prev,
                ...updated,
                hub: updated.hub || prev.hub,
                meter: updated.meter || prev.meter,
                tentative_partner: updated.tentative_partner || prev.tentative_partner,
                approved_partner: updated.approved_partner || prev.approved_partner,
              }
            : prev
        );
      }
      await loadData();
    },
    [loadData]
  );

  // Resolve 1st-to-3rd grace-window billing month boundaries & exclude rejected readings
  // (rejected readings remain visible inside MeterHistoryModal).
  const periodReadings = useMemo(
    () =>
      filterReadingsForPeriod(
        readings.filter((r) => r && r.status !== 'rejected'),
        { periodMode, billingMonth, cycleMode }
      ),
    [readings, periodMode, billingMonth, cycleMode]
  );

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
    () => computeNavigatorMetrics({ activeMeters: scopedActiveMeters, readings: periodReadings }),
    [scopedActiveMeters, periodReadings]
  );

  // Filtered readings for Pending/Anomaly queues, audit filters & CSV export
  const filteredReadings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return periodReadings.filter((r) => {
      if (!includeSuperseded && !isLiveNavigatorReading(r)) return false;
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
  }, [periodReadings, includeSuperseded, statusFilter, anomaliesOnly, editedOnly, notSharedOnly, search]);

  // Collapse default All Readings view to 1 meter-wise row (deep mid-month history lives in MeterHistoryModal).
  // Keep individual actionable rows when a queue or audit filter is active so nothing is hidden from reviewers.
  const isActionableQueueMode =
    statusFilter !== 'all' || anomaliesOnly || editedOnly || notSharedOnly || includeSuperseded;

  const ledgerReadings = useMemo(
    () => (isActionableQueueMode ? filteredReadings : summarizeReadingsByMeter(filteredReadings)),
    [isActionableQueueMode, filteredReadings]
  );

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

  const clearSelectedRows = useCallback((rowsToClear) => {
    setSelectedPendingIds((prev) => {
      const next = new Set(prev);
      rowsToClear.forEach((r) => next.delete(r.id));
      return next;
    });
    setBulkAllowSelfOverride(false);
  }, []);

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
        const target = row.actionableReading || row;
        try {
          await billingMeterApprovalService.reviewReading({
            readingId: target.id,
            decision: 'approved',
            approvedReading: target.submitted_reading,
            approvedPartnerId: target.approved_tentative_partner_id || target.tentative_partner_id || null,
            isMeterReset: Boolean(target.is_meter_reset),
            allowSelfOverride: isMasterAdmin && bulkAllowSelfOverride,
            actorUser: user,
          });
          approvedCount += 1;
          approvedIds.add(target.id);
        } catch (err) {
          failedMessages.push(`${target.meter?.meter_code || target.id}: ${err.message || 'failed'}`);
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
    const groups = groupMetersByHub({
      activeMeters: scopedActiveMeters,
      readings: periodReadings,
      periodToDate: periodMode === 'month' ? activeDateBounds.toDate : null,
      todayDate: getTodayDateIST(),
    });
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
  }, [scopedActiveMeters, periodReadings, periodMode, activeDateBounds.toDate, search]);

  const partnerGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const scopedPartners = partnerFilter
      ? partners.filter((p) => p.id === partnerFilter)
      : partners;
    const groups = groupReadingsByPartner({
      activeMeters: scopedActiveMeters,
      readings: periodReadings,
      partners: scopedPartners,
    });
    if (!q) return groups;
    return groups.filter((g) =>
      matchesQuery([g.partnerName, g.partnerCode, g.whatsappTag], q)
    );
  }, [scopedActiveMeters, periodReadings, partners, partnerFilter, search]);

  const monthGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const groups = groupReadingsByMonth({ readings: periodReadings, cycleMode });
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
  }, [periodReadings, cycleMode, search]);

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
    () =>
      buildActivePartnerOptions(partners, {
        includeAllLabel: 'All Partners',
        labelMode: 'name',
      }),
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

  const toggleExpand = useCallback((id) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const isPendingQueueActive = !showMissingOnly && lens === 'ledger' && statusFilter === 'pending_approval';
  const isAnomalyQueueActive = !showMissingOnly && lens === 'ledger' && anomaliesOnly;

  const togglePendingQueue = useCallback(() => {
    setShowMissingOnly(false);
    setAnomaliesOnly(false);
    if (isPendingQueueActive) {
      setStatusFilter('all');
    } else {
      setApplied((prev) => ({ ...prev, lens: 'ledger' }));
      setStatusFilter('pending_approval');
    }
  }, [isPendingQueueActive]);

  const toggleAnomalyQueue = useCallback(() => {
    setShowMissingOnly(false);
    setStatusFilter('all');
    if (isAnomalyQueueActive) {
      setAnomaliesOnly(false);
    } else {
      setApplied((prev) => ({ ...prev, lens: 'ledger' }));
      setAnomaliesOnly(true);
    }
  }, [isAnomalyQueueActive]);

  const meterById = useMemo(
    () => new Map(activeMeters.map((m) => [m.id, m])),
    [activeMeters]
  );

  return {
    isMasterAdmin,
    lens,
    periodMode,
    billingMonth,
    cycleMode,
    hubFilter,
    partnerFilter,
    showMissingOnly,
    setShowMissingOnly,
    activeMeters,
    meterById,
    partners,
    loading,
    error,
    statusFilter,
    setStatusFilter,
    anomaliesOnly,
    setAnomaliesOnly,
    editedOnly,
    setEditedOnly,
    notSharedOnly,
    setNotSharedOnly,
    includeSuperseded,
    setIncludeSuperseded,
    search,
    setSearch,
    filtersOpen,
    setFiltersOpen,
    actionsMenuOpen,
    setActionsMenuOpen,
    expandedIds,
    selectedMeter,
    setSelectedMeter,
    reviewingReading,
    setReviewingReading,
    bulkImportOpen,
    setBulkImportOpen,
    bulkImportTab,
    lastImportBatch,
    setLastImportBatch,
    undoingLastBatch,
    statusNotice,
    selectedPendingIds,
    bulkApproving,
    bulkAllowSelfOverride,
    setBulkAllowSelfOverride,
    activeDateBounds,
    activePeriodText,
    compactPeriodLabel,
    activeFilterCount,
    metrics,
    filteredReadings,
    ledgerReadings,
    pendingQueue,
    hubGroups,
    partnerGroups,
    monthGroups,
    hubFilterOptions,
    partnerFilterOptions,
    isPendingQueueActive,
    isAnomalyQueueActive,
    handleResetFilters,
    updateFilter,
    handleLensChange,
    loadData,
    handleReadingReviewed,
    isRowBulkApprovable,
    toggleSelectRow,
    toggleSelectAllInRows,
    clearSelectedRows,
    handleBulkApprove,
    handleExportCsv,
    handleOpenBulkImport,
    handleBulkImported,
    handleBulkUndone,
    handleUndoLastBatch,
    toggleExpand,
    togglePendingQueue,
    toggleAnomalyQueue,
  };
}
