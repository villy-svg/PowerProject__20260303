import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import AttendanceMobileBar from './AttendanceMobileBar';

function makeProps(overrides = {}) {
  return {
    startDate: '2026-12-15',
    endDate: '2026-12-21',
    inputStart: '2026-12-15',
    inputEnd: '2026-12-21',
    setInputStart: vi.fn(),
    setInputEnd: vi.fn(),
    showDatePicker: false,
    setShowDatePicker: vi.fn(),
    onShiftWeek: vi.fn(),
    onApplyPreset: vi.fn(),
    onApplyDates: vi.fn(),
    canSuggestEdit: true,
    canApprove: true,
    pendingRequestsCount: 3,
    isBoardLoading: false,
    onOpenBulkUpdate: vi.fn(),
    onOpenApprovals: vi.fn(),
    onRefresh: vi.fn(),
    ...overrides,
  };
}

describe('AttendanceMobileBar', () => {
  it('renders single-strip date stepper and icon actions with pending badge', () => {
    const props = makeProps();
    render(<AttendanceMobileBar {...props} />);

    expect(screen.getByRole('button', { name: /previous week/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /next week/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /select custom date range/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /approvals \(3 pending\)/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /multi-day update/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /refresh attendance/i })).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('triggers week navigation, bulk update, approvals, and refresh handlers', () => {
    const props = makeProps();
    render(<AttendanceMobileBar {...props} />);

    fireEvent.click(screen.getByRole('button', { name: /previous week/i }));
    expect(props.onShiftWeek).toHaveBeenCalledWith(-7);

    fireEvent.click(screen.getByRole('button', { name: /next week/i }));
    expect(props.onShiftWeek).toHaveBeenCalledWith(7);

    fireEvent.click(screen.getByRole('button', { name: /multi-day update/i }));
    expect(props.onOpenBulkUpdate).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /approvals/i }));
    expect(props.onOpenApprovals).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /refresh attendance/i }));
    expect(props.onRefresh).toHaveBeenCalledTimes(1);
  });

  it('respects RBAC guards for canSuggestEdit and canApprove', () => {
    render(<AttendanceMobileBar {...makeProps({ canSuggestEdit: false, canApprove: false })} />);

    expect(screen.queryByRole('button', { name: /multi-day update/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /approvals/i })).toBeNull();
    expect(screen.getByRole('button', { name: /refresh attendance/i })).toBeTruthy();
  });

  it('caps pending badge display at 99+ and disables refresh while loading', () => {
    render(<AttendanceMobileBar {...makeProps({ pendingRequestsCount: 120, isBoardLoading: true })} />);

    expect(screen.getByText('99+')).toBeTruthy();
    expect(screen.getByRole('button', { name: /refresh attendance/i }).disabled).toBe(true);
  });

  it('renders portaled date-range bottom sheet with hierarchy, day span subtitle, presets, and single Apply CTA', () => {
    const props = makeProps({ showDatePicker: true });
    render(<AttendanceMobileBar {...props} />);

    expect(screen.getByRole('dialog', { name: /select date range/i })).toBeTruthy();
    expect(screen.getByText(/7 days/i)).toBeTruthy();
    expect(screen.getByText('Quick Select')).toBeTruthy();
    expect(screen.getByText('Custom Range')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /cancel/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '14 Days' }));
    expect(props.onApplyPreset).toHaveBeenCalledWith('last-14');

    fireEvent.click(screen.getByRole('button', { name: 'Apply Range' }));
    expect(props.onApplyDates).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /close date range/i }));
    expect(props.setShowDatePicker).toHaveBeenCalledWith(false);
  });
});
