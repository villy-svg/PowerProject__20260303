import { supabase } from '../../services/core/supabaseClient';

/**
 * Magic Task Catalog Service
 * Keeps all Supabase queries out of React components (Clean Architecture).
 */
export const magicTaskCatalogService = {
  async fetchHubCatalog() {
    const [hubsRes, functionsRes] = await Promise.all([
      supabase.from('hubs').select('id, name, city, hub_code').order('name'),
      supabase.from('hub_functions').select('name, function_code').order('name'),
    ]);

    if (hubsRes.error) {
      throw new Error(`Failed to fetch hubs: ${hubsRes.error.message}`);
    }
    if (functionsRes.error) {
      throw new Error(`Failed to fetch hub functions: ${functionsRes.error.message}`);
    }

    return {
      hubs: hubsRes.data || [],
      functions: functionsRes.data || [],
    };
  },

  /**
   * Ensures a city-level MULTI hub exists before submitting a multi-hub umbrella task.
   * Mirrors HubTaskForm.provisionMultiHub, but awaited synchronously at submit time
   * so the parent task never gets saved with hub_id: null.
   */
  async ensureMultiHubForCity(city, existingHubs = []) {
    if (!city || city === 'System') return null;

    const existing = existingHubs.find((h) => h.city === city && h.name === 'MULTI');
    if (existing) return existing;

    const citySlug = city.toUpperCase().replace(/\s+/g, '_');
    const multiCode = `MULTI-${citySlug}`;

    const { data, error } = await supabase
      .from('hubs')
      .upsert(
        [{ name: 'MULTI', hub_code: multiCode, city, status: 'Active' }],
        { onConflict: 'hub_code' }
      )
      .select('id, name, city, hub_code');

    if (error) {
      console.error('[magicTaskCatalogService] Failed to provision MULTI hub:', error.message);
      return null;
    }

    return Array.isArray(data) ? data[0] || null : data || null;
  },
};
