import React, { useState, useMemo } from 'react';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useZohoInvoicing } from './hooks/useZohoInvoicing';
import DraftInvoiceModal from './DraftInvoiceModal';
import BillingAccessDenied from './BillingAccessDenied';
import './ZohoInvoicingBoard.css';

const formatCurrency = (amount, currencyCode = 'INR') => {
  const num = Number(amount) || 0;
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: currencyCode || 'INR',
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `${currencyCode || 'INR'} ${num.toFixed(2)}`;
  }
};

const formatSyncTime = (iso) => {
  if (!iso) return 'Not synced yet';
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
};

const ZohoInvoicingBoard = ({
  user,
  permissions,
  verticals,
  activeVertical,
  setActiveVertical,
  onShowBottomNav,
  isSubSidebarOpen,
  setIsSubSidebarOpen,
  isMainSidebarOpen,
  onTrayVisibilityChange,
}) => {
  const { isMobile } = useIsMobile();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const canAccess = permissions?.canAccessZohoInvoicing !== false && permissions?.canRead !== false;
  const canCreate = Boolean(permissions?.canCreateZohoInvoicing ?? permissions?.canCreate);
  const canDelete = Boolean(permissions?.canDeleteZohoInvoicing ?? permissions?.canDelete);

  const {
    customers,
    items,
    taxes,
    syncedAt,
    drafts,
    loading,
    syncing,
    submitting,
    error,
    statusMessage,
    syncCatalog,
    createDraft,
    deleteDraftRecord,
    clearFeedback,
  } = useZohoInvoicing(canAccess);

  const latestSyncTime = syncedAt.customers || syncedAt.items || syncedAt.taxes;
  const isCatalogEmpty = customers.length === 0 && items.length === 0 && taxes.length === 0;

  const filteredDrafts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return drafts;
    return drafts.filter((d) => {
      return (
        (d.zoho_invoice_number || '').toLowerCase().includes(q) ||
        (d.customer_name || '').toLowerCase().includes(q) ||
        (d.reference_number || '').toLowerCase().includes(q) ||
        (d.created_by_name || '').toLowerCase().includes(q)
      );
    });
  }, [drafts, searchQuery]);

  if (!canAccess) {
    return (
      <BillingAccessDenied message="You do not have permission to view Zoho Draft Invoicing. Contact a Master Admin to enable Billing access." />
    );
  }

  const handleSyncCatalog = async () => {
    try {
      await syncCatalog(['customers', 'items', 'taxes']);
    } catch {
      // Error surfaced via hook state
    }
  };

  const handleDeleteLog = async (draft) => {
    if (!canDelete) return;
    const confirmed = window.confirm(
      `Remove "${draft.zoho_invoice_number}" from PowerProject history? (The draft itself remains untouched in Zoho Books.)`
    );
    if (!confirmed) return;
    try {
      await deleteDraftRecord(draft.id);
    } catch {
      // Error surfaced via hook state
    }
  };

  return (
    <div className="billing-board-container">
      <MasterPageHeader
        title="Zoho Draft Invoicing"
        description="Create draft invoices in Zoho Books India using cached catalog data (0 API calls to browse, 1 call per draft)."
        hideSearchBar={true}
        user={user}
        permissions={permissions}
        verticals={verticals}
        activeVertical={activeVertical}
        setActiveVertical={setActiveVertical}
        onShowBottomNav={onShowBottomNav}
        isSubSidebarOpen={isSubSidebarOpen}
        onSidebarToggle={setIsSubSidebarOpen}
        isSidebarOpen={isMainSidebarOpen}
        onTrayVisibilityChange={onTrayVisibilityChange}
        rightActions={
          <div className="billing-header-actions">
            {canCreate && (
              <button
                type="button"
                className="billing-secondary-btn"
                onClick={handleSyncCatalog}
                disabled={syncing}
                title="Refresh Zoho Books customers, items, and taxes into Supabase cache"
              >
                {syncing ? 'Syncing Zoho...' : 'Sync Zoho Catalog'}
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                className="halo-button"
                onClick={() => setShowCreateModal(true)}
                disabled={syncing}
              >
                + New Draft Invoice
              </button>
            )}
          </div>
        }
      />

      {/* Catalog Cache Status Strip */}
      <div className="billing-cache-strip">
        <span className="billing-meta-badge">Customers: {customers.length}</span>
        <span className="billing-meta-badge">Items: {items.length}</span>
        <span className="billing-meta-badge">Taxes: {taxes.length}</span>
        <span className="billing-meta-badge">Last Sync: {formatSyncTime(latestSyncTime)}</span>
      </div>

      {/* Feedback Alerts */}
      {error && (
        <div className="billing-alert billing-alert-error" role="alert">
          <span>{error}</span>
          <button type="button" className="billing-alert-dismiss" onClick={clearFeedback} aria-label="Dismiss error">
            ✕
          </button>
        </div>
      )}

      {statusMessage && (
        <div className="billing-alert billing-alert-success" role="status">
          <span>{statusMessage}</span>
          <button type="button" className="billing-alert-dismiss" onClick={clearFeedback} aria-label="Dismiss status">
            ✕
          </button>
        </div>
      )}

      {!loading && isCatalogEmpty && canCreate && (
        <div className="billing-onboarding-banner">
          <div>
            <strong>First-time setup:</strong> Click <strong>Sync Zoho Catalog</strong> once to cache your Zoho Books customers, items, and taxes in PowerProject. After syncing, browsing and searching uses <strong>0 Zoho API calls</strong>.
          </div>
          <button
            type="button"
            className="halo-button"
            onClick={handleSyncCatalog}
            disabled={syncing}
          >
            {syncing ? 'Syncing...' : 'Sync Now'}
          </button>
        </div>
      )}

      {/* Search Filter (Local — 0 Zoho API calls) */}
      <div className="billing-toolbar">
        <input
          type="search"
          className="billing-input billing-search-input"
          placeholder="Search draft history by invoice #, customer, ref, or creator..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="billing-empty-state">Loading cached Zoho catalog and draft history...</div>
      ) : filteredDrafts.length === 0 ? (
        <div className="billing-empty-state">
          <p className="billing-empty-title">
            {drafts.length === 0 ? 'No draft invoices created yet' : 'No matching draft invoices'}
          </p>
          <p className="billing-empty-desc">
            {drafts.length === 0
              ? 'Draft invoices you create here are saved in Zoho Books as Drafts and logged here for quick access.'
              : 'Try clearing your search filter.'}
          </p>
          {drafts.length === 0 && canCreate && (
            <button
              type="button"
              className="halo-button"
              onClick={() => setShowCreateModal(true)}
            >
              + Create First Draft Invoice
            </button>
          )}
        </div>
      ) : isMobile ? (
        /* Mobile Card View (<1024px) */
        <div className="billing-card-list">
          {filteredDrafts.map((draft) => (
            <article key={draft.id || draft.zoho_invoice_id} className="billing-draft-card">
              <div className="billing-draft-card-top">
                <span className="billing-invoice-num">{draft.zoho_invoice_number}</span>
                <span className="billing-status-badge">{draft.status || 'DRAFT'}</span>
              </div>
              <div className="billing-draft-customer">{draft.customer_name}</div>
              <div className="billing-draft-meta">
                <span>Date: {draft.invoice_date}</span>
                {draft.due_date && <span>Due: {draft.due_date}</span>}
              </div>
              <div className="billing-draft-card-bottom">
                <span className="billing-mono-val billing-card-amount">
                  {formatCurrency(draft.total_amount, draft.currency_code)}
                </span>
                <div className="billing-row-actions">
                  {draft.zoho_invoice_url && (
                    <a
                      href={draft.zoho_invoice_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="billing-zoho-link"
                    >
                      Open in Zoho ↗
                    </a>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      className="billing-danger-link"
                      onClick={() => handleDeleteLog(draft)}
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        /* Desktop High-Density Table (≥1024px) */
        <div className="billing-table-wrap">
          <table className="billing-table">
            <thead>
              <tr>
                <th>Invoice #</th>
                <th>Customer</th>
                <th>Date</th>
                <th>Due Date</th>
                <th className="billing-col-right">Amount</th>
                <th>Status</th>
                <th>Created By</th>
                <th className="billing-col-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredDrafts.map((draft) => (
                <tr key={draft.id || draft.zoho_invoice_id}>
                  <td className="billing-invoice-num">{draft.zoho_invoice_number}</td>
                  <td>
                    <div className="billing-cell-primary">{draft.customer_name}</div>
                    {draft.reference_number && (
                      <div className="billing-cell-sub">Ref: {draft.reference_number}</div>
                    )}
                  </td>
                  <td>{draft.invoice_date}</td>
                  <td>{draft.due_date || '—'}</td>
                  <td className="billing-col-right billing-mono-val">
                    {formatCurrency(draft.total_amount, draft.currency_code)}
                  </td>
                  <td>
                    <span className="billing-status-badge">{draft.status || 'DRAFT'}</span>
                  </td>
                  <td>{draft.created_by_name || '—'}</td>
                  <td className="billing-col-right">
                    <div className="billing-row-actions billing-row-actions-end">
                      {draft.zoho_invoice_url && (
                        <a
                          href={draft.zoho_invoice_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="billing-zoho-link"
                        >
                          Open in Zoho ↗
                        </a>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          className="billing-danger-link"
                          onClick={() => handleDeleteLog(draft)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showCreateModal && (
        <DraftInvoiceModal
          customers={customers}
          items={items}
          taxes={taxes}
          submitting={submitting}
          onSubmit={createDraft}
          onClose={() => setShowCreateModal(false)}
        />
      )}
    </div>
  );
};

export default ZohoInvoicingBoard;
