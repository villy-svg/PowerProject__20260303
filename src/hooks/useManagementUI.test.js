import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useManagementUI } from './useManagementUI';

describe('useManagementUI', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('defaults showInactive to false and allows toggling it', () => {
    const { result } = renderHook(() =>
      useManagementUI({ storageKey: 'powerpod_employee_view' })
    );

    expect(result.current.showInactive).toBe(false);

    act(() => {
      result.current.setShowInactive(true);
    });
    expect(result.current.showInactive).toBe(true);

    act(() => {
      result.current.setShowInactive(false);
    });
    expect(result.current.showInactive).toBe(false);
  });

  it('persists viewMode in localStorage using storageKey', () => {
    const { result } = renderHook(() =>
      useManagementUI({ storageKey: 'powerpod_employee_view', defaultView: 'grid' })
    );

    expect(result.current.viewMode).toBe('grid');

    act(() => {
      result.current.setViewMode('list');
    });

    expect(result.current.viewMode).toBe('list');
    expect(localStorage.getItem('powerpod_employee_view')).toBe('list');
  });
});
