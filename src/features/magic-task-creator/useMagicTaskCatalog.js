import { useState, useEffect, useCallback } from 'react';
import { useAssignees } from '../../hooks/useAssignees';
import { magicTaskCatalogService } from './magicTaskCatalogService';

/**
 * useMagicTaskCatalog
 * Lazily loads assignable employees, hubs, and hub functions for Magic Task Creator.
 */
export const useMagicTaskCatalog = (enabled = false) => {
  const { assignees, loading: assigneesLoading, error: assigneesError } = useAssignees(enabled);
  const [hubs, setHubs] = useState([]);
  const [functions, setFunctions] = useState([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState(null);

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const result = await magicTaskCatalogService.fetchHubCatalog();
      setHubs(result.hubs || []);
      setFunctions(result.functions || []);
    } catch (err) {
      console.error('[useMagicTaskCatalog] Error loading hub catalog:', err);
      setCatalogError(err);
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) {
      loadCatalog();
    }
  }, [enabled, loadCatalog]);

  const registerMultiHub = useCallback((hub) => {
    if (!hub?.id) return;
    setHubs((prev) => (prev.some((h) => h.id === hub.id) ? prev : [...prev, hub]));
  }, []);

  return {
    assignees,
    hubs,
    functions,
    loading: assigneesLoading || catalogLoading,
    error: assigneesError || catalogError,
    registerMultiHub,
  };
};
