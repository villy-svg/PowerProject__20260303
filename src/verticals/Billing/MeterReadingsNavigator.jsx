// @prod-critical
import React, { useImperativeHandle, useEffect, useMemo } from 'react';
import StatusMsg from '../../components/ui/StatusMsg';
import InlineNavTray from '../../components/ui/InlineNavTray';
import MobileFilterSheet from '../../components/ui/MobileFilterSheet';
import {
  IconBell,
  IconWarning,
  IconFilter,
  IconHubs,
  IconPeople,
  IconClock,
  IconList,
  IconX,
} from '../../components/ui/Icons';
import { BoardViewToggle, DataOperationsDropdown } from '../../components/ui/board-menu';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import { formatMeterNumber } from '../../services/billing/billingMeterReadingsService';
import MeterHistoryModal from './MeterHistoryModal';
import MeterReadingsBulkImportModal from './MeterReadingsBulkImportModal';
import MeterReviewDrawer from './MeterReviewDrawer';
import BillingAccordionCard from './BillingAccordionCard';
import BillingSearchInput from './components/BillingSearchInput';
import NavigatorFilterPanel from './components/NavigatorFilterPanel';
import ReadingsTableView from './components/ReadingsTableView';
import MissingMetersPanel from './components/MissingMetersPanel';
import HubReadingsAccordion from './components/HubReadingsAccordion';
import {
  useMeterReadingsNavigator,
  LENS_OPTIONS,
  MOBILE_LENS_OPTIONS,
} from './hooks/useMeterReadingsNavigator';
import '../../styles/ManagementForms.css';
import './BillingDirectory.css';
import './MeterReadingsNavigator.css';

/**
 * MeterReadingsNavigator (Sub-Runbook 1E)
 *
 * All-hubs command center with live KPI strip, switchable lenses
 * (By Hub / By Partner / By Month / All Readings Ledger), Missing Meters drill-down,
 * Meter History modal, and CSV export. Zero Zoho or Google Sheets calls.
 */
const MOBILE_LENS_ICONS = {
  by_hub: <IconHubs size={14} />,
  by_partner: <IconPeople size={14} />,
  by_month: <IconClock size={14} />,
  ledger: <IconList size={14} />,
};

const MeterReadingsNavigator = ({
  user = null,
  canReview = false,
  defaultLens = 'by_hub',
  actionsRef = null,
  hideDesktopExport = false,
  externalFiltersOpen,
  onExternalFiltersOpenChange,
  onActiveFilterCountChange,
}) => {
  const { isMobile } = useLayoutShell();
  const nav = useMeterReadingsNavigator({ user, canReview, defaultLens });

  const usesExternalMobileFilters = isMobile && externalFiltersOpen !== undefined;
  const isFiltersOpen = usesExternalMobileFilters ? externalFiltersOpen : nav.filtersOpen;
  const setFiltersOpen = usesExternalMobileFilters
    ? (next) => {
        const val = typeof next === 'function' ? next(externalFiltersOpen) : next;
        onExternalFiltersOpenChange?.(val);
      }
    : nav.setFiltersOpen;

  const totalActiveFilters = nav.activeFilterCount + (nav.search.trim() ? 1 : 0);
  useEffect(() => {
    onActiveFilterCountChange?.(totalActiveFilters);
  }, [totalActiveFilters, onActiveFilterCountChange]);

  const mobileLensItems = useMemo(
    () =>
      MOBILE_LENS_OPTIONS.map((opt) => ({
        ...opt,
        icon: MOBILE_LENS_ICONS[opt.value],
      })),
    []
  );

  const mobileSearchConfig = useMemo(
    () => ({
      value: nav.search,
      onChange: nav.setSearch,
      placeholder: 'Search meter, hub, partner…',
      ariaLabel: 'Search meter readings',
    }),
    [nav.search, nav.setSearch]
  );

  useImperativeHandle(
    actionsRef,
    () => ({
      exportCsv: nav.handleExportCsv,
      refresh: nav.loadData,
      openBulkImport: nav.handleOpenBulkImport,
    }),
    [nav.handleExportCsv, nav.loadData, nav.handleOpenBulkImport]
  );

  const sharedReadingsTableProps = {
    isMobile,
    meterById: nav.meterById,
    canReview,
    isMasterAdmin: nav.isMasterAdmin,
    userId: user?.id || null,
    selectedPendingIds: nav.selectedPendingIds,
    bulkApproving: nav.bulkApproving,
    bulkAllowSelfOverride: nav.bulkAllowSelfOverride,
    isRowBulkApprovable: nav.isRowBulkApprovable,
    onToggleSelectRow: nav.toggleSelectRow,
    onToggleSelectAllInRows: nav.toggleSelectAllInRows,
    onClearSelectedRows: nav.clearSelectedRows,
    onBulkApprove: nav.handleBulkApprove,
    onToggleBulkAllowSelfOverride: nav.setBulkAllowSelfOverride,
    onSelectMeter: nav.setSelectedMeter,
    onReviewReading: nav.setReviewingReading,
  };

  const filterPanelProps = {
    isMobile,
    isMasterAdmin: nav.isMasterAdmin,
    lens: nav.lens,
    showMissingOnly: nav.showMissingOnly,
    periodMode: nav.periodMode,
    billingMonth: nav.billingMonth,
    cycleMode: nav.cycleMode,
    hubFilter: nav.hubFilter,
    partnerFilter: nav.partnerFilter,
    activeDateBoundsLabel: nav.activeDateBounds.label,
    hubFilterOptions: nav.hubFilterOptions,
    partnerFilterOptions: nav.partnerFilterOptions,
    statusFilter: nav.statusFilter,
    anomaliesOnly: nav.anomaliesOnly,
    editedOnly: nav.editedOnly,
    notSharedOnly: nav.notSharedOnly,
    includeSuperseded: nav.includeSuperseded,
    activeFilterCount: nav.activeFilterCount,
    filteredCount: nav.filteredReadings.length,
    onUpdateFilter: nav.updateFilter,
    onStatusFilterChange: nav.setStatusFilter,
    onToggleAnomaliesOnly: () => nav.setAnomaliesOnly((p) => !p),
    onToggleEditedOnly: () => nav.setEditedOnly((p) => !p),
    onToggleNotSharedOnly: () => nav.setNotSharedOnly((p) => !p),
    onToggleIncludeSuperseded: () => nav.setIncludeSuperseded((p) => !p),
    onResetFilters: nav.handleResetFilters,
    onExportCsv: () => {
      nav.handleExportCsv();
      if (isMobile) setFiltersOpen(false);
    },
    onOpenBulkImport: (tab) => {
      if (isMobile) setFiltersOpen(false);
      nav.handleOpenBulkImport(tab);
    },
  };

  return (
    <div className="meter-nav-root">
      {nav.error && (
        <div role="alert">
          <StatusMsg msg={{ type: 'error', text: nav.error }} />
        </div>
      )}

      {nav.statusNotice && (
        <div role="status">
          <StatusMsg msg={nav.statusNotice} />
        </div>
      )}

      {nav.isMasterAdmin && nav.lastImportBatch && (() => {
        const customBatchLabel =
          nav.lastImportBatch.batchLabel &&
          !/^Bulk historical import/i.test(nav.lastImportBatch.batchLabel)
            ? nav.lastImportBatch.batchLabel
            : '';
        return (
          <div className="meter-undo-banner" role="status" aria-label="Recent bulk import undo">
            <div className="meter-undo-banner-copy">
              <strong>
                Imported {nav.lastImportBatch.insertedCount} reading
                {nav.lastImportBatch.insertedCount === 1 ? '' : 's'}
              </strong>{' '}
              across {nav.lastImportBatch.meterCount} meter
              {nav.lastImportBatch.meterCount === 1 ? '' : 's'}
              {customBatchLabel ? ` · ${customBatchLabel}` : ''}.
            </div>
            <div className="meter-undo-banner-actions">
              <button
                type="button"
                className="sys-inline-action sys-inline-action--danger meter-undo-banner-action"
                disabled={nav.undoingLastBatch}
                onClick={nav.handleUndoLastBatch}
              >
                {nav.undoingLastBatch ? 'Undoing...' : 'Undo import'}
              </button>
              <button
                type="button"
                className="sys-inline-action meter-undo-banner-action"
                disabled={nav.undoingLastBatch}
                onClick={() => nav.handleOpenBulkImport('batches')}
              >
                All batches
              </button>
              <button
                type="button"
                className="sys-icon-btn sys-icon-btn--borderless sys-icon-btn--round"
                disabled={nav.undoingLastBatch}
                onClick={() => nav.setLastImportBatch(null)}
                aria-label="Dismiss undo banner"
                title="Dismiss"
              >
                &times;
              </button>
            </div>
          </div>
        );
      })()}

      {/* Unified Navigation Card — blended mobile lens tray + bottom-sheet filters/search; desktop inline toolbar */}
      <section className="billing-dir-card">
        {isMobile ? (
          <div className="meter-nav-mobile-head">
            <InlineNavTray
              items={mobileLensItems}
              value={nav.lens}
              onChange={nav.handleLensChange}
              ariaLabel="Group readings by"
              compact={true}
            />
            {!usesExternalMobileFilters && (
              <div className="meter-nav-mobile-standalone-bar">
                <button
                  type="button"
                  className={`meter-nav-filter-toggle ${
                    isFiltersOpen ? 'is-open' : ''
                  } ${totalActiveFilters > 0 ? 'has-active' : ''}`.trim()}
                  aria-expanded={isFiltersOpen}
                  onClick={() => setFiltersOpen((prev) => !prev)}
                >
                  <IconFilter size={14} strokeWidth={1.8} />
                  <span>Filters</span>
                  {totalActiveFilters > 0 && (
                    <span className="meter-nav-filter-count" aria-hidden="true">
                      {totalActiveFilters}
                    </span>
                  )}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="billing-dir-toolbar meter-nav-row-compact">
            <div className="billing-dir-toolbar-group meter-nav-lens-group">
              <div className="meter-nav-lens-scroll">
                <BoardViewToggle
                  options={LENS_OPTIONS}
                  value={nav.lens}
                  onChange={nav.handleLensChange}
                  ariaLabel="Group readings by"
                />
              </div>
            </div>

            <div className="billing-dir-toolbar-group meter-nav-search-actions">
              <BillingSearchInput
                value={nav.search}
                onChange={nav.setSearch}
                placeholder="Search..."
                ariaLabel="Search meter readings"
                className="meter-nav-search-pill"
              />

              <button
                type="button"
                className={`meter-nav-filter-toggle ${
                  isFiltersOpen ? 'is-open' : ''
                } ${nav.activeFilterCount > 0 ? 'has-active' : ''}`.trim()}
                aria-expanded={isFiltersOpen}
                onClick={() => setFiltersOpen((prev) => !prev)}
              >
                <IconFilter size={14} strokeWidth={1.8} />
                <span>Filters</span>
                {nav.activeFilterCount > 0 && (
                  <span className="meter-nav-filter-count" aria-hidden="true">
                    {nav.activeFilterCount}
                  </span>
                )}
              </button>

              {!hideDesktopExport && (
                <DataOperationsDropdown
                  label="Actions"
                  isOpen={nav.actionsMenuOpen}
                  onToggle={nav.setActionsMenuOpen}
                >
                  <button
                    type="button"
                    className="master-action-btn"
                    onClick={() => {
                      nav.handleExportCsv();
                      nav.setActionsMenuOpen(false);
                    }}
                    disabled={nav.filteredReadings.length === 0}
                  >
                    Export CSV
                  </button>
                  {nav.isMasterAdmin && (
                    <button
                      type="button"
                      className="master-action-btn"
                      onClick={() => {
                        nav.handleOpenBulkImport('import');
                        nav.setActionsMenuOpen(false);
                      }}
                    >
                      Bulk Import
                    </button>
                  )}
                </DataOperationsDropdown>
              )}
            </div>
          </div>
        )}

        {isMobile ? (
          <MobileFilterSheet
            isOpen={isFiltersOpen}
            onClose={() => setFiltersOpen(false)}
            title="Search & Filters"
            search={mobileSearchConfig}
          >
            <NavigatorFilterPanel {...filterPanelProps} />
          </MobileFilterSheet>
        ) : (
          isFiltersOpen && <NavigatorFilterPanel {...filterPanelProps} />
        )}

        {/* Quiet Inline Status Strip */}
        <div className="meter-nav-status-strip" role="region" aria-label="Meter Readings Summary">
          <div className="meter-nav-status-metrics">
            <button
              type="button"
              className="meter-nav-status-btn meter-nav-status-period"
              onClick={() => setFiltersOpen((prev) => !prev)}
              title={`Billing period: ${nav.activeDateBounds.label}. Click to change period or filters.`}
            >
              {nav.compactPeriodLabel}
            </button>

            <span className="meter-nav-status-sep" aria-hidden="true">·</span>

            <button
              type="button"
              className={`meter-nav-status-btn meter-nav-status-metric${nav.showMissingOnly ? ' is-active' : ''}`}
              aria-pressed={nav.showMissingOnly}
              aria-label={`Coverage: ${nav.metrics.capturedCount} of ${nav.metrics.totalActiveMeters} captured, ${nav.metrics.missingMeters.length} missing`}
              onClick={() => nav.setShowMissingOnly((prev) => !prev)}
              title="Click to inspect Missing / Uncaptured Meters"
            >
              <strong className="meter-nav-status-strong">
                {nav.metrics.capturedCount} / {nav.metrics.totalActiveMeters}
              </strong>
              <span className="meter-nav-status-label">captured</span>
            </button>

            <span className="meter-nav-status-sep" aria-hidden="true">·</span>

            <span
              className="meter-nav-status-item meter-nav-status-metric"
              title={`Approved units for ${nav.activeDateBounds.label}`}
            >
              <strong className="meter-nav-status-strong meter-nav-kpi-value--success">
                {formatMeterNumber(nav.metrics.totalApprovedUnits)} kWh
              </strong>
              <span className="meter-nav-status-label">approved</span>
            </span>
          </div>

          <div className="meter-nav-queue-icons">
            <button
              type="button"
              className={`meter-nav-icon-btn${nav.metrics.pendingCount > 0 ? ' meter-nav-icon-btn--warn' : ''}${nav.isPendingQueueActive ? ' is-active' : ''}`}
              aria-pressed={nav.isPendingQueueActive}
              aria-label={nav.metrics.pendingCount > 0 ? `Pending Approvals (${nav.metrics.pendingCount})` : 'Pending Approvals'}
              title={`Pending Approvals (${nav.metrics.pendingCount})`}
              onClick={nav.togglePendingQueue}
            >
              <IconBell size={15} strokeWidth={1.8} />
              {nav.metrics.pendingCount > 0 && (
                <span className="meter-nav-icon-badge meter-nav-icon-badge--warn" aria-hidden="true">
                  {nav.metrics.pendingCount > 99 ? '99+' : nav.metrics.pendingCount}
                </span>
              )}
            </button>

            <button
              type="button"
              className={`meter-nav-icon-btn${nav.metrics.anomalyCount > 0 ? ' meter-nav-icon-btn--danger' : ''}${nav.isAnomalyQueueActive ? ' is-active' : ''}`}
              aria-pressed={nav.isAnomalyQueueActive}
              aria-label={nav.metrics.anomalyCount > 0 ? `Anomalies Flagged (${nav.metrics.anomalyCount})` : 'Anomalies Flagged'}
              title={`Anomalies Flagged (${nav.metrics.anomalyCount})`}
              onClick={nav.toggleAnomalyQueue}
            >
              <IconWarning size={15} strokeWidth={1.8} />
              {nav.metrics.anomalyCount > 0 && (
                <span className="meter-nav-icon-badge meter-nav-icon-badge--danger" aria-hidden="true">
                  {nav.metrics.anomalyCount > 99 ? '99+' : nav.metrics.anomalyCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {isMobile && nav.search.trim() !== '' && (
          <div className="sys-active-search-bar meter-nav-active-search" role="status">
            <span className="sys-active-search-bar__text">Search: “{nav.search.trim()}”</span>
            <button
              type="button"
              className="sys-active-search-bar__clear"
              onClick={() => nav.setSearch('')}
              aria-label="Clear search"
            >
              <IconX size={15} />
            </button>
          </div>
        )}

        {/* Lens Content */}
        {nav.loading ? (
          <p className="billing-dir-empty">Loading meter readings...</p>
        ) : nav.showMissingOnly ? (
          <MissingMetersPanel
            missingMeters={nav.metrics.missingMeters}
            activePeriodText={nav.activePeriodText}
            backLensLabel={LENS_OPTIONS.find((o) => o.value === nav.lens)?.label || ''}
            isMobile={isMobile}
            onBack={() => nav.setShowMissingOnly(false)}
            onSelectMeter={nav.setSelectedMeter}
          />
        ) : nav.lens === 'by_hub' ? (
          <HubReadingsAccordion
            hubGroups={nav.hubGroups}
            meterById={nav.meterById}
            expandedIds={nav.expandedIds}
            isMobile={isMobile}
            onToggleExpand={nav.toggleExpand}
            onSelectMeter={nav.setSelectedMeter}
          />
        ) : nav.lens === 'by_partner' ? (
          nav.partnerGroups.length === 0 ? (
            <p className="billing-dir-empty">
              No partner-linked meters or readings for {nav.activePeriodText}. Assign Default Partners in Hub Meters Setup or capture readings.
            </p>
          ) : (
            <div className="billing-dir-accordion-list">
              {nav.partnerGroups.map((group) => (
                <BillingAccordionCard
                  key={group.partnerId}
                  badge={group.partnerCode}
                  title={group.partnerName}
                  rightText={`${formatMeterNumber(group.approvedUnits)} kWh`}
                  isOpen={Boolean(nav.expandedIds[group.partnerId])}
                  onToggle={() => nav.toggleExpand(group.partnerId)}
                  bodyClassName="billing-dir-table-wrap"
                  meta={
                    <>
                      <span>
                        {group.meterCount} meter{group.meterCount === 1 ? '' : 's'} · {group.hubCount} hub{group.hubCount === 1 ? '' : 's'}
                      </span>
                      {group.missingCount > 0 && <span>· {group.missingCount} missing</span>}
                      {group.pendingCount > 0 && (
                        <span className="meter-nav-meta--warn">· {group.pendingCount} pending</span>
                      )}
                      {group.excludeFromUnitTotals && (
                        <span>· Excluded from totals</span>
                      )}
                    </>
                  }
                >
                  {group.readings.length === 0 ? (
                    <p className="billing-dir-empty">
                      No readings captured for {group.partnerName} in {nav.activePeriodText} yet.
                    </p>
                  ) : (
                    <ReadingsTableView
                      rows={group.readings}
                      showPartner={false}
                      {...sharedReadingsTableProps}
                    />
                  )}
                </BillingAccordionCard>
              ))}
            </div>
          )
        ) : nav.lens === 'by_month' ? (
          nav.monthGroups.length === 0 ? (
            <p className="billing-dir-empty">
              No meter readings found for {nav.activePeriodText}.
            </p>
          ) : (
            <div className="billing-dir-accordion-list">
              {nav.monthGroups.map((group) => (
                <BillingAccordionCard
                  key={group.monthKey}
                  badge={group.monthKey}
                  title={group.monthLabel}
                  rightText={`${formatMeterNumber(group.approvedUnits)} kWh`}
                  isOpen={Boolean(nav.expandedIds[group.monthKey])}
                  onToggle={() => nav.toggleExpand(group.monthKey)}
                  bodyClassName="billing-dir-table-wrap"
                  meta={
                    <>
                      <span>
                        {group.meterCount} meter{group.meterCount === 1 ? '' : 's'} · {group.hubCount} hub{group.hubCount === 1 ? '' : 's'}
                      </span>
                      {group.pendingCount > 0 && (
                        <span className="meter-nav-meta--warn">· {group.pendingCount} pending</span>
                      )}
                      {group.anomalyCount > 0 && (
                        <span className="meter-nav-meta--danger">
                          · {group.anomalyCount} alert{group.anomalyCount === 1 ? '' : 's'}
                        </span>
                      )}
                    </>
                  }
                >
                  <ReadingsTableView
                    rows={group.readings}
                    showPartner={true}
                    {...sharedReadingsTableProps}
                  />
                </BillingAccordionCard>
              ))}
            </div>
          )
        ) : nav.ledgerReadings.length === 0 ? (
          <p className="billing-dir-empty">
            No meter readings match the current filters for {nav.activePeriodText}.
          </p>
        ) : (
          <div className="billing-dir-table-wrap">
            <ReadingsTableView
              rows={nav.ledgerReadings}
              showPartner={true}
              {...sharedReadingsTableProps}
            />
          </div>
        )}
      </section>

      <MeterHistoryModal
        meter={nav.selectedMeter}
        isMasterAdmin={nav.isMasterAdmin}
        canReview={canReview}
        onClose={() => nav.setSelectedMeter(null)}
        onRecalculated={nav.loadData}
        onReviewReading={(row) => {
          nav.setSelectedMeter(null);
          nav.setReviewingReading(row);
        }}
      />

      {canReview && (
        <MeterReviewDrawer
          reading={nav.reviewingReading}
          queue={nav.pendingQueue}
          partners={nav.partners}
          activeMeters={nav.activeMeters}
          user={user}
          onClose={() => nav.setReviewingReading(null)}
          onSelectReading={nav.setReviewingReading}
          onReviewed={nav.handleReadingReviewed}
        />
      )}

      {nav.isMasterAdmin && (
        <MeterReadingsBulkImportModal
          isOpen={nav.bulkImportOpen}
          onClose={() => nav.setBulkImportOpen(false)}
          meters={nav.activeMeters}
          partners={nav.partners}
          userId={user?.id || null}
          initialTab={nav.bulkImportTab}
          onImported={nav.handleBulkImported}
          onUndone={nav.handleBulkUndone}
        />
      )}
    </div>
  );
};

export default MeterReadingsNavigator;
