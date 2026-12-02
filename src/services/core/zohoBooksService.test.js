import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetSession = vi.fn();
const mockInvoke = vi.fn();
const mockFrom = vi.fn();

vi.mock('./supabaseClient', () => ({
  supabase: {
    auth: {
      getSession: (...args) => mockGetSession(...args),
    },
    functions: {
      invoke: (...args) => mockInvoke(...args),
    },
    from: (...args) => mockFrom(...args),
  },
}));

import { zohoBooksService } from './zohoBooksService';

describe('zohoBooksService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads cached catalog from Supabase without invoking the Edge Function', async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        data: [
          { catalog_type: 'customers', payload: [{ contact_id: 'c1', contact_name: 'Acme' }], synced_at: '2026-12-01T00:00:00Z' },
          { catalog_type: 'items', payload: [{ item_id: 'i1', name: 'Charging Plan', rate: 500 }], synced_at: '2026-12-01T00:00:00Z' },
          { catalog_type: 'taxes', payload: [{ tax_id: 't1', tax_name: 'GST 18%', tax_percentage: 18 }], synced_at: '2026-12-01T00:00:00Z' },
        ],
        error: null,
      }),
    });

    const catalog = await zohoBooksService.getCachedCatalog();

    expect(mockInvoke).not.toHaveBeenCalled();
    expect(catalog.customers).toHaveLength(1);
    expect(catalog.items).toHaveLength(1);
    expect(catalog.taxes).toHaveLength(1);
    expect(catalog.syncedAt.customers).toBe('2026-12-01T00:00:00Z');
  });

  it('throws when calling Edge Function without an authenticated session', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null } });

    await expect(zohoBooksService.syncCatalog()).rejects.toThrow(/signed in/i);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('invokes zoho-books-service with Bearer JWT for createDraftInvoice', async () => {
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: 'test-jwt-123' } },
    });
    mockInvoke.mockResolvedValue({
      data: {
        success: true,
        zohoInvoiceNumber: 'INV-0001',
        zohoInvoiceUrl: 'https://books.zoho.in/app/123#/invoices/999',
        apiCallsUsed: 1,
      },
      error: null,
    });

    const res = await zohoBooksService.createDraftInvoice({
      customer_id: 'c1',
      date: '2026-12-01',
      line_items: [{ item_id: 'i1', name: 'Plan', quantity: 1, rate: 500 }],
    });

    expect(mockInvoke).toHaveBeenCalledWith('zoho-books-service', {
      headers: { Authorization: 'Bearer test-jwt-123' },
      body: expect.objectContaining({
        action: 'createDraftInvoice',
        customer_id: 'c1',
      }),
    });
    expect(res.zohoInvoiceNumber).toBe('INV-0001');
  });

  it('surfaces backend error message when Edge Function returns success: false', async () => {
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: 'test-jwt-123' } },
    });
    mockInvoke.mockResolvedValue({
      data: { success: false, error: 'Forbidden: Contributor or higher permission required' },
      error: null,
    });

    await expect(zohoBooksService.syncCatalog()).rejects.toThrow(/Forbidden/i);
  });
});
