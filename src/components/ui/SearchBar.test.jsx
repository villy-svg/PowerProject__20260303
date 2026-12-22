import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import SearchBar from './SearchBar';

vi.mock('../../app/contexts/TaskBoardContext', () => ({
  useTaskBoard: () => ({ tasks: [] }),
}));

vi.mock('../../app/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', seniority: 100 } }),
}));

vi.mock('../../app/contexts/AppNavigationContext', () => ({
  useAppNavigation: () => ({ activeVertical: 'employee_attendance_board', setActiveVertical: vi.fn() }),
}));

describe('SearchBar — custom board scoping', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses custom placeholder and scopeLabel for Attendance Board instead of employee records', () => {
    const onSelect = vi.fn();
    const records = [
      {
        id: 'emp-1',
        full_name: 'Aarav Sharma',
        hub_code: 'BLR1',
        description: 'EMP001 · 5P · 1WO',
        search_text: 'Aarav Sharma EMP001 BLR1 Koramangala present week-off',
      },
    ];

    render(
      <SearchBar
        context="board"
        records={records}
        recordType="Attendance"
        placeholder="Search attendance board…"
        scopeLabel="Attendance Board"
        onSelect={onSelect}
      />
    );

    const input = screen.getByPlaceholderText('Search attendance board…');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'present' } });

    act(() => {
      vi.advanceTimersByTime(300);
    });

    expect(screen.getByText(/1 result in Attendance Board/i)).toBeTruthy();
    expect(screen.getByText('Aarav Sharma')).toBeTruthy();
    expect(screen.getByText('EMP001 · 5P · 1WO')).toBeTruthy();

    fireEvent.click(screen.getByRole('option'));
    expect(onSelect).toHaveBeenCalledWith(records[0]);
  });

  it('shows scoped empty state message when no matches are found', () => {
    render(
      <SearchBar
        context="board"
        records={[]}
        recordType="Attendance"
        placeholder="Search attendance board…"
        scopeLabel="Attendance Board"
      />
    );

    const input = screen.getByPlaceholderText('Search attendance board…');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'zzzz' } });

    act(() => {
      vi.advanceTimersByTime(300);
    });

    expect(screen.getByText('No matches in Attendance Board found')).toBeTruthy();
  });

  it('auto-filters live via onQueryChange, shows token chips, suppresses dropdown, and clears on Escape', () => {
    const onQueryChange = vi.fn();

    render(
      <SearchBar
        context="board"
        placeholder="Filter tasks… (try @raju KIA !high)"
        onQueryChange={onQueryChange}
      />
    );

    const input = screen.getByPlaceholderText('Filter tasks… (try @raju KIA !high)');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '@raju KIA !high' } });

    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(onQueryChange).toHaveBeenCalledWith('@raju KIA !high');
    expect(screen.getByText('Filtered')).toBeTruthy();
    expect(screen.getByText('@raju')).toBeTruthy();
    expect(screen.getByText('HIGH')).toBeTruthy();
    expect(screen.queryByRole('listbox')).toBeNull();

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onQueryChange).toHaveBeenLastCalledWith('');
    expect(input.value).toBe('');
  });
});
