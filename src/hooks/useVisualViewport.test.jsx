import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import { useVisualViewport } from './useVisualViewport';

const TestHarness = () => {
  useVisualViewport();
  return (
    <div className="modal-content-area">
      <input id="test-summary" type="text" aria-label="Summary" />
      <input id="test-checkbox" type="checkbox" aria-label="Flag" />
    </div>
  );
};

describe('useVisualViewport', () => {
  let listeners;
  let mockVV;
  let originalInnerWidth;
  let originalInnerHeight;
  let originalVisualViewport;
  let originalScrollTo;

  beforeEach(() => {
    vi.useFakeTimers();
    listeners = {};
    originalInnerWidth = window.innerWidth;
    originalInnerHeight = window.innerHeight;
    originalVisualViewport = window.visualViewport;
    originalScrollTo = window.scrollTo;

    window.scrollTo = vi.fn();

    mockVV = {
      height: 844,
      offsetTop: 0,
      scale: 1,
      addEventListener: vi.fn((evt, cb) => {
        listeners[evt] = cb;
      }),
      removeEventListener: vi.fn((evt) => {
        delete listeners[evt];
      }),
    };

    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true, writable: true });
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true, writable: true });
    Object.defineProperty(window, 'visualViewport', { value: mockVV, configurable: true, writable: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, 'innerWidth', { value: originalInnerWidth, configurable: true, writable: true });
    Object.defineProperty(window, 'innerHeight', { value: originalInnerHeight, configurable: true, writable: true });
    Object.defineProperty(window, 'visualViewport', { value: originalVisualViewport, configurable: true, writable: true });
    window.scrollTo = originalScrollTo;
    document.documentElement.style.removeProperty('--visual-viewport-height');
    document.documentElement.style.removeProperty('--visual-viewport-top');
    document.documentElement.style.removeProperty('--keyboard-height');
    delete document.body.dataset.keyboard;
  });

  it('tracks visual viewport height, offsetTop, keyboard height, and data-keyboard on mobile', () => {
    render(<TestHarness />);

    expect(document.documentElement.style.getPropertyValue('--visual-viewport-height')).toBe('844px');
    expect(document.documentElement.style.getPropertyValue('--visual-viewport-top')).toBe('0px');
    expect(document.body.dataset.keyboard).toBe('closed');
    expect(document.documentElement.style.getPropertyValue('--visual-viewport-top')).toBe('0px');

    // Simulate soft keyboard opening + iOS Safari visualViewport vertical pan
    act(() => {
      mockVV.height = 460;
      mockVV.offsetTop = 28;
      listeners.resize?.();
    });

    expect(document.documentElement.style.getPropertyValue('--visual-viewport-height')).toBe('460px');
    expect(document.documentElement.style.getPropertyValue('--visual-viewport-top')).toBe('28px');
    expect(document.documentElement.style.getPropertyValue('--keyboard-height')).toBe('384px');
    expect(document.body.dataset.keyboard).toBe('open');
  });

  it('scrolls focused editable input into view on mobile and resets stuck offsetTop on blur', () => {
    const { getByLabelText } = render(<TestHarness />);
    const input = getByLabelText('Summary');
    input.scrollIntoView = vi.fn();

    act(() => {
      input.focus();
      fireEvent.focusIn(input);
      vi.advanceTimersByTime(150);
    });

    expect(input.scrollIntoView).toHaveBeenCalledWith({
      block: 'center',
      inline: 'nearest',
      behavior: 'smooth',
    });

    // Simulate iOS Safari stuck offsetTop after keyboard closes
    act(() => {
      mockVV.height = 844;
      mockVV.offsetTop = 24;
      listeners.resize?.();
      input.blur();
      fireEvent.focusOut(input);
      vi.advanceTimersByTime(160);
    });

    expect(document.body.dataset.keyboard).toBe('closed');
    expect(document.documentElement.style.getPropertyValue('--visual-viewport-top')).toBe('0px');
  });

  it('leaves desktop viewports (> 768px) untouched and cleans up on unmount', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true });

    const { unmount } = render(<TestHarness />);
    expect(document.documentElement.style.getPropertyValue('--visual-viewport-height')).toBe('');
    expect(document.documentElement.style.getPropertyValue('--visual-viewport-top')).toBe('');
    expect(document.body.dataset.keyboard).toBe('closed');

    unmount();
    expect(document.body.dataset.keyboard).toBeUndefined();
  });
});
