import React from 'react';
import BaseDropdown from '../../../components/ui/BaseDropdown';
import { IconPlus } from '../../../components/ui/Icons';
import { BoardViewToggle } from '../../../components/ui/board-menu';
import BillingSearchInput from './BillingSearchInput';
import {
  ALL_HUBS_VALUE,
  ALL_PARTNERS_VALUE,
  STATUS_LENS_OPTIONS,
  GROUP_BY_OPTIONS,
} from '../hooks/useHubMetersSetup';

/**
 * HubMetersToolbar
 *
 * Presentational toolbar & scope summary bar for HubMetersSetup.
 */
const HubMetersToolbar = ({
  statusLens,
  onStatusLensChange,
  groupBy,
  onGroupByChange,
  selectedHubId,
  onHubChange,
  hubFilterOptions,
  selectedPartnerId,
  onPartnerChange,
  partnerFilterOptions,
  loadingBoot,
  search,
  onSearchChange,
  canCreateSetup,
  hideDesktopHeaderActions,
  isMobile,
  onOpenBulkImport,
  onOpenAddModal,
  scopeSummaryText,
  hasActiveScopeFilters,
  onResetScopeFilters,
  hasGroups,
  allGroupsExpanded,
  onToggleAllGroups,
}) => (
  <>
    <div className="billing-dir-toolbar billing-dir-toolbar--divided">
      <div className="billing-dir-toolbar-group">
        <BoardViewToggle
          options={STATUS_LENS_OPTIONS}
          value={statusLens}
          onChange={onStatusLensChange}
          ariaLabel="Meter lifecycle status view"
        />

        <BoardViewToggle
          options={GROUP_BY_OPTIONS}
          value={groupBy}
          onChange={onGroupByChange}
          ariaLabel="Group meters by"
        />
      </div>

      <div className="billing-dir-toolbar-group">
        {statusLens !== 'spare' && (
          <div className="form-input-container billing-dir-compact-select hub-meters-hub-picker">
            <BaseDropdown
              id="hub-meters-hub-select"
              value={selectedHubId}
              onChange={(val) => onHubChange(val || ALL_HUBS_VALUE)}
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
            onChange={(val) => onPartnerChange(val || ALL_PARTNERS_VALUE)}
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
          onChange={onSearchChange}
          placeholder="Search meters..."
          ariaLabel="Search hub meters"
          className="hub-meters-search-pill"
        />

        {canCreateSetup && (!hideDesktopHeaderActions || isMobile) && (
          <div className="hub-meters-toolbar-actions">
            <button
              type="button"
              className="sys-btn-ghost billing-dir-toolbar-btn"
              onClick={onOpenBulkImport}
            >
              Bulk import
            </button>

            {/* Omit duplicate Add button when MasterPageHeader already renders the primary Add CTA */}
            {!hideDesktopHeaderActions && (
              <button
                type="button"
                className="halo-button billing-dir-toolbar-btn"
                onClick={onOpenAddModal}
              >
                <IconPlus size={14} /> Add meter
              </button>
            )}
          </div>
        )}
      </div>
    </div>

    <div className="hub-meters-list-header">
      <span className="billing-dir-muted">{scopeSummaryText}</span>

      <div className="hub-meters-list-header-actions">
        {hasActiveScopeFilters && (
          <button
            type="button"
            className="billing-dir-text-btn billing-dir-text-btn--danger"
            onClick={onResetScopeFilters}
          >
            Reset Filters
          </button>
        )}
        {groupBy !== 'all' && hasGroups && (
          <button
            type="button"
            className="billing-dir-text-btn"
            onClick={onToggleAllGroups}
          >
            {allGroupsExpanded ? 'Collapse All' : 'Expand All'}
          </button>
        )}
      </div>
    </div>
  </>
);

export default HubMetersToolbar;
