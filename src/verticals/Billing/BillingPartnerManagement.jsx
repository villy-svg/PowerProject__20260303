// @prod-critical
import React, { useState, useEffect, useMemo, useCallback, useImperativeHandle } from 'react';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import FormModalShell from '../../components/ui/FormModalShell';
import BaseDropdown from '../../components/ui/BaseDropdown';
import InlineNavTray from '../../components/ui/InlineNavTray';
import StatusMsg from '../../components/ui/StatusMsg';
import { IconX } from '../../components/ui/Icons';
import { BoardViewToggle, BoardFilterPill } from '../../components/ui/board-menu';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import BillingAccessDenied from './BillingAccessDenied';
import BillingSearchInput from './components/BillingSearchInput';
import { canManageBillingPartners } from './utils/billingFormatters';
import {
  billingPartnerService,
  PARTNER_TYPES,
  isPartnerExcludedFromUnitTotals,
  suggestPartnerCode,
  suggestWhatsappTag,
} from '../../services/billing/billingPartnerService';
import '../../styles/ManagementForms.css';
import './BillingDirectory.css';
import './BillingPartnerManagement.css';

// Hoisted static filter options to avoid re-allocation on every render
const PARTNER_FILTER_PILLS = [
  { value: 'all', label: 'All' },
  { value: 'client', label: 'Clients' },
  { value: 'vendor', label: 'Vendors' },
  { value: 'both', label: 'Both' },
];

const PARTNER_TYPE_LABELS = {
  client: 'Client',
  vendor: 'Vendor',
  both: 'Client & Vendor',
};

const COMPACT_PARTNER_TYPES = [
  { value: 'client', label: 'Client' },
  { value: 'vendor', label: 'Vendor' },
  { value: 'both', label: 'Client & Vendor' },
];

/**
 * BillingPartnerManagement
 *
 * Accounts / Partners Directory (`billing_tentative_partners`), supporting
 * Client, Vendor, and Both relationship types, per-partner unit-totals toggle,
 * and safe archive/restore.
 * - `embedded={true}`: rendered as the Billing -> Accounts root directory
 *   (read-only for Viewer/Contributor/Editor; full CRUD for Billing/Master Admins).
 * - `embedded={false}`: standalone Configuration management page (Admin only).
 */
const BillingPartnerManagement = ({
  user,
  permissions,
  setActiveVertical,
  onShowBottomNav,
  embedded = false,
  actionsRef = null,
  search: controlledSearch,
  onSearchChange,
  hideInlineSearch = false,
}) => {
  const { isMobile } = useLayoutShell();
  const canManage = canManageBillingPartners(permissions, user);
  const canView = embedded
    ? Boolean(
        canManage ||
        ((permissions?.canAccessMeterReadings !== false || permissions?.canAccessMeterSetup !== false) &&
          permissions?.canRead !== false)
      )
    : canManage;

  const [partners, setPartners] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [updatingId, setUpdatingId] = useState(null);
  const [error, setError] = useState('');
  const [modalError, setModalError] = useState('');
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [expandedPartnerId, setExpandedPartnerId] = useState(null);

  // Add-partner modal form state
  const [partnerName, setPartnerName] = useState('');
  const [partnerCode, setPartnerCode] = useState('');
  const [whatsappTag, setWhatsappTag] = useState('');
  const [partnerType, setPartnerType] = useState('client');
  const [countInTotals, setCountInTotals] = useState(true);
  const [codeTouched, setCodeTouched] = useState(false);
  const [tagTouched, setTagTouched] = useState(false);

  // Filters
  const [typeFilter, setTypeFilter] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
  const [internalSearch, setInternalSearch] = useState('');

  const search = controlledSearch !== undefined ? controlledSearch : internalSearch;
  const setSearch = onSearchChange || setInternalSearch;

  const resetAddForm = useCallback(() => {
    setPartnerName('');
    setPartnerCode('');
    setWhatsappTag('');
    setPartnerType('client');
    setCountInTotals(true);
    setCodeTouched(false);
    setTagTouched(false);
    setModalError('');
  }, []);

  const openAddModal = useCallback(() => {
    resetAddForm();
    setAddModalOpen(true);
  }, [resetAddForm]);

  const closeAddModal = useCallback(() => {
    if (saving) return;
    setAddModalOpen(false);
    setModalError('');
  }, [saving]);

  useImperativeHandle(
    actionsRef,
    () => ({
      openAddModal,
      toggleAddForm: openAddModal,
    }),
    [openAddModal]
  );

  const loadPartners = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const rows = await billingPartnerService.listPartners({ includeInactive: true });
      setPartners(rows);
    } catch (err) {
      setError(err.message || 'Unable to load partners');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (canView) {
      loadPartners();
    }
  }, [canView, loadPartners]);

  const handleNameChange = (value) => {
    setPartnerName(value);
    if (!codeTouched) setPartnerCode(suggestPartnerCode(value));
    if (!tagTouched) setWhatsappTag(suggestWhatsappTag(value));
  };

  const handleAddPartner = async (e) => {
    e.preventDefault();
    if (saving) return;
    setModalError('');
    setSaving(true);
    try {
      const created = await billingPartnerService.createPartner({
        partner_name: partnerName,
        partner_code: partnerCode,
        whatsapp_tag: whatsappTag,
        partner_type: partnerType,
        exclude_from_unit_totals: !countInTotals,
        created_by: user?.id || null,
      });
      setPartners((prev) => [created, ...prev]);
      resetAddForm();
      setAddModalOpen(false);
    } catch (err) {
      setModalError(err.message || 'Failed to add partner');
    } finally {
      setSaving(false);
    }
  };

  const handleChangeType = async (partner, nextType) => {
    if (!nextType || partner.partner_type === nextType || updatingId === partner.id) return;
    setError('');
    setUpdatingId(partner.id);
    try {
      const updated = await billingPartnerService.updatePartner(partner.id, { partner_type: nextType });
      setPartners((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } catch (err) {
      setError(err.message || 'Failed to update partner type');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleToggleCountInTotals = async (partner) => {
    if (updatingId === partner.id) return;
    setError('');
    setUpdatingId(partner.id);
    const nextExcluded = !isPartnerExcludedFromUnitTotals(partner);
    try {
      const updated = await billingPartnerService.updatePartner(partner.id, {
        extra_data: {
          ...(partner.extra_data || {}),
          exclude_from_unit_totals: nextExcluded,
        },
      });
      setPartners((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } catch (err) {
      setError(err.message || 'Failed to update unit totals setting');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleToggleActive = async (partner) => {
    if (updatingId === partner.id) return;
    setError('');
    setUpdatingId(partner.id);
    try {
      const updated = await billingPartnerService.updatePartner(partner.id, { is_active: !partner.is_active });
      setPartners((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } catch (err) {
      setError(err.message || 'Failed to update partner status');
    } finally {
      setUpdatingId(null);
    }
  };

  const filteredPartners = useMemo(() => {
    const q = search.trim().toLowerCase();
    return partners.filter((p) => {
      if (!showArchived && !p.is_active) return false;
      if (typeFilter !== 'all' && p.partner_type !== typeFilter) return false;
      if (!q) return true;
      return (
        (p.partner_name || '').toLowerCase().includes(q) ||
        (p.partner_code || '').toLowerCase().includes(q) ||
        (p.whatsapp_tag || '').toLowerCase().includes(q)
      );
    });
  }, [partners, showArchived, typeFilter, search]);

  const standaloneMobileSearch = useMemo(
    () => ({
      value: search,
      onChange: setSearch,
      placeholder: 'Search name, code, #tag…',
      ariaLabel: 'Search partners',
    }),
    [search, setSearch]
  );

  if (!canView) {
    return (
      <BillingAccessDenied
        message={
          embedded
            ? 'You do not have permission to view Billing Accounts. Contact your Master Admin to request Billing access.'
            : 'Only Billing Administrators or Master Admins can manage Partners.'
        }
      />
    );
  }

  return (
    <div className={embedded ? 'billing-partner-mgmt billing-partner-mgmt--embedded' : 'billing-partner-mgmt'}>
      {!embedded && (
        <MasterPageHeader
          title="Partner & Account Directory"
          description="Manage invoiced clients, vendors, and dual-relationship partners"
          hideSearchBar={true}
          canAdd={canManage}
          onAddClick={openAddModal}
          addLabel="Add Partner"
          mobileSearch={standaloneMobileSearch}
          setActiveVertical={setActiveVertical}
          onShowBottomNav={onShowBottomNav}
          rightActions={
            <button
              type="button"
              className="sys-btn-ghost master-action-btn"
              onClick={() => setActiveVertical('configuration')}
            >
              ← Back to Configuration
            </button>
          }
        />
      )}

      {error && (
        <div role="alert">
          <StatusMsg msg={{ type: 'error', text: error }} />
        </div>
      )}

      <section className="billing-dir-card">
        {isMobile ? (
          <div className="billing-partner-mobile-controls">
            <InlineNavTray
              items={PARTNER_FILTER_PILLS}
              value={typeFilter}
              onChange={setTypeFilter}
              ariaLabel="Filter by relationship type"
              compact={true}
            />
            {!hideInlineSearch && embedded && (
              <BillingSearchInput
                value={search}
                onChange={setSearch}
                placeholder="Search name, code, #tag..."
                ariaLabel="Search partners"
                className="billing-partner-search-pill"
              />
            )}
            {search.trim() !== '' && (
              <div className="sys-active-search-bar" role="status">
                <span className="sys-active-search-bar__text">Search: “{search.trim()}”</span>
                <button
                  type="button"
                  className="sys-active-search-bar__clear"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                >
                  <IconX size={15} />
                </button>
              </div>
            )}
            <div className="billing-partner-mobile-meta-bar">
              <button
                type="button"
                className={`sys-inline-action${showArchived ? ' billing-partner-archived-active' : ''}`}
                aria-pressed={showArchived}
                onClick={() => setShowArchived((prev) => !prev)}
              >
                {showArchived ? 'Hide archived' : 'Show archived'}
              </button>
              <span className="billing-dir-muted">Count in totals</span>
            </div>
          </div>
        ) : (
          <div className="billing-dir-toolbar u-mb-12">
            <BoardViewToggle
              options={PARTNER_FILTER_PILLS}
              value={typeFilter}
              onChange={setTypeFilter}
              ariaLabel="Filter by relationship type"
            />

            <div className="billing-partner-search-row">
              <BillingSearchInput
                value={search}
                onChange={setSearch}
                placeholder="Search name, code, #tag..."
                ariaLabel="Search partners"
                className="billing-partner-search-pill"
              />

              <BoardFilterPill
                active={showArchived}
                onClick={() => setShowArchived((prev) => !prev)}
                title={showArchived ? 'Hide archived partners' : 'Include archived partners'}
              >
                Show archived
              </BoardFilterPill>
            </div>
          </div>
        )}

        {loading ? (
          <p className="billing-dir-empty">Loading partners...</p>
        ) : filteredPartners.length === 0 ? (
          <p className="billing-dir-empty">
            No partners match the current filter.
          </p>
        ) : isMobile ? (
          <div className="billing-partner-mobile-list">
            {filteredPartners.map((partner) => {
              const isExpanded = canManage && expandedPartnerId === partner.id;
              const isExcluded = isPartnerExcludedFromUnitTotals(partner);
              const relLabel = PARTNER_TYPE_LABELS[partner.partner_type] || 'Client';
              return (
                <div
                  key={partner.id}
                  className={`billing-partner-mobile-item${!partner.is_active ? ' is-muted' : ''}`}
                >
                  <div className="billing-partner-mobile-row">
                    <button
                      type="button"
                      className="billing-partner-mobile-info"
                      aria-expanded={canManage ? isExpanded : undefined}
                      onClick={() =>
                        canManage &&
                        setExpandedPartnerId((prev) => (prev === partner.id ? null : partner.id))
                      }
                    >
                      <span className="billing-partner-mobile-title">
                        <span className="billing-partner-name">{partner.partner_name}</span>
                        {!partner.is_active && <span className="badge-base">Archived</span>}
                      </span>
                      <span className="billing-partner-mobile-sub">
                        {relLabel} · {partner.partner_code} · {partner.whatsapp_tag}
                      </span>
                    </button>

                    {canManage ? (
                      <input
                        type="checkbox"
                        role="switch"
                        className="sys-switch"
                        checked={!isExcluded}
                        disabled={updatingId === partner.id}
                        aria-label={`Count ${partner.partner_name} in total units`}
                        onChange={() => handleToggleCountInTotals(partner)}
                      />
                    ) : (
                      <span className="billing-dir-muted">
                        {isExcluded ? 'Excluded' : 'Included'}
                      </span>
                    )}
                  </div>

                  {isExpanded && (
                    <div className="billing-partner-mobile-expand">
                      <div className="billing-partner-inline-rel">
                        <BaseDropdown
                          id={`partner-type-mobile-${partner.id}`}
                          value={partner.partner_type || 'client'}
                          onChange={(val) => handleChangeType(partner, val)}
                          options={COMPACT_PARTNER_TYPES}
                          mode="single"
                          searchable={false}
                          showCheckbox={true}
                          displayMode="compact"
                          disabled={updatingId === partner.id}
                          sheetTitle={`Relationship — ${partner.partner_name}`}
                          placeholder="Select..."
                        />
                      </div>
                      <button
                        type="button"
                        className={`sys-inline-action${partner.is_active ? ' sys-inline-action--danger' : ''}`}
                        disabled={updatingId === partner.id}
                        onClick={() => handleToggleActive(partner)}
                      >
                        {partner.is_active ? 'Archive' : 'Restore'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="billing-dir-table-wrap">
            <table className="billing-dir-table billing-partner-table">
              <thead>
                <tr>
                  <th>Partner</th>
                  <th className="billing-partner-col-rel">Relationship</th>
                  <th className="billing-partner-col-toggle">Count in totals</th>
                  {canManage && <th className="billing-partner-col-action">Action</th>}
                </tr>
              </thead>
              <tbody>
                {filteredPartners.map((partner, idx) => {
                  const openUpward = filteredPartners.length > 2 && idx >= filteredPartners.length - 2;
                  const isExcluded = isPartnerExcludedFromUnitTotals(partner);
                  return (
                    <tr key={partner.id} className={!partner.is_active ? 'is-muted' : ''}>
                      <td>
                        <div className="billing-partner-identity">
                          <div className="billing-partner-identity__top">
                            <span className="billing-partner-name">{partner.partner_name}</span>
                            {!partner.is_active && <span className="badge-base">Archived</span>}
                          </div>
                          <div className="billing-partner-identity__sub">
                            <span>{partner.partner_code}</span>
                            <span aria-hidden="true">·</span>
                            <span className="billing-partner-tag">{partner.whatsapp_tag}</span>
                          </div>
                        </div>
                      </td>
                      <td>
                        {canManage ? (
                          <div className="billing-partner-inline-rel">
                            <BaseDropdown
                              id={`partner-type-${partner.id}`}
                              value={partner.partner_type || 'client'}
                              onChange={(val) => handleChangeType(partner, val)}
                              options={COMPACT_PARTNER_TYPES}
                              mode="single"
                              searchable={false}
                              showCheckbox={true}
                              displayMode="compact"
                              disabled={updatingId === partner.id}
                              dropdownDirection={openUpward ? 'up' : 'down'}
                              sheetTitle={`Relationship — ${partner.partner_name}`}
                              placeholder="Select..."
                            />
                          </div>
                        ) : (
                          <span>{PARTNER_TYPE_LABELS[partner.partner_type] || 'Client'}</span>
                        )}
                      </td>
                      <td>
                        {canManage ? (
                          <input
                            type="checkbox"
                            role="switch"
                            className="sys-switch"
                            checked={!isExcluded}
                            disabled={updatingId === partner.id}
                            aria-label={`Count ${partner.partner_name} in total units`}
                            onChange={() => handleToggleCountInTotals(partner)}
                          />
                        ) : (
                          <span className="billing-dir-muted">
                            {isExcluded ? 'Excluded' : 'Included'}
                          </span>
                        )}
                      </td>
                      {canManage && (
                        <td className="billing-partner-col-action">
                          <button
                            type="button"
                            className="sys-inline-action billing-partner-archive-link"
                            disabled={updatingId === partner.id}
                            onClick={() => handleToggleActive(partner)}
                            title={partner.is_active ? 'Archive partner' : 'Restore partner'}
                          >
                            {partner.is_active ? 'Archive' : 'Restore'}
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {canManage && (
        <FormModalShell
          isOpen={addModalOpen}
          onClose={closeAddModal}
          title="Add partner"
          onSubmit={handleAddPartner}
          saving={saving}
          submitLabel="Add partner"
          savingLabel="Adding..."
          status={modalError ? { type: 'error', text: modalError } : undefined}
          modalClassName="billing-form-reset"
        >
          <div className="sys-chip-grid">
            <div className="sys-chip sys-chip--editable sys-chip--full">
              <label htmlFor="billing-partner-name" className="sys-field-label">
                Partner name *
              </label>
              <input
                id="billing-partner-name"
                type="text"
                enterKeyHint="next"
                className="sys-chip-input"
                value={partnerName}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="e.g. BluSmart Mobility"
                required
              />
            </div>

            <div className="sys-chip sys-chip--editable">
              <label htmlFor="billing-partner-code" className="sys-field-label">
                Short code *
              </label>
              <input
                id="billing-partner-code"
                type="text"
                enterKeyHint="next"
                className="sys-chip-input"
                value={partnerCode}
                onChange={(e) => {
                  setCodeTouched(true);
                  setPartnerCode(e.target.value.toUpperCase());
                }}
                placeholder="e.g. BLUSMART"
                required
              />
            </div>

            <div className="sys-chip sys-chip--editable">
              <label htmlFor="billing-partner-tag" className="sys-field-label">
                WhatsApp tag *
              </label>
              <input
                id="billing-partner-tag"
                type="text"
                enterKeyHint="done"
                className="sys-chip-input"
                value={whatsappTag}
                onChange={(e) => {
                  setTagTouched(true);
                  setWhatsappTag(e.target.value);
                }}
                placeholder="e.g. #BluSmart"
                required
              />
            </div>
          </div>

          <div className="sys-flat-list">
            <div className="sys-flat-row sys-flat-row--first">
              <label htmlFor="billing-partner-type" className="sys-field-label">
                Relationship type
              </label>
              <div className="sys-flat-row__control">
                <BaseDropdown
                  id="billing-partner-type"
                  value={partnerType}
                  onChange={(val) => val && setPartnerType(val)}
                  options={PARTNER_TYPES}
                  mode="single"
                  searchable={false}
                  showCheckbox={true}
                  displayMode="compact"
                  sheetTitle="Relationship type"
                  placeholder="Select relationship"
                />
              </div>
            </div>

            <label className="sys-flat-row sys-flat-row--clickable">
              <span className="sys-flat-row__text">
                <span className="sys-field-value">Count in total units</span>
                <span className="sys-field-sub">Turn off for internal or pass-through meters</span>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="sys-switch"
                checked={countInTotals}
                onChange={(e) => setCountInTotals(e.target.checked)}
                disabled={saving}
              />
            </label>
          </div>
        </FormModalShell>
      )}
    </div>
  );
};

export default BillingPartnerManagement;
