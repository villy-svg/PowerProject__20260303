import { supabase } from '../core/supabaseClient';
import { isOfflineBypassEnv } from '../core/offlineSnapshotService';
import {
  getOfflinePartners,
  setOfflinePartners,
  makeOfflineId,
} from './billingOfflineStore';

export const PARTNER_TYPES = [
  { value: 'client', label: 'Client (Invoiced)' },
  { value: 'vendor', label: 'Vendor (Payable)' },
  { value: 'both', label: 'Both (Client & Vendor)' },
];

/**
 * Returns true when an admin has toggled a partner off from total unit rollups.
 * Defaults to false (included) when extra_data.exclude_from_unit_totals is unset.
 */
export const isPartnerExcludedFromUnitTotals = (partner) =>
  Boolean(partner?.extra_data?.exclude_from_unit_totals);

/**
 * Generates a clean uppercase partner code (e.g. "BluSmart Mobility" -> "BLUSMART")
 */
export const suggestPartnerCode = (partnerName = '') => {
  const cleaned = String(partnerName)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 24);
};

/**
 * Generates a WhatsApp Desktop/Web search-proof alphanumeric hashtag
 * (e.g. "BluSmart Mobility" -> "#BluSmartMobility")
 */
export const suggestWhatsappTag = (partnerName = '') => {
  const camel = String(partnerName)
    .trim()
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
  return camel ? `#${camel.slice(0, 28)}` : '';
};

export const billingPartnerService = {
  async listPartners({ includeInactive = true } = {}) {
    if (isOfflineBypassEnv()) {
      const rows = getOfflinePartners();
      return (includeInactive ? rows : rows.filter((r) => r.is_active))
        .slice()
        .sort((a, b) => Number(b.is_active) - Number(a.is_active) || String(a.partner_name || '').localeCompare(String(b.partner_name || '')));
    }

    let query = supabase
      .from('billing_tentative_partners')
      .select('*')
      .order('is_active', { ascending: false })
      .order('partner_name', { ascending: true });

    if (!includeInactive) {
      query = query.eq('is_active', true);
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message || 'Failed to load partners');
    return data || [];
  },

  async createPartner({
    partner_name,
    partner_code,
    whatsapp_tag,
    partner_type = 'client',
    exclude_from_unit_totals = false,
    created_by = null,
  }) {
    const cleanName = String(partner_name || '').trim();
    const cleanCode = (String(partner_code || '').trim() || suggestPartnerCode(cleanName)).toUpperCase();
    const rawTag = String(whatsapp_tag || '').trim() || suggestWhatsappTag(cleanName);
    const cleanTag = rawTag.startsWith('#') ? rawTag : `#${rawTag}`;
    const extra_data = exclude_from_unit_totals ? { exclude_from_unit_totals: true } : {};

    if (!cleanName) throw new Error('Partner name is required.');
    if (!cleanCode) throw new Error('Partner code is required.');
    if (!/^#[A-Za-z0-9]+$/.test(cleanTag)) {
      throw new Error('WhatsApp tag must start with # and contain only letters and numbers (no spaces).');
    }

    if (isOfflineBypassEnv()) {
      const rows = getOfflinePartners();
      if (rows.some((r) => String(r.partner_code || '').toUpperCase() === cleanCode)) {
        throw new Error(`Partner code "${cleanCode}" already exists.`);
      }
      const nowIso = new Date().toISOString();
      const created = {
        id: makeOfflineId('partner'),
        partner_name: cleanName,
        partner_code: cleanCode,
        whatsapp_tag: cleanTag,
        partner_type,
        extra_data,
        is_active: true,
        created_by,
        created_at: nowIso,
        updated_at: nowIso,
      };
      setOfflinePartners([...rows, created]);
      return created;
    }

    const { data, error } = await supabase
      .from('billing_tentative_partners')
      .insert({
        partner_name: cleanName,
        partner_code: cleanCode,
        whatsapp_tag: cleanTag,
        partner_type,
        extra_data,
        created_by,
      })
      .select()
      .single();

    if (error) throw new Error(error.message || 'Failed to add partner');
    return data;
  },

  async updatePartner(id, updates = {}) {
    if (!id) throw new Error('Partner ID is required.');
    const cleanPatch = { ...updates, updated_at: new Date().toISOString() };

    if ('partner_name' in cleanPatch) {
      cleanPatch.partner_name = String(cleanPatch.partner_name || '').trim();
      if (!cleanPatch.partner_name) throw new Error('Partner name is required.');
    }
    if ('partner_code' in cleanPatch) {
      cleanPatch.partner_code = String(cleanPatch.partner_code || '').trim().toUpperCase();
      if (!cleanPatch.partner_code) throw new Error('Partner code is required.');
    }
    if ('whatsapp_tag' in cleanPatch) {
      const rawTag = String(cleanPatch.whatsapp_tag || '').trim();
      const cleanTag = rawTag ? (rawTag.startsWith('#') ? rawTag : `#${rawTag}`) : '';
      if (!/^#[A-Za-z0-9]+$/.test(cleanTag)) {
        throw new Error('WhatsApp tag must start with # and contain only letters and numbers (no spaces).');
      }
      cleanPatch.whatsapp_tag = cleanTag;
    }

    if (isOfflineBypassEnv()) {
      const rows = getOfflinePartners();
      if (
        'partner_code' in cleanPatch &&
        rows.some(
          (r) =>
            r.id !== id &&
            String(r.partner_code || '').toUpperCase() === cleanPatch.partner_code
        )
      ) {
        throw new Error(`Partner code "${cleanPatch.partner_code}" already exists.`);
      }
      let updated = null;
      const next = rows.map((r) => {
        if (r.id !== id) return r;
        updated = { ...r, ...cleanPatch };
        return updated;
      });
      if (!updated) throw new Error('Partner not found.');
      setOfflinePartners(next);
      return updated;
    }

    const { data, error } = await supabase
      .from('billing_tentative_partners')
      .update(cleanPatch)
      .eq('id', id)
      .select()
      .single();

    if (error) throw new Error(error.message || 'Failed to update partner');
    return data;
  },
};
