import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useSmartSearch } from './useSmartSearch';

const RECORDS = [
  { id: '1', name: 'KIA Hub', hub_code: 'KIA', city: 'Bangalore', status: 'Active' },
  { id: '2', name: 'TSR Hub', hub_code: 'TSR', city: 'Bangalore', status: 'Inactive' },
  { id: '3', name: 'HYD Hub', hub_code: 'HYD1', city: 'Hyderabad', status: 'Active' },
];

describe('useSmartSearch', () => {
  it('returns the original records reference when query is empty and filters live when updated', () => {
    const { result } = renderHook(() => useSmartSearch(RECORDS));

    expect(result.current.searchQuery).toBe('');
    expect(result.current.filteredRecords).toBe(RECORDS);

    act(() => {
      result.current.setSearchQuery('bangalore status:active');
    });

    expect(result.current.filteredRecords.map((r) => r.id)).toEqual(['1']);

    act(() => {
      result.current.setSearchQuery('');
    });

    expect(result.current.filteredRecords).toBe(RECORDS);
  });

  it('supports optional getExtraValues extractor', () => {
    const { result } = renderHook(() =>
      useSmartSearch(RECORDS, (rec) => [rec.id === '3' ? 'special-tag' : ''])
    );

    act(() => {
      result.current.setSearchQuery('special-tag');
    });

    expect(result.current.filteredRecords.map((r) => r.id)).toEqual(['3']);
  });
});
