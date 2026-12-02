import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import RemarkStatusSection from './RemarkStatusSection';

const makeStatusGroup = (overrides = {}) => ({
  statusKey: 'Active',
  label: 'Active',
  badgeClass: 'badge-base badge-success',
  isActive: true,
  isDefaultVisible: true,
  isUnassigned: false,
  employees: [{ key: 'e1' }, { key: 'e2' }],
  totalRemarks: 5,
  ...overrides,
});

describe('RemarkStatusSection', () => {
  it('renders status badge, counts, and children when expanded', () => {
    const onToggle = vi.fn();
    render(
      <RemarkStatusSection statusGroup={makeStatusGroup()} isCollapsed={false} onToggle={onToggle}>
        <div data-testid="child-content">Employee Row</div>
      </RemarkStatusSection>
    );

    expect(screen.getByText('Active')).toBeTruthy();
    expect(screen.getByText('2 employees · 5 remarks')).toBeTruthy();
    expect(screen.getByTestId('child-content')).toBeTruthy();

    const headerBtn = screen.getByRole('button');
    expect(headerBtn.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(headerBtn);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('hides children and sets aria-expanded=false when collapsed', () => {
    render(
      <RemarkStatusSection
        statusGroup={makeStatusGroup({ employees: [{ key: 'e1' }], totalRemarks: 1 })}
        isCollapsed={true}
        onToggle={() => {}}
      >
        <div data-testid="child-content">Hidden Row</div>
      </RemarkStatusSection>
    );

    expect(screen.getByText('1 employee · 1 remark')).toBeTruthy();
    expect(screen.queryByTestId('child-content')).toBeNull();
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false');
  });

  it('applies dimmed class only to non-default-visible non-unassigned groups (e.g. Inactive)', () => {
    const { container: inactiveContainer } = render(
      <RemarkStatusSection
        statusGroup={makeStatusGroup({
          statusKey: 'Inactive',
          label: 'Inactive',
          badgeClass: 'badge-base badge-danger',
          isActive: false,
          isDefaultVisible: false,
        })}
        isCollapsed={false}
        onToggle={() => {}}
      >
        <div />
      </RemarkStatusSection>
    );
    expect(inactiveContainer.querySelector('.remark-status-group--dimmed')).toBeTruthy();

    const { container: onHoldContainer } = render(
      <RemarkStatusSection
        statusGroup={makeStatusGroup({
          statusKey: 'On Hold',
          label: 'On Hold',
          badgeClass: 'badge-base badge-warning',
          isActive: false,
          isDefaultVisible: true,
        })}
        isCollapsed={false}
        onToggle={() => {}}
      >
        <div />
      </RemarkStatusSection>
    );
    expect(onHoldContainer.querySelector('.remark-status-group--dimmed')).toBeNull();
  });

  it('formats Unassigned section metadata without employee count', () => {
    const { container } = render(
      <RemarkStatusSection
        statusGroup={makeStatusGroup({
          statusKey: 'Unassigned',
          label: 'Unassigned',
          badgeClass: 'badge-base',
          isActive: false,
          isDefaultVisible: false,
          isUnassigned: true,
          employees: [{ key: 'unassigned' }],
          totalRemarks: 2,
        })}
        isCollapsed={false}
        onToggle={() => {}}
      >
        <div />
      </RemarkStatusSection>
    );

    expect(screen.getByText('2 remarks')).toBeTruthy();
    expect(container.querySelector('.remark-status-group--dimmed')).toBeNull();
  });
});
