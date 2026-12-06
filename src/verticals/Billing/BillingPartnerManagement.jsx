import React, { useState, useEffect, useMemo, useCallback } from 'react';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import BillingAccessDenied from './BillingAccessDenied';
import {
  billingPartnerService,
  PARTNER_TYPES,
  suggestPartnerCode,
  suggestWhatsappTag,
} from '../../services/billing/billingPartnerService';
import './BillingPartnerManagement.css';

// Hoisted static filter options to avoid re-allocation on every render
const PARTNER_FILTER_PILLS = [
  { value: 'all', label: 'All' },
  { value: 'client', label: 'Clients' },
  { value: 'vendor', label: 'Vendors' },
  { value: 'both', label: 'Both' },
];

/**
 * BillingPartnerManagement
 *
 * Configuration management page for Billing Partners / Accounts
 * (`billing_tentative_partners`), supporting Client, Vendor, and Both
 * relationship types with safe archive/restore (never hard-delete).
 */
const BillingPartnerManagement = ({ user, permissions, setActiveVertical }) => {
  const canManage = Boolean(permissions?.canAccessConfig || user?.roleId === 'master_admin');

  const [partners, setPartners] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [updatingId, setUpdatingId] = useState(null);
  const [error, setError] = useState('');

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
    if (canManage) {
      loadPartners();
    }
  }, [canManage, loadPartners]);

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
    } catch (err) {
      setError(err.message || 'Failed to add partner');
    } finally {
      setSaving(false);
    }
  };

  const handleChangeType = async (partner, nextType) => {
    if (partner.partner_type === nextType || updatingId === partner.id) return;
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

  if (!canManage) {
    return (
      <BillingAccessDenied message="Only Billing Administrators or Master Admins can manage Partners." />
    );
  }

  return (
    <div className="billing-partner-mgmt">
      <MasterPageHeader
        title="Partner & Account Directory"
        description="Manage invoiced clients, vendors, and dual-relationship partners for Billing & Meter Readings"
        rightActions={
          <button
            type="button"
            className="halo-button"
            onClick={() => setActiveVertical('configuration')}
          >
            ← Back to Configuration
          </button>
        }
      />

      {error && (
        <div className="billing-partner-alert" role="alert">
          {error}
        </div>
      )}

      <form className="billing-partner-form" onSubmit={handleAddPartner}>
        <div className="billing-partner-form-grid">
          <label className="billing-partner-field">
            <span>Partner Name *</span>
            <input
              type="text"
              value={partnerName}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder="e.g. BluSmart Mobility"
              required
            />
          </label>

          <label className="billing-partner-field">
            <span>Relationship Type *</span>
            <select
              className="master-dropdown"
              value={partnerType}
              onChange={(e) => setPartnerType(e.target.value)}
              aria-label="Relationship Type"
            >
              {PARTNER_TYPES.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="billing-partner-field">
            <span>Short Code *</span>
            <input
              type="text"
              value={partnerCode}
              onChange={(e) => {
                setCodeTouched(true);
                setPartnerCode(e.target.value.toUpperCase());
              }}
              placeholder="e.g. BLUSMART"
              required
            />
          </label>

          <label className="billing-partner-field">
            <span>WhatsApp Search Tag *</span>
            <input
              type="text"
              value={whatsappTag}
              onChange={(e) => {
                setTagTouched(true);
                setWhatsappTag(e.target.value);
              }}
              placeholder="e.g. #BluSmart"
              required
            />
          </label>
        </div>

        <div className="billing-partner-form-actions">
          <button type="submit" className="halo-button" disabled={saving}>
            {saving ? 'Adding...' : '+ Add Partner'}
          </button>
        </div>
      </form>

      <section className="billing-partner-list-card">
        <div className="billing-partner-toolbar">
          <div className="billing-partner-filter-pills" role="group" aria-label="Filter by relationship type">
            {PARTNER_FILTER_PILLS.map((pill) => (
              <button
                key={pill.value}
                type="button"
                className={`billing-partner-pill ${typeFilter === pill.value ? 'active' : ''}`}
                onClick={() => setTypeFilter(pill.value)}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <div className="billing-partner-search-row">
            <input
              type="search"
              className="billing-partner-search"
              placeholder="Search partner, code, or #tag..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <label className="billing-partner-checkbox">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
              />
              <span>Show Archived</span>
            </label>
          </div>
        </div>

        {loading ? (
          <p className="billing-partner-empty">Loading partners...</p>
        ) : filteredPartners.length === 0 ? (
          <p className="billing-partner-empty">
            No partners match the current filter. Add your first partner above.
          </p>
        ) : (
          <div className="billing-partner-table-wrap">
            <table className="billing-partner-table">
              <thead>
                <tr>
                  <th>Partner Name</th>
                  <th>Relationship</th>
                  <th>Code</th>
                  <th>WhatsApp Tag</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredPartners.map((partner) => (
                  <tr key={partner.id} className={!partner.is_active ? 'is-archived' : ''}>
                    <td className="billing-partner-name">{partner.partner_name}</td>
                    <td>
                      <select
                        className="master-dropdown billing-partner-inline-select"
                        aria-label={`Relationship type for ${partner.partner_name}`}
                        value={partner.partner_type || 'client'}
                        disabled={updatingId === partner.id}
                        onChange={(e) => handleChangeType(partner, e.target.value)}
                      >
                        {PARTNER_TYPES.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <code>{partner.partner_code}</code>
                    </td>
                    <td>
                      <span className="billing-partner-tag">{partner.whatsapp_tag}</span>
                    </td>
                    <td>
                      <span className={`billing-partner-badge ${partner.is_active ? 'active' : 'archived'}`}>
                        {partner.is_active ? 'Active' : 'Archived'}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="billing-partner-action-btn"
                        disabled={updatingId === partner.id}
                        onClick={() => handleToggleActive(partner)}
                        title={partner.is_active ? 'Archive partner' : 'Restore partner'}
                      >
                        {partner.is_active ? 'Archive' : 'Restore'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default BillingPartnerManagement;
