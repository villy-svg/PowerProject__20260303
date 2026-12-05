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

import { zohoBooksService, ZOHO_INTEGRATION_ENABLED } from './zohoBooksService';
import { VERTICALS, isVerticalForceLocked } from '../../constants/verticals';
import { isFeatureLocked, LOCKED_FEATURE_VIEWS } from '../../constants/verticalFeatures';

describe('zohoBooksService (plugged-out kill-switch & zero Zoho API calls)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps Zoho Draft Invoicing locked and plugged out while BILLING is unlocked strictly for Meter Readings', () => {
    expect(ZOHO_INTEGRATION_ENABLED).toBe(false);
    expect(isVerticalForceLocked('BILLING')).toBe(false);
    expect(Boolean(VERTICALS.BILLING.locked)).toBe(false);
    expect(isFeatureLocked('canAccessMeterReadings')).toBe(false);
    expect(isFeatureLocked('canAccessZohoInvoicing')).toBe(true);
    expect(LOCKED_FEATURE_VIEWS).toContain('zoho_invoicing');
    expect(LOCKED_FEATURE_VIEWS).not.toContain('meter_readings');
  });

  it('blocks syncCatalog and createDraftInvoice with 0 Edge Function / Zoho API calls while plugged out', async () => {
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: 'test-jwt-123' } },
    });

    await expect(zohoBooksService.syncCatalog()).rejects.toThrow(/plugged out/i);
    await expect(
      zohoBooksService.createDraftInvoice({
        customer_id: 'c1',
        date: '2026-12-01',
        line_items: [{ item_id: 'i1', name: 'Plan', quantity: 1, rate: 500 }],
      })
    ).rejects.toThrow(/plugged out/i);
    await expect(zohoBooksService.healthCheck()).rejects.toThrow(/plugged out/i);

    expect(mockInvoke).not.toHaveBeenCalled();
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
});
