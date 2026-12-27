import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import StateCard from './StateCard';
import FloatingToast from './FloatingToast';
import StatusMsg from './StatusMsg';
import SearchInput from './SearchInput';
import TabBar from './TabBar';
import FilterPillBar from './FilterPillBar';
import AccordionCard from './AccordionCard';
import AdminActionButton from './AdminActionButton';
import AnonToggle from './AnonToggle';
import VerticalSubSidebar from '../layout/VerticalSubSidebar';

afterEach(() => {
  cleanup();
});

describe('StateCard', () => {
  it('renders denied, error, and loading variants with proper ARIA roles', () => {
    const { rerender } = render(
      <StateCard variant="denied" card title="Access Restricted" message="No permission." />
    );
    expect(screen.getByText('Access Restricted')).toBeInTheDocument();
    expect(screen.getByText('No permission.')).toBeInTheDocument();

    rerender(<StateCard variant="error" message="Load failed" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Load failed');

    rerender(<StateCard variant="loading" message="Fetching..." />);
    expect(screen.getByRole('status')).toHaveTextContent('Fetching...');
  });
});

describe('FloatingToast & StatusMsg', () => {
  it('renders FloatingToast with action and dismiss buttons', () => {
    const onAction = vi.fn();
    const onDismiss = vi.fn();
    render(
      <FloatingToast
        tone="success"
        title="Export Ready"
        badge="XLSX"
        subtitle="file.xlsx"
        actionLabel="Save"
        onAction={onAction}
        onDismiss={onDismiss}
      />
    );

    expect(screen.getByRole('status')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('renders StatusMsg for both legacy msg prop and direct props with dismiss', () => {
    const onDismiss = vi.fn();
    const { rerender } = render(<StatusMsg msg={{ type: 'error', text: 'Failed' }} role="alert" onDismiss={onDismiss} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Failed');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss message' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    rerender(<StatusMsg type="success" text="Saved!" />);
    expect(screen.getByRole('status')).toHaveTextContent('Saved!');
  });
});

describe('SearchInput, TabBar, FilterPillBar & AccordionCard', () => {
  it('SearchInput updates and clears on button click and Escape', () => {
    const onChange = vi.fn();
    render(<SearchInput value="alpha" onChange={onChange} ariaLabel="Filter items" />);

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Filter items' }), { key: 'Escape' });
    expect(onChange).toHaveBeenCalledWith('');

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('TabBar and FilterPillBar switch active selection with accessible ARIA state', () => {
    const onTab = vi.fn();
    const onPill = vi.fn();
    render(
      <>
        <TabBar
          value="a"
          onChange={onTab}
          tabs={[{ id: 'a', label: 'Tab A', count: 3 }, { id: 'b', label: 'Tab B' }]}
        />
        <FilterPillBar
          value="all"
          onChange={onPill}
          options={[{ value: 'all', label: 'All' }, { value: 'ops', label: 'Ops' }]}
        />
      </>
    );

    expect(screen.getByRole('tab', { name: /Tab A/ })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Tab B' }));
    expect(onTab).toHaveBeenCalledWith('b');

    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Ops' }));
    expect(onPill).toHaveBeenCalledWith('ops');
  });

  it('AccordionCard toggles expanded body', () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <AccordionCard badge="HUB" title="Blr Central" isOpen={false} onToggle={onToggle}>
        <span>Hidden body</span>
      </AccordionCard>
    );
    expect(screen.queryByText('Hidden body')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Blr Central/ }));
    expect(onToggle).toHaveBeenCalledTimes(1);

    rerender(
      <AccordionCard badge="HUB" title="Blr Central" isOpen onToggle={onToggle}>
        <span>Visible body</span>
      </AccordionCard>
    );
    expect(screen.getByText('Visible body')).toBeInTheDocument();
  });
});

describe('AdminActionButton & VerticalSubSidebar', () => {
  it('AdminActionButton hides when not visible and executes action when visible', () => {
    const onAction = vi.fn().mockResolvedValue({ message: '' });
    const { rerender } = render(<AdminActionButton isVisible={false} label="Fix" onAction={onAction} />);
    expect(screen.queryByRole('button', { name: 'Fix' })).not.toBeInTheDocument();

    rerender(<AdminActionButton isVisible label="Fix" onAction={onAction} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('VerticalSubSidebar enforces permissions, root alias active state, and locked items', () => {
    const setActiveVertical = vi.fn();
    render(
      <VerticalSubSidebar
        ariaLabel="Hubs nav"
        activeVertical="CHARGING_HUBS"
        setActiveVertical={setActiveVertical}
        defaultRequireTruthy
        rootActiveAliases={{ hub_tasks: 'CHARGING_HUBS' }}
        permissions={{ canAccessHubTasks: true, canAccessDailyHubTasks: true, canAccessHidden: false }}
        items={[
          { id: 'hub_tasks', label: 'Hubs Task Board', permissionKey: 'canAccessHubTasks' },
          { id: 'daily_hub_tasks', label: 'Daily Task Board', permissionKey: 'canAccessDailyHubTasks', locked: true },
          { id: 'hidden_board', label: 'Hidden', permissionKey: 'canAccessHidden' },
        ]}
      />
    );

    const activeBtn = screen.getByRole('button', { name: 'Hubs Task Board' });
    expect(activeBtn.className).toContain('active');
    expect(screen.getByRole('button', { name: 'Daily Task Board' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Hidden' })).not.toBeInTheDocument();
  });
});

describe('AnonToggle', () => {
  it('renders canonical toggle classes and invokes onChange when toggled', () => {
    const onChange = vi.fn();
    render(
      <AnonToggle
        id="anon-test"
        label="Submit anonymously"
        description="Hides your identity"
        checked={false}
        onChange={onChange}
      />
    );
    const checkbox = screen.getByLabelText('Submit anonymously');
    expect(checkbox).not.toBeChecked();
    expect(screen.getByText('Hides your identity')).toBeInTheDocument();
    fireEvent.click(checkbox);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
