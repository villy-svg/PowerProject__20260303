import React from 'react';
import ModalShell from './ModalShell';
import BottomSheet from './BottomSheet';

/**
 * ConfirmDialog
 *
 * Composable confirmation prompt built over ModalShell (dialog) or BottomSheet (sheet).
 * Renders an optional icon, title, message, optional custom body children, and 2 actions.
 */
const ConfirmDialog = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  icon = null,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  confirmTone = 'primary',
  variant = 'dialog',
  loading = false,
  className = '',
  children,
}) => {
  const confirmBtnClass = confirmTone === 'danger' ? 'sys-btn-danger' : 'halo-button';
  const iconClass = `sys-confirm-icon ${confirmTone === 'danger' ? 'sys-confirm-icon--danger' : ''}`.trim();

  const content = (
    <div className={`sys-confirm-body ${className}`.trim()}>
      {icon && <div className={iconClass} aria-hidden="true">{icon}</div>}
      {title && <h2 className="sys-confirm-title">{title}</h2>}
      {message && <p className="sys-confirm-message">{message}</p>}
      {children}
      <div className="sys-confirm-actions">
        <button
          type="button"
          className="sys-btn-ghost"
          onClick={onClose}
          disabled={loading}
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          className={confirmBtnClass}
          onClick={onConfirm}
          disabled={loading}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  );

  if (variant === 'sheet') {
    return (
      <BottomSheet
        isOpen={isOpen}
        onClose={loading ? undefined : onClose}
        ariaLabel={title || 'Confirm action'}
        showHandle={false}
      >
        {content}
      </BottomSheet>
    );
  }

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel={title || 'Confirm action'}
      hideHeader
      size="sm"
      closeDisabled={loading}
    >
      {content}
    </ModalShell>
  );
};

export default ConfirmDialog;
