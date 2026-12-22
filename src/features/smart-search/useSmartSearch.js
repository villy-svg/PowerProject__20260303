import { useState, useMemo } from 'react';
import { filterRecordsBySmartSearch } from './smartSearchFilter';

/**
 * useSmartSearch
 * Reusable hook for live contextual auto-filtering on any records-based management page.
 *
 * @param {Array} records - Source list of records to filter
 * @param {Function|null} [getExtraValues] - Optional (record) => string[] extractor
 * @returns {{ searchQuery: string, setSearchQuery: Function, filteredRecords: Array }}
 */
export function useSmartSearch(records = [], getExtraValues = null) {
  const [searchQuery, setSearchQuery] = useState('');

  const filteredRecords = useMemo(() => {
    if (!searchQuery.trim()) return records;
    return filterRecordsBySmartSearch(records, searchQuery, getExtraValues);
  }, [records, searchQuery, getExtraValues]);

  return {
    searchQuery,
    setSearchQuery,
    filteredRecords,
  };
}
