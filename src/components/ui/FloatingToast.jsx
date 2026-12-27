import React, { useEffect } from 'react';
import { IconX } from './Icons';
import './FloatingToast.css';

/**
 * FloatingToast
 *
 * Shared bottom-anchored glassmorphism toast for background progress,
 * download readiness, and OTA notifications.
 */
const FloatingToast = ({
  icon = null,
  title,
  badge = null,
  subtitle = null,
  tone = 'info',
  loading = false,
  actionLabel = '',
  onAction,
  onDismiss,
  dismissAriaLabel = 'Dismiss notification',
  autoDismissMs = 0,
  className = '',
}) => {
  useEffect(() => {
    if (!autoDismissMs || typeof onDismiss !== 'function') return undefined;
    const timer = setTimeout(onDismiss, autoDismissMs);
    return () => clearTimeout(timer);
  }, [autoDismissMs, onDismiss]);

  const role = tone === 'error' ? 'alert' : 'status';

  return (
    <div
      className={`sys-toast sys-toast--${tone} ${className}`.trim()}
      role={role}
      aria-live={tone === 'error' ? 'assertive' : 'polite'}
    >
      {icon && (
        <div className="sys-toast__icon" aria-hidden="true">
          {icon}
        </div>
      )}

      <div className="sys-toast__body">
        <span className="sys-toast__title">
          {title}
          {badge && <span className="sys-toast__badge">{badge}</span>}
        </span>
        {subtitle && <span className="sys-toast__subtitle">{subtitle}</span>}
      </div>

      {loading && <span className="sys-spinner sys-spinner--xs" aria-hidden="true" />}

      {actionLabel && typeof onAction === 'function' && (
        <button type="button" className="sys-toast__action" onClick={onAction}>
          {actionLabel}
        </button>
      )}

      {typeof onDismiss === 'function' && (
        <button
          type="button"
          className="sys-toast__dismiss"
          onClick={onDismiss}
          aria-label={dismissAriaLabel}
        >
          <IconX size={14} />
        </button>
      )}
    </div>
  );
};

export default FloatingToast;
