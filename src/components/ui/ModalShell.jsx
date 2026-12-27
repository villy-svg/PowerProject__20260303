// @prod-critical
import React, { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { useBackButtonClose } from '../../app/contexts/AppNavigationContext';

/**
 * ModalShell
 *
 * Accessible, portaled dialog shell shared across the app.
 * Handles document.body Portal mounting, Android hardware back-button close,
 * Escape-key dismissal, backdrop tap guard, and standard header/body/footer slots.
 */
const ModalShell = ({
  isOpen,
  onClose,
  title,
  subtitle,
  headerExtra,
  footer,
  size = 'md',
  hideHeader = false,
  closeDisabled = false,
  closeButtonId,
  closeAriaLabel = 'Close modal',
  ariaLabel = '',
  overlayClassName = '',
  cardClassName = '',
  bodyClassName = '',
  padded = false,
  children,
}) => {
  const titleId = useId();
  const canClose = !closeDisabled && typeof onClose === 'function';

  useBackButtonClose(isOpen, () => {
    if (canClose) onClose();
  });

  useEffect(() => {
    if (!isOpen || !canClose) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, canClose, onClose]);

  if (!isOpen) return null;

  const sizeClass = size ? `sys-modal-card--${size}` : '';
  const bodyClasses = [
    'sys-modal-body',
    padded ? 'sys-modal-body--padded' : '',
    bodyClassName,
  ].filter(Boolean).join(' ');

  return createPortal(
    <div
      className={`sys-modal-overlay ${overlayClassName}`.trim()}
      onClick={(e) => {
        if (e.target === e.currentTarget && canClose) onClose();
      }}
    >
      <div
        className={`sys-modal-card ${sizeClass} ${cardClassName}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel || undefined}
        aria-labelledby={ariaLabel || hideHeader ? undefined : titleId}
        onClick={(e) => e.stopPropagation()}
      >
        {!hideHeader && (
          <header className="sys-modal-header">
            <div className="sys-modal-title-group">
              <h2 id={titleId} className="sys-modal-title">{title}</h2>
              {subtitle && <p className="sys-modal-subtitle">{subtitle}</p>}
            </div>
            <div className="sys-modal-header-actions">
              {headerExtra}
              <button
                id={closeButtonId}
                type="button"
                className="sys-modal-close"
                onClick={() => canClose && onClose()}
                disabled={!canClose}
                aria-label={closeAriaLabel}
              >
                &times;
              </button>
            </div>
          </header>
        )}

        <div className={bodyClasses}>
          {children}
        </div>

        {footer && (
          <footer className="sys-modal-footer">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body
  );
};

export default ModalShell;
