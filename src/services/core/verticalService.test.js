import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockFrom } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
}));

vi.mock('./supabaseClient', () => ({
  supabase: {
    from: mockFrom,
  },
}));

import { verticalService, VERTICALS_CACHE_TTL_MS } from './verticalService';

describe('verticalService TTL caching', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('reports cache fresh after getVerticals() and stale after TTL expires', async () => {
    mockFrom.mockReturnValueOnce({
      select: () => ({
        order: () => Promise.resolve({
          data: [{ id: 'CHARGING_HUBS', label: 'Charging Hubs', locked: false, order: 1 }],
          error: null,
        }),
      }),
    });

    expect(verticalService.isCacheFresh()).toBe(false);

    await verticalService.getVerticals();
    expect(verticalService.isCacheFresh()).toBe(true);

    // Backdate cache timestamp beyond 6-hour TTL
    localStorage.setItem(
      'power_project_cache_verticals_ts',
      String(Date.now() - VERTICALS_CACHE_TTL_MS - 1000)
    );
    expect(verticalService.isCacheFresh()).toBe(false);
  });
});
