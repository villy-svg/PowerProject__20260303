// @prod-critical
import React, { useImperativeHandle } from 'react';
import StatusMsg from '../../components/ui/StatusMsg';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import HubMeterBulkImportModal from './HubMeterBulkImportModal';
import HubMeterLifecycleModal from './HubMeterLifecycleModal';
import BillingAccessDenied from './BillingAccessDenied';
import BillingAccordionCard from './BillingAccordionCard';
import AddMeterModal from './components/AddMeterModal';
import HubMetersList from './components/HubMetersList';
import HubMetersToolbar from './components/HubMetersToolbar';
import { useHubMetersSetup } from './hooks/useHubMetersSetup';
import '../../styles/ManagementForms.css';
import './BillingDirectory.css';
import './HubMetersSetup.css';

/**
 * HubMetersSetup
 *
 * Sub-Runbook 1B Part 2 — Admin/Editor Hub Meters Directory & Lifecycle.
 * Thin container composing useHubMetersSetup, HubMetersToolbar, HubMetersList,
 * and Add / Bulk Import / Lifecycle modals.
 */
const HubMetersSetup = ({ user, permissions, actionsRef = null, hideDesktopHeaderActions = false }) => {
  const { isMobile } = useLayoutShell();
  const s = useHubMetersSetup({ user, permissions });

  useImperativeHandle(
    actionsRef,
    () => ({
      openAddModal: s.openAddModal,
      openBulkImport: () => s.setIsBulkOpen(true),
    }),
    [s.openAddModal, s.setIsBulkOpen]
  );

  if (!s.canViewSetup) {
    return (
      <BillingAccessDenied message="You do not have permission to access Meter Setup. Contact your Master Admin to request Billing → Meter Setup access." />
    );
  }

  const sharedListProps = {
    isMobile,
    meterById: s.meterById,
    statusLens: s.statusLens,
    sortConfig: s.sortConfig,
    canCreateSetup: s.canCreateSetup,
    canUpdateSetup: s.canUpdateSetup,
    inlinePartnerOptions: s.inlinePartnerOptions,
    busyMeterId: s.busyMeterId,
    onToggleSort: s.toggleSort,
    onInlinePartnerChange: s.handleInlinePartnerChange,
    onDuplicateMeter: s.handleDuplicateMeter,
    onOpenLifecycle: s.handleOpenLifecycle,
  };

  return (
    <div className="hub-meters-setup">
      {s.error && (
        <div role="alert">
          <StatusMsg msg={{ type: 'error', text: s.error }} />
        </div>
      )}
      {s.successMsg && (
        <div role="status">
          <StatusMsg msg={{ type: 'success', text: s.successMsg }} />
        </div>
      )}

      {/* Single unified directory card: sleek toolbar + meter list */}
      <section className="billing-dir-card">
        <HubMetersToolbar
          statusLens={s.statusLens}
          onStatusLensChange={(next) => {
            s.setStatusLens(next);
            s.setError('');
          }}
          groupBy={s.groupBy}
          onGroupByChange={(next) => {
            s.setGroupBy(next);
            s.setExpandedGroups({});
          }}
          selectedHubId={s.selectedHubId}
          onHubChange={s.setSelectedHubId}
          hubFilterOptions={s.hubFilterOptions}
          selectedPartnerId={s.selectedPartnerId}
          onPartnerChange={s.setSelectedPartnerId}
          partnerFilterOptions={s.partnerFilterOptions}
          loadingBoot={s.loadingBoot}
          search={s.search}
          onSearchChange={s.setSearch}
          canCreateSetup={s.canCreateSetup}
          hideDesktopHeaderActions={hideDesktopHeaderActions}
          isMobile={isMobile}
          onOpenBulkImport={() => s.setIsBulkOpen(true)}
          onOpenAddModal={s.openAddModal}
          scopeSummaryText={s.scopeSummaryText}
          hasActiveScopeFilters={s.hasActiveScopeFilters}
          onResetScopeFilters={s.handleResetScopeFilters}
          hasGroups={s.groupedMeters.length > 0}
          allGroupsExpanded={s.allGroupsExpanded}
          onToggleAllGroups={s.handleToggleAllGroups}
        />

        {s.loadingBoot || s.loadingMeters ? (
          <p className="billing-dir-empty">Loading meters...</p>
        ) : s.filteredMeters.length === 0 ? (
          <p className="billing-dir-empty">
            {s.hasActiveScopeFilters || s.search.trim()
              ? 'No meters match the current filters.'
              : s.statusLens === 'active'
                ? 'No active meters configured yet. Click Add Meter above.'
                : s.statusLens === 'spare'
                  ? 'No meters currently in the Spare Pool.'
                  : 'No retired/spoilt meters recorded.'}
          </p>
        ) : s.groupBy !== 'all' ? (
          <div className="billing-dir-accordion-list">
            {s.groupedMeters.map((group) => (
              <BillingAccordionCard
                key={group.key}
                badge={group.badge}
                title={group.name}
                rightText={`${group.meters.length} meter${group.meters.length === 1 ? '' : 's'}`}
                meta={<span>{group.metaText}</span>}
                isOpen={Boolean(s.expandedGroups[group.key])}
                onToggle={() => s.toggleGroupExpand(group.key)}
              >
                <HubMetersList
                  rows={group.meters}
                  showHub={s.groupBy === 'by_partner' && s.statusLens !== 'spare'}
                  {...sharedListProps}
                />
              </BillingAccordionCard>
            ))}
          </div>
        ) : (
          <HubMetersList rows={s.filteredMeters} showHub={s.isAllHubsView} {...sharedListProps} />
        )}
      </section>

      <AddMeterModal
        isOpen={s.isAddModalOpen}
        onClose={() => s.setIsAddModalOpen(false)}
        meterForm={s.meterForm}
        setMeterForm={s.setMeterForm}
        placementOptions={s.placementOptions}
        partnerOptions={s.partnerOptions}
        meters={s.meters}
        modalError={s.modalError}
        saving={s.saving}
        onSubmit={s.handleAddMeter}
      />

      {/* Bulk Paste / CSV Import Modal (By Hub, By Partner across Hubs, or Multi-Hub Sheet) */}
      <HubMeterBulkImportModal
        isOpen={s.isBulkOpen}
        onClose={() => s.setIsBulkOpen(false)}
        hub={s.selectedHub}
        hubs={s.hubs}
        existingMeters={s.meters}
        allKnownSerials={s.allKnownSerials}
        partners={s.partners}
        userId={user?.id || null}
        onImported={(inserted) => {
          s.loadMeters();
          s.flashSuccess(`Imported ${inserted.length} meter${inserted.length === 1 ? '' : 's'}.`);
        }}
      />

      {/* Guided Meter Lifecycle & History Modal */}
      <HubMeterLifecycleModal
        mode={s.lifecycleModal.mode}
        meter={s.lifecycleModal.meter}
        hubs={s.hubs}
        partners={s.partners}
        meters={s.meters}
        userId={user?.id || null}
        readOnly={!s.canUpdateSetup}
        onClose={() => s.setLifecycleModal({ mode: null, meter: null })}
        onSuccess={s.handleLifecycleSuccess}
        onDuplicate={s.canCreateSetup ? s.handleDuplicateMeter : null}
      />
    </div>
  );
};

export default HubMetersSetup;
