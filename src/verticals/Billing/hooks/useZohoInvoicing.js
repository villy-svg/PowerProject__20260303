import { useState, useEffect, useCallback } from 'react';
import { zohoBooksService } from '../../../services/core/zohoBooksService';

/**
 * useZohoInvoicing
 * Manages cached Zoho Books catalog (customers/items/taxes) and local draft invoice history.
 * Initial load uses 0 Zoho API calls (Supabase cache only).
 */
export function useZohoInvoicing(enabled = true) {
  const [customers, setCustomers] = useState([]);
  const [items, setItems] = useState([]);
  const [taxes, setTaxes] = useState([]);
  const [syncedAt, setSyncedAt] = useState({ customers: null, items: null, taxes: null });
  const [drafts, setDrafts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [statusMessage, setStatusMessage] = useState(null);

  const loadLocalData = useCallback(async () => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [catalog, draftRows] = await Promise.all([
        zohoBooksService.getCachedCatalog(),
        zohoBooksService.listDraftInvoices(),
      ]);
      setCustomers(catalog.customers);
      setItems(catalog.items);
      setTaxes(catalog.taxes);
      setSyncedAt(catalog.syncedAt);
      setDrafts(draftRows);
    } catch (err) {
      setError(err.message || 'Failed to load billing data');
    } finally {
      setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    loadLocalData();
  }, [loadLocalData]);

  const syncCatalog = useCallback(async (types = ['customers', 'items', 'taxes']) => {
    setSyncing(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await zohoBooksService.syncCatalog(types);
      const synced = res?.data || {};
      const timestamp = res?.syncedAt || new Date().toISOString();

      if (Array.isArray(synced.customers)) setCustomers(synced.customers);
      if (Array.isArray(synced.items)) setItems(synced.items);
      if (Array.isArray(synced.taxes)) setTaxes(synced.taxes);

      setSyncedAt((prev) => ({
        customers: types.includes('customers') ? timestamp : prev.customers,
        items: types.includes('items') ? timestamp : prev.items,
        taxes: types.includes('taxes') ? timestamp : prev.taxes,
      }));

      const apiCalls = res?.apiCallsUsed ?? types.length;
      setStatusMessage(
        `Zoho catalog synced (${apiCalls} Zoho API ${apiCalls === 1 ? 'call' : 'calls'} used).`
      );
      return res;
    } catch (err) {
      setError(err.message || 'Failed to sync Zoho Books catalog');
      throw err;
    } finally {
      setSyncing(false);
    }
  }, []);

  const createDraft = useCallback(async (payload) => {
    setSubmitting(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await zohoBooksService.createDraftInvoice(payload);
      if (res?.invoice) {
        setDrafts((prev) => {
          const exists = prev.some((d) => d.zoho_invoice_id === res.invoice.zoho_invoice_id);
          return exists ? prev : [res.invoice, ...prev];
        });
      }
      const invNum = res?.zohoInvoiceNumber || 'Draft';
      setStatusMessage(
        res?.deduplicated
          ? `Draft ${invNum} was already created (0 extra Zoho API calls).`
          : `Draft invoice ${invNum} created in Zoho Books (1 Zoho API call).`
      );
      return res;
    } catch (err) {
      setError(err.message || 'Failed to create draft invoice');
      throw err;
    } finally {
      setSubmitting(false);
    }
  }, []);

  const deleteDraftRecord = useCallback(async (id) => {
    setError(null);
    try {
      await zohoBooksService.deleteDraftHistoryEntry(id);
      setDrafts((prev) => prev.filter((d) => d.id !== id));
      setStatusMessage('Removed local history entry (draft remains intact in Zoho Books).');
    } catch (err) {
      setError(err.message || 'Failed to remove draft log entry');
      throw err;
    }
  }, []);

  const clearFeedback = useCallback(() => {
    setError(null);
    setStatusMessage(null);
  }, []);

  return {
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
    reloadLocal: loadLocalData,
    syncCatalog,
    createDraft,
    deleteDraftRecord,
    clearFeedback,
  };
}
