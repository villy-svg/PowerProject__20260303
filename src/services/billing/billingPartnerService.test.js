import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  suggestPartnerCode,
  suggestWhatsappTag,
  billingPartnerService,
} from './billingPartnerService';
import { clearBillingOfflineCaches, getOfflinePartners } from './billingOfflineStore';
import { supabase } from '../core/supabaseClient';

let mockOffline = true;

vi.mock('../core/offlineSnapshotService', () => ({
  isOfflineBypassEnv: () => mockOffline,
}));

vi.mock('../core/supabaseClient', () => ({
  supabase: {
    from: vi.fn(),
  },
}));

describe('billingPartnerService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOffline = true;
    clearBillingOfflineCaches();
  });

  it('suggests clean partner codes and WhatsApp hashtags', () => {
    expect(suggestPartnerCode('BluSmart Mobility')).toBe('BLUSMART_MOBILITY');
    expect(suggestWhatsappTag('BluSmart Mobility')).toBe('#BluSmartMobility');
  });

  it('validates and normalizes fields in updatePartner (offline mode)', async () => {
    const partners = getOfflinePartners();
    const target = partners.find((p) => p.partner_code === 'INF');

    // Partial toggle of is_active alone succeeds without requiring other fields
    const deactivated = await billingPartnerService.updatePartner(target.id, { is_active: false });
    expect(deactivated.is_active).toBe(false);
    expect(deactivated.partner_code).toBe('INF');

    // Trims name, uppercases code, auto-prefixes # on whatsapp_tag, and allows keeping own code
    const updated = await billingPartnerService.updatePartner(target.id, {
      partner_name: '  Indofast Energy Pvt Ltd  ',
      partner_code: ' inf ',
      whatsapp_tag: 'IndofastPVT',
    });
    expect(updated.partner_name).toBe('Indofast Energy Pvt Ltd');
    expect(updated.partner_code).toBe('INF');
    expect(updated.whatsapp_tag).toBe('#IndofastPVT');

    // Rejects duplicate code belonging to a different partner
    await expect(
      billingPartnerService.updatePartner(target.id, { partner_code: 'blusmart' })
    ).rejects.toThrow('Partner code "BLUSMART" already exists.');

    // Rejects blank name, blank code, and invalid whatsapp_tag
    await expect(
      billingPartnerService.updatePartner(target.id, { partner_name: '   ' })
    ).rejects.toThrow('Partner name is required.');

    await expect(
      billingPartnerService.updatePartner(target.id, { partner_code: '  ' })
    ).rejects.toThrow('Partner code is required.');

    await expect(
      billingPartnerService.updatePartner(target.id, { whatsapp_tag: '#Bad Tag!' })
    ).rejects.toThrow(/WhatsApp tag must start with #/i);
  });

  it('sends normalized fields to Supabase in online updatePartner', async () => {
    mockOffline = false;
    let sentPatch = null;

    supabase.from.mockReturnValue({
      update: vi.fn((patch) => {
        sentPatch = patch;
        return {
          eq: vi.fn(() => ({
            select: vi.fn(() => ({
              single: vi.fn(async () => ({ data: { id: 'p1', ...patch }, error: null })),
            })),
          })),
        };
      }),
    });

    const result = await billingPartnerService.updatePartner('p1', {
      partner_name: '  Sun Mobility  ',
      partner_code: ' sunm ',
      whatsapp_tag: 'SunMobility',
    });

    expect(sentPatch.partner_name).toBe('Sun Mobility');
    expect(sentPatch.partner_code).toBe('SUNM');
    expect(sentPatch.whatsapp_tag).toBe('#SunMobility');
    expect(result.whatsapp_tag).toBe('#SunMobility');
  });
});
