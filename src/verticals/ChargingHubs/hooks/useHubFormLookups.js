import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../../../services/core/supabaseClient';

/**
 * useHubFormLookups
 *
 * Fetches charging hubs and hub functions for HubTaskForm and provisions a
 * city-level MULTI umbrella hub on demand (isolating Supabase queries out of
 * the form component per development-best-practices §10).
 */
export function useHubFormLookups(selectedCity) {
  const [hubs, setHubs] = useState([]);
  const [functions, setFunctions] = useState([]);
  const provisionedCitiesRef = useRef(new Set());

  const fetchHubs = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('hubs')
        .select('id, name, city, hub_code')
        .order('name');
      if (error) console.error('[useHubFormLookups] Error fetching hubs:', error.message);
      else if (data) setHubs(data);
    } catch (err) {
      console.error('[useHubFormLookups] Unexpected error fetching hubs:', err);
    }
  }, []);

  const fetchFunctions = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('hub_functions')
        .select('name, function_code')
        .order('name');
      if (error) console.error('[useHubFormLookups] Error fetching functions:', error.message);
      else if (data) setFunctions(data);
    } catch (err) {
      console.error('[useHubFormLookups] Unexpected error fetching functions:', err);
    }
  }, []);

  const provisionMultiHub = useCallback(async (city) => {
    if (!city || city === 'System') return;
    try {
      const citySlug = city.toUpperCase().replace(/\s+/g, '_');
      const multiCode = `MULTI-${citySlug}`;
      const { data, error } = await supabase
        .from('hubs')
        .upsert([{ name: 'MULTI', hub_code: multiCode, city, status: 'Active' }], { onConflict: 'hub_code' })
        .select();
      if (!error && data) fetchHubs();
    } catch (err) {
      console.error('[useHubFormLookups] Error provisioning MULTI hub:', err);
    }
  }, [fetchHubs]);

  useEffect(() => {
    fetchHubs();
    fetchFunctions();
  }, [fetchHubs, fetchFunctions]);

  useEffect(() => {
    if (selectedCity && hubs.length > 0 && !provisionedCitiesRef.current.has(selectedCity)) {
      const hasMulti = hubs.some((h) => h.city === selectedCity && h.name === 'MULTI');
      if (!hasMulti) {
        provisionedCitiesRef.current.add(selectedCity);
        provisionMultiHub(selectedCity);
      }
    }
  }, [selectedCity, hubs, provisionMultiHub]);

  return { hubs, functions };
}
