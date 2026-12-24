import React from 'react';
import BaseDropdown from '../../../components/ui/BaseDropdown';
import { BoardFilterPill, BoardFilterGroup } from '../../../components/ui/board-menu';
import { BILLING_PERIOD_MODES } from '../../../services/billing/billingMeterReadingsService';
import {
  CYCLE_MODE_OPTIONS,
  STATUS_FILTER_OPTIONS,
} from '../hooks/useMeterReadingsNavigator';

/**
 * Collapsible filter drawer for MeterReadingsNavigator (Period, Cycle, Scope, Ledger flags).
 */
const NavigatorFilterPanel = ({
  isMobile = false,
  isMasterAdmin = false,
  lens = 'by_hub',
  showMissingOnly = false,
  periodMode = 'month',
  billingMonth = '',
  cycleMode = 'first_to_first',
  hubFilter = '',
  partnerFilter = '',
  activeDateBoundsLabel = '',
  hubFilterOptions = [],
  partnerFilterOptions = [],
  statusFilter = 'all',
  anomaliesOnly = false,
  editedOnly = false,
  notSharedOnly = false,
  includeSuperseded = false,
  activeFilterCount = 0,
  filteredCount = 0,
  onUpdateFilter,
  onStatusFilterChange,
  onToggleAnomaliesOnly,
  onToggleEditedOnly,
  onToggleNotSharedOnly,
  onToggleIncludeSuperseded,
  onResetFilters,
  onExportCsv,
  onOpenBulkImport,
}) => (
  <div className="meter-nav-filter-panel" role="region" aria-label="Filter readings">
    <div className="meter-nav-filter-panel__row">
      <div className="meter-nav-filter-field">
        <div className="meter-nav-field-head">
          <span className="meter-nav-bar-label">Period</span>
          <span className="meter-nav-date-bounds">{activeDateBoundsLabel}</span>
        </div>
        <div className="meter-nav-filter-controls">
          <div className="form-input-container billing-dir-compact-select meter-nav-period-filter">
            <BaseDropdown
              id="meter-nav-period-mode"
              value={periodMode}
              onChange={(val) => onUpdateFilter({ periodMode: val || 'month' })}
              options={BILLING_PERIOD_MODES}
              mode="single"
              searchable={false}
              sheetTitle="Period"
              placeholder="Single Month"
            />
          </div>

          {periodMode === 'month' && (
            <div className="form-input-container billing-dir-compact-select meter-nav-month-input">
              <input
                type="month"
                aria-label="Billing Month"
                value={billingMonth}
                onChange={(e) => e.target.value && onUpdateFilter({ billingMonth: e.target.value })}
              />
            </div>
          )}

          <div className="form-input-container billing-dir-compact-select meter-nav-cycle-filter">
            <BaseDropdown
              id="meter-nav-cycle-mode"
              value={cycleMode}
              onChange={(val) => onUpdateFilter({ cycleMode: val || 'first_to_first' })}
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
          <div className="form-input-container billing-dir-compact-select meter-nav-hub-filter">
            <BaseDropdown
              id="meter-nav-hub-filter"
              value={hubFilter}
              onChange={(val) => onUpdateFilter({ hubFilter: val || '' })}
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
              value={partnerFilter}
              onChange={(val) => onUpdateFilter({ partnerFilter: val || '' })}
              options={partnerFilterOptions}
              mode="single"
              searchable={true}
              sheetTitle="Filter by Partner"
              placeholder="All Partners"
            />
          </div>
        </div>
      </div>
    </div>

    {!showMissingOnly && lens === 'ledger' && (
      <div className="meter-nav-filter-panel__row meter-nav-filter-panel__row--ledger">
        <div className="form-input-container billing-dir-compact-select meter-nav-status-filter">
          <BaseDropdown
            id="meter-nav-status-filter"
            value={statusFilter}
            onChange={(val) => onStatusFilterChange(val || 'all')}
            options={STATUS_FILTER_OPTIONS}
            mode="single"
            searchable={false}
            sheetTitle="Reading Status"
          />
        </div>
        <BoardFilterGroup ariaLabel="Reading quick filters" className="meter-nav-pill-wrap">
          <BoardFilterPill active={anomaliesOnly} onClick={onToggleAnomaliesOnly}>
            {isMobile ? 'Anomalies' : 'Anomalies Only'}
          </BoardFilterPill>
          <BoardFilterPill active={editedOnly} onClick={onToggleEditedOnly}>
            {isMobile ? 'Edited' : 'Edited by Checker'}
          </BoardFilterPill>
          <BoardFilterPill active={notSharedOnly} onClick={onToggleNotSharedOnly}>
            Not Shared
          </BoardFilterPill>
          <BoardFilterPill active={includeSuperseded} onClick={onToggleIncludeSuperseded}>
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
            className="billing-dir-text-btn billing-dir-text-btn--danger"
            onClick={onResetFilters}
          >
            Reset Filters
          </button>
        )}

        {isMobile && (
          <div className="meter-nav-drawer-utils">
            <button
              type="button"
              className="meter-nav-drawer-util-btn"
              onClick={onExportCsv}
              disabled={filteredCount === 0}
            >
              Export CSV
            </button>

            {isMasterAdmin && (
              <button
                type="button"
                className="meter-nav-drawer-util-btn"
                onClick={() => onOpenBulkImport('import')}
              >
                Bulk Import
              </button>
            )}
          </div>
        )}
      </div>
    )}
  </div>
);

export default NavigatorFilterPanel;
