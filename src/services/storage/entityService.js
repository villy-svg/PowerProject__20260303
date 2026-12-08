import { supabase } from '../core/supabaseClient';

/**
 * Entity Storage Service
 * 
 * This service provides a unified API for managing "Entity-Tracked" data.
 * It abstracts the logic of tiered storage (Hot vs Cold) by routing 
 * requests through Supabase Edge Functions.
 */

/**
 * Creates an entity atomically (Entity Record + Domain Record).
 * This is the standard write-path for all entity-tracked data.
 * 
 * @param {Object} params
 * @param {string} params.entityType - The slug of the entity type (e.g., 'proof_of_work')
 * @param {Object} params.domainData - The record data for the domain table (e.g., submissions)
 * @param {Object} params.metadata - Optional metadata for the entity record
 * @returns {Promise<Object>} The created entity and domain data
 */
export const createEntity = async ({ entityType, domainData = {}, metadata = {} }) => {
  if (!entityType) throw new Error('entityType is required');

  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  
  if (!token) {
    throw new Error('User is not authenticated. Cannot create entity.');
  }

  const baseUrl = import.meta.env.VITE_SUPABASE_URL;
  const url = `${baseUrl}/functions/v1/entity-create`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-client-info': 'supabase-js/entity-service',
    },
    body: JSON.stringify({
      entity_type: entityType,
      domain_data: domainData,
      metadata
    }),
  });

  if (!response.ok) {
    let errBody;
    try {
      errBody = await response.json();
    } catch {
      errBody = { error: `HTTP ${response.status}` };
    }
    console.error('[entityService] createEntity failed:', errBody);
    throw new Error(errBody.error || `entity-create returned ${response.status}`);
  }

  const result = await response.json();
  return result;
};
