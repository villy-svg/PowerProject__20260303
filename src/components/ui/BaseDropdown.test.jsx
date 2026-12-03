import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import BaseDropdown from './BaseDropdown';

const mockUseLayoutShell = vi.fn();

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => mockUseLayoutShell(),
}));

const HUB_OPTIONS = Array.from({ length: 8 }, (_, idx) => ({
  label: `HUB-0${idx + 1}`,
  value: `hub-${idx + 1}`,
  sublabel: `Charging Hub ${idx + 1}`,
}));

const SMALL_OPTIONS = [
  { label: 'Low', value: 'Low' },
  { label: 'Medium', value: 'Medium' },
  { label: 'High', value: 'High' },
  { label: 'Urgent', value: 'Urgent' },
];

const MultiSelectWrapper = ({ options = HUB_OPTIONS, onParentClick = vi.fn() }) => {
  const [selected, setSelected] = useState([]);
  return (
    <div onClick={onParentClick}>
      <input aria-label="Task Summary" type="text" />
      <BaseDropdown
        id="hub-selector"
        options={options}
        value={selected}
        onChange={setSelected}
        mode="multi"
        placeholder="Select Hubs..."
        searchable={true}
      />
    </div>
  );
};

describe('BaseDropdown — Mobile Bottom-Sheet Picker & Desktop Parity', () => {
  beforeEach(() => {
    mockUseLayoutShell.mockReset();
  });

  it('on mobile, blurs active text input, opens portaled bottom sheet, and NEVER auto-focuses search', () => {
    mockUseLayoutShell.mockReturnValue({ isMobile: true, shellType: 'mobile' });
    const onParentClick = vi.fn();

    render(<MultiSelectWrapper onParentClick={onParentClick} />);

    // User is typing in a text input first
    const summaryInput = screen.getByLabelText('Task Summary');
    summaryInput.focus();
    expect(document.activeElement).toBe(summaryInput);

    // User taps the Charging Hub picker
    fireEvent.click(screen.getByRole('button', { name: /Select Hubs/i }));

    // Previous text input is blurred so keyboard dismisses
    expect(document.activeElement).not.toBe(summaryInput);

    // Portaled bottom-sheet dialog opens with optional tap-to-search (8 options > 6)
    const dialog = screen.getByRole('dialog', { name: 'Select Hubs' });
    expect(dialog).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText('Search...');
    expect(searchInput).toBeInTheDocument();
    expect(document.activeElement).not.toBe(searchInput);

    // Multi-select stays open across multiple selections and does NOT bubble to parent modal
    fireEvent.click(screen.getByText('HUB-01'));
    fireEvent.click(screen.getByText('HUB-02'));
    expect(screen.getByRole('dialog', { name: 'Select Hubs' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done (2 selected)' })).toBeInTheDocument();
    expect(onParentClick).not.toHaveBeenCalled();

    // Tapping Done closes the sheet
    fireEvent.click(screen.getByRole('button', { name: 'Done (2 selected)' }));
    expect(screen.queryByRole('dialog', { name: 'Select Hubs' })).not.toBeInTheDocument();
  });

  it('on mobile, hides search bar for small lists (<= 6 options) and closes single-select immediately', () => {
    mockUseLayoutShell.mockReturnValue({ isMobile: true, shellType: 'mobile' });
    const onChange = vi.fn();

    render(
      <BaseDropdown
        id="priority-select"
        options={SMALL_OPTIONS}
        value="Medium"
        onChange={onChange}
        mode="single"
        placeholder="Select Priority..."
        searchable={true}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Medium/i }));

    expect(screen.getByRole('dialog', { name: 'Select Priority' })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Search...')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Urgent'));
    expect(onChange).toHaveBeenCalledWith('Urgent');
    expect(screen.queryByRole('dialog', { name: 'Select Priority' })).not.toBeInTheDocument();
  });

  it('on mobile, supports empty state and ignores clicks when disabled', () => {
    mockUseLayoutShell.mockReturnValue({ isMobile: true, shellType: 'mobile' });

    const { rerender } = render(
      <BaseDropdown
        id="empty-select"
        options={[]}
        value=""
        onChange={vi.fn()}
        placeholder="Pick item..."
        disabled={true}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Pick item/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    rerender(
      <BaseDropdown
        id="empty-select"
        options={[]}
        value=""
        onChange={vi.fn()}
        placeholder="Pick item..."
        disabled={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Pick item/i }));
    expect(screen.getByText('No options available')).toBeInTheDocument();
  });

  it('on desktop, preserves inline searchable dropdown with auto-focus', () => {
    mockUseLayoutShell.mockReturnValue({ isMobile: false, shellType: 'desktop' });

    render(
      <BaseDropdown
        id="desktop-hubs"
        options={HUB_OPTIONS}
        value={[]}
        onChange={vi.fn()}
        mode="multi"
        placeholder="Select Hubs..."
        searchable={true}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Select Hubs/i }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const searchInput = screen.getByPlaceholderText('Search...');
    expect(document.activeElement).toBe(searchInput);
  });
});
