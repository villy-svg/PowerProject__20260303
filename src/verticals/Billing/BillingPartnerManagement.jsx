import React, { useState, useEffect, useMemo, useCallback, useImperativeHandle } from 'react';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import BaseDropdown from '../../components/ui/BaseDropdown';
import StatusMsg from '../../components/ui/StatusMsg';
import { IconSearch, IconX } from '../../components/ui/Icons';
import { BoardViewToggle, BoardFilterPill } from '../../components/ui/board-menu';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import BillingAccessDenied from './BillingAccessDenied';
import {
  billingPartnerService,
  PARTNER_TYPES,
  suggestPartnerCode,
  suggestWhatsappTag,
} from '../../services/billing/billingPartnerService';
import '../../styles/ManagementForms.css';
import '../../components/ui/SearchBar.css';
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

/**
 * BillingPartnerManagement
 *
 * Accounts / Partners Directory (`billing_tentative_partners`), supporting
 * Client, Vendor, and Both relationship types with safe archive/restore.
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
}) => {
  const { isMobile } = useLayoutShell();
  const canManage = Boolean(
    permissions?.canAccessConfig ||
    permissions?.canDeleteMeterReadings ||
    permissions?.canDeleteMeterSetup ||
    user?.roleId === 'master_admin'
  );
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
  const [mobileAddOpen, setMobileAddOpen] = useState(false);
  const [expandedPartnerId, setExpandedPartnerId] = useState(null);

  useImperativeHandle(
    actionsRef,
    () => ({
      toggleAddForm: () => setMobileAddOpen((prev) => !prev),
    }),
    []
  );

  // Quick-add form state
  const [partnerName, setPartnerName] = useState('');
  const [partnerCode, setPartnerCode] = useState('');
  const [whatsappTag, setWhatsappTag] = useState('');
  const [partnerType, setPartnerType] = useState('client');
  const [codeTouched, setCodeTouched] = useState(false);
  const [tagTouched, setTagTouched] = useState(false);

  // Filters
  const [typeFilter, setTypeFilter] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);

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
    setError('');
    setSaving(true);
    try {
      const created = await billingPartnerService.createPartner({
        partner_name: partnerName,
        partner_code: partnerCode,
        whatsapp_tag: whatsappTag,
        partner_type: partnerType,
        created_by: user?.id || null,
      });
      setPartners((prev) => [created, ...prev]);
      setPartnerName('');
      setPartnerCode('');
      setWhatsappTag('');
      setPartnerType('client');
      setCodeTouched(false);
      setTagTouched(false);
      if (isMobile) setMobileAddOpen(false);
    } catch (err) {
      setError(err.message || 'Failed to add partner');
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
          description="Manage invoiced clients, vendors, and dual-relationship partners for Billing & Meter Readings"
          hideSearchBar={true}
          canAdd={canManage}
          onAddClick={() => setMobileAddOpen((prev) => !prev)}
          addLabel="Add Partner"
          setActiveVertical={setActiveVertical}
          onShowBottomNav={onShowBottomNav}
          rightActions={
            <button
              type="button"
              className="halo-button master-action-btn"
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

      {canManage && (!isMobile || mobileAddOpen) && (
        <form className="billing-dir-card billing-dir-quick-form" onSubmit={handleAddPartner}>
        <div className="billing-partner-form-grid">
          <div className="form-group">
            <label htmlFor="billing-partner-name">Partner Name *</label>
            <div className="form-input-container">
              <input
                id="billing-partner-name"
                type="text"
                value={partnerName}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="e.g. BluSmart Mobility"
                required
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="billing-partner-type">Relationship Type *</label>
            <div className="form-input-container">
              <BaseDropdown
                id="billing-partner-type"
                value={partnerType}
                onChange={(val) => val && setPartnerType(val)}
                options={PARTNER_TYPES}
                mode="single"
                searchable={false}
                showCheckbox={true}
                displayMode="compact"
                sheetTitle="Relationship Type"
                placeholder="Select relationship..."
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="billing-partner-code">Short Code *</label>
            <div className="form-input-container">
              <input
                id="billing-partner-code"
                type="text"
                value={partnerCode}
                onChange={(e) => {
                  setCodeTouched(true);
                  setPartnerCode(e.target.value.toUpperCase());
                }}
                placeholder="e.g. BLUSMART"
                required
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="billing-partner-tag">WhatsApp Tag *</label>
            <div className="form-input-container">
              <input
                id="billing-partner-tag"
                type="text"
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

          <button type="submit" className="halo-button billing-dir-toolbar-btn billing-partner-submit-btn" disabled={saving}>
            {saving ? 'Adding...' : '+ Add Partner'}
          </button>
        </div>
      </form>
      )}

      <section className="billing-dir-card">
        <div className="billing-dir-toolbar u-mb-12">
          <BoardViewToggle
            options={PARTNER_FILTER_PILLS}
            value={typeFilter}
            onChange={setTypeFilter}
            ariaLabel="Filter by relationship type"
          />

          <div className="billing-partner-search-row">
            <div className={`search-input-pill billing-partner-search-pill ${searchFocused ? 'pill-focused' : ''}`}>
              <IconSearch size={14} className="pill-icon" />
              <input
                type="text"
                className="search-input"
                placeholder="Search name, code, #tag..."
                aria-label="Search partners"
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

            <BoardFilterPill
              active={showArchived}
              onClick={() => setShowArchived((prev) => !prev)}
              title={showArchived ? 'Hide archived partners' : 'Include archived partners'}
            >
              {isMobile ? 'Archived' : 'Show Archived'}
            </BoardFilterPill>
          </div>
        </div>

        {loading ? (
          <p className="billing-dir-empty">Loading partners...</p>
        ) : filteredPartners.length === 0 ? (
          <p className="billing-dir-empty">
            No partners match the current filter. Add your first partner above.
          </p>
        ) : isMobile ? (
          <div className="billing-partner-mobile-list">
            {filteredPartners.map((partner) => {
              const isExpanded = canManage && expandedPartnerId === partner.id;
              return (
                <div
                  key={partner.id}
                  className={`billing-partner-mobile-card ${!partner.is_active ? 'is-muted' : ''}`}
                >
                  <button
                    type="button"
                    className="billing-partner-mobile-card__head"
                    aria-expanded={canManage ? isExpanded : undefined}
                    onClick={() =>
                      canManage &&
                      setExpandedPartnerId((prev) => (prev === partner.id ? null : partner.id))
                    }
                  >
                    <div className="billing-partner-mobile-card__top">
                      <strong className="billing-partner-name">{partner.partner_name}</strong>
                      <span className="badge-base">
                        {PARTNER_TYPE_LABELS[partner.partner_type] || 'Client'}
                      </span>
                    </div>

                    <div className="billing-partner-mobile-card__meta">
                      <span className="billing-dir-mono">{partner.partner_code}</span>
                      <span>·</span>
                      <span className="billing-partner-tag">{partner.whatsapp_tag}</span>
                      {!partner.is_active && <span className="badge-base">Archived</span>}
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="billing-partner-mobile-card__actions">
                      <div className="form-input-container billing-dir-inline-select billing-partner-mobile-type">
                        <BaseDropdown
                          id={`partner-type-mobile-${partner.id}`}
                          value={partner.partner_type || 'client'}
                          onChange={(val) => handleChangeType(partner, val)}
                          options={PARTNER_TYPES}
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
                        className="halo-button billing-dir-row-btn billing-partner-mobile-archive-btn"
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
            <table className="billing-dir-table">
              <thead>
                <tr>
                  <th>Partner Name</th>
                  <th>Relationship</th>
                  <th>Code</th>
                  <th>WhatsApp Tag</th>
                  <th>Status</th>
                  {canManage && <th>Action</th>}
                </tr>
              </thead>
              <tbody>
                {filteredPartners.map((partner, idx) => {
                  const openUpward = filteredPartners.length > 2 && idx >= filteredPartners.length - 2;
                  return (
                    <tr key={partner.id} className={!partner.is_active ? 'is-muted' : ''}>
                      <td className="billing-partner-name">{partner.partner_name}</td>
                      <td className="billing-partner-type-cell">
                        {canManage ? (
                          <div className="form-input-container billing-dir-inline-select">
                            <BaseDropdown
                              id={`partner-type-${partner.id}`}
                              value={partner.partner_type || 'client'}
                              onChange={(val) => handleChangeType(partner, val)}
                              options={PARTNER_TYPES}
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
                          <span className="badge-base">
                            {PARTNER_TYPE_LABELS[partner.partner_type] || 'Client'}
                          </span>
                        )}
                      </td>
                      <td>
                        <span className="badge-base">{partner.partner_code}</span>
                      </td>
                      <td>
                        <span className="billing-partner-tag">{partner.whatsapp_tag}</span>
                      </td>
                      <td>
                        <span className={`badge-base ${partner.is_active ? 'badge-success' : ''}`}>
                          {partner.is_active ? 'Active' : 'Archived'}
                        </span>
                      </td>
                      {canManage && (
                        <td>
                          <button
                            type="button"
                            className="halo-button billing-dir-row-btn"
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
    </div>
  );
};

export default BillingPartnerManagement;
