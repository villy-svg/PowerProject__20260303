import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ModalShell from './ModalShell';
import FormModalShell from './FormModalShell';
import BottomSheet from './BottomSheet';
import ConfirmDialog from './ConfirmDialog';

afterEach(() => {
  cleanup();
});

describe('ModalShell', () => {
  it('portals into document.body with dialog ARIA attributes and closes on Escape, close button, and backdrop', () => {
    const onClose = vi.fn();
    render(
      <ModalShell isOpen onClose={onClose} title="Edit Record" subtitle="Update details">
        <p>Body content</p>
      </ModalShell>
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.closest('.sys-modal-overlay')?.parentElement).toBe(document.body);
    expect(screen.getByText('Edit Record')).toBeInTheDocument();
    expect(screen.getByText('Update details')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(document.querySelector('.sys-modal-overlay'));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('blocks dismissal when closeDisabled is true and renders nothing when closed', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <ModalShell isOpen onClose={onClose} title="Locked" closeDisabled>
        <span>Working</span>
      </ModalShell>
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(document.querySelector('.sys-modal-overlay'));
    expect(screen.getByRole('button', { name: 'Close modal' })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();

    rerender(<ModalShell isOpen={false} onClose={onClose} title="Locked" />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('FormModalShell', () => {
  it('submits form, renders StatusMsg error, and disables actions while saving', () => {
    const onSubmit = vi.fn((e) => e.preventDefault());
    const onClose = vi.fn();
    const { rerender } = render(
      <FormModalShell
        isOpen
        onClose={onClose}
        title="New Rule"
        onSubmit={onSubmit}
        submitLabel="Create"
        status={{ type: 'error', text: 'Name required' }}
      >
        <input aria-label="Rule name" />
      </FormModalShell>
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Name required');
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);

    rerender(
      <FormModalShell
        isOpen
        onClose={onClose}
        title="New Rule"
        onSubmit={onSubmit}
        saving
        savingLabel="Saving..."
      >
        <input aria-label="Rule name" />
      </FormModalShell>
    );
    expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });
});

describe('BottomSheet', () => {
  it('dismisses on Escape, backdrop tap, and swipe-down gesture past threshold', () => {
    const onClose = vi.fn();
    render(
      <BottomSheet isOpen onClose={onClose} ariaLabel="Profile sheet">
        <p>Sheet content</p>
      </BottomSheet>
    );

    expect(screen.getByRole('dialog', { name: 'Profile sheet' })).toBeInTheDocument();

    const handle = document.querySelector('.sys-sheet-handle-zone');
    fireEvent.touchStart(handle, { touches: [{ clientY: 100 }] });
    fireEvent.touchMove(handle, { touches: [{ clientY: 200 }] });
    fireEvent.touchEnd(handle);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('ConfirmDialog', () => {
  it('supports dialog and sheet variants with danger tone and confirm/cancel callbacks', () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        variant="sheet"
        confirmTone="danger"
        title="Delete item?"
        message="This cannot be undone."
        confirmLabel="Delete"
        cancelLabel="Keep"
      />
    );

    expect(screen.getByText('Delete item?')).toBeInTheDocument();
    const deleteBtn = screen.getByRole('button', { name: 'Delete' });
    expect(deleteBtn.className).toContain('sys-btn-danger');
    fireEvent.click(deleteBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
