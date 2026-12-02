/**
 * zohoBooksService.js
 * Frontend service layer for the PowerProject Billing / Zoho Books integration.
 *
 * Designed for MINIMUM Zoho API calls:
 * - Reading customers, items, taxes, and draft history reads directly from Supabase (0 Zoho API calls).
 * - Syncing catalog only calls Zoho Books when explicitly triggered by a user.
 * - Creating a draft invoice uses strictly 1 Zoho API call via the zoho-books-service Edge Function.
 */
import { supabase } from './supabaseClient';

/**
 * Master frontend plug-in flag for Zoho Books.
 * Keep `false` while Billing / Zoho Books is plugged out so 0 Edge Function
 * and 0 Zoho Books API calls can ever be triggered from the client.
 */
export const ZOHO_INTEGRATION_ENABLED = false;

export const zohoBooksService = {
  async _invoke(payload) {
    if (!ZOHO_INTEGRATION_ENABLED) {
      throw new Error('Zoho Books integration is currently plugged out (paused).');
    }

    const { data: { session } } = await supabase.auth.getSession();
    const token = session?.access_token;

    if (!token) {
      throw new Error('You must be signed in to use Zoho Books invoicing.');
    }

    const { data, error } = await supabase.functions.invoke('zoho-books-service', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: payload,
    });

    if (error) {
      let detailedMessage = error.message;
      if (error.context && typeof error.context.text === 'function') {
        try {
          const bodyText = await error.context.text();
          const parsed = JSON.parse(bodyText);
          if (parsed?.error) detailedMessage = parsed.error;
        } catch (_) {
          // ignore non-JSON body
        }
      }
      throw new Error(detailedMessage || 'Zoho Books service request failed');
    }

    if (data && data.success === false) {
      throw new Error(data.error || 'Zoho Books operation failed');
    }

    return data;
  },

  /**
   * Reads cached Zoho Books customers, items, and taxes from Supabase.
   * Uses 0 Zoho API calls.
   */
  async getCachedCatalog() {
    const { data, error } = await supabase
      .from('billing_zoho_catalog_cache')
      .select('catalog_type, payload, record_count, synced_at');

    if (error) {
      throw new Error(error.message || 'Failed to load cached Zoho catalog');
    }

    const result = {
      customers: [],
      items: [],
      taxes: [],
      syncedAt: { customers: null, items: null, taxes: null },
    };

    for (const row of data || []) {
      const type = row.catalog_type;
      if (type === 'customers' || type === 'items' || type === 'taxes') {
        result[type] = Array.isArray(row.payload) ? row.payload : [];
        result.syncedAt[type] = row.synced_at || null;
      }
    }

    return result;
  },

  /**
   * Reads local draft invoice history created from PowerProject.
   * Uses 0 Zoho API calls.
   */
  async listDraftInvoices(limit = 100) {
    const { data, error } = await supabase
      .from('billing_zoho_draft_invoices')
      .select('*')
      .neq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      throw new Error(error.message || 'Failed to load draft invoice history');
    }

    return data || [];
  },

  /**
   * Removes a local draft history log entry (Admin only; never deletes in Zoho Books).
   */
  async deleteDraftHistoryEntry(id) {
    if (!id) throw new Error('Draft record ID is required');
    const { error } = await supabase
      .from('billing_zoho_draft_invoices')
      .delete()
      .eq('id', id);

    if (error) {
      throw new Error(error.message || 'Failed to delete local draft log entry');
    }
    return true;
  },

  /**
   * Checks whether Zoho Books Edge Function secrets are configured (0 Zoho API calls).
   */
  async healthCheck() {
    return this._invoke({ action: 'healthCheck' });
  },

  /**
   * Manually syncs Zoho Books catalog into Supabase cache.
   * @param {string[]} [types] - Subset of ['customers', 'items', 'taxes']
   */
  async syncCatalog(types = ['customers', 'items', 'taxes']) {
    return this._invoke({ action: 'syncCatalog', types });
  },

  /**
   * Creates a Draft Invoice in Zoho Books (strictly 1 Zoho API call, never auto-sent).
   */
  async createDraftInvoice(invoicePayload) {
    return this._invoke({
      action: 'createDraftInvoice',
      ...invoicePayload,
    });
  },
};
