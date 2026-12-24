import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import RoleTooltip from './RoleTooltip';

describe('RoleTooltip', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows role tooltip in portal on mouseEnter and hides on mouseLeave', () => {
    render(
      <RoleTooltip level="viewer" contextName="Attendance Board" isFeature={true}>
        <button type="button">V</button>
      </RoleTooltip>
    );

    const trigger = screen.getByRole('button', { name: 'V' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.mouseEnter(trigger.parentElement);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('VIEWER');
    expect(tooltip).toHaveTextContent('Read-Only Access');
    expect(tooltip).toHaveTextContent('Attendance Board');
    expect(tooltip).toHaveTextContent('download your own attendance (.xlsx) on Desktop');

    fireEvent.mouseLeave(trigger.parentElement);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('renders master tooltip without feature context line', () => {
    render(
      <RoleTooltip tooltipType="master" level="admin" fullWidth={true}>
        <span>Master Admin</span>
      </RoleTooltip>
    );

    const anchor = screen.getByText('Master Admin').parentElement;
    expect(anchor).toHaveClass('role-tooltip-anchor--block');

    fireEvent.mouseEnter(anchor);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('MASTER ADMIN');
    expect(tooltip).toHaveTextContent('Master Admin (Unrestricted System Control)');
    expect(tooltip).not.toHaveTextContent('For Master Admin');
  });
});
