/**
 * StatusMsg.jsx
 *
 * Shared inline status/feedback message component used across management forms,
 * modals, and boards. Backward-compatible with msg={{ type, text }} while also
 * supporting direct type/text/children, accessible ARIA roles, dismiss, and action slot.
 */
import React from 'react';
import { IconX } from './Icons';

const StatusMsg = ({
  msg,
  type: directType,
  text: directText,
  role,
  onDismiss,
  action = null,
  className = '',
  children,
}) => {
  const resolvedText = directText ?? msg?.text;
  const resolvedType = directType ?? msg?.type ?? '';
  if (!resolvedText && !children) return null;

  // Preserve zero-duplicate-role compatibility for legacy callers that wrap <StatusMsg msg={...} /> in <div role="alert">
  const resolvedRole = role !== undefined
    ? role
    : directType !== undefined
      ? (resolvedType === 'error' ? 'alert' : 'status')
      : undefined;

  const hasControls = Boolean(action) || typeof onDismiss === 'function';

  return (
    <div
      className={`status-message ${resolvedType} u-mt-12 ${hasControls ? 'u-flex-between u-flex-center-gap-10' : ''} ${className}`.trim()}
      role={resolvedRole}
    >
      <span className="u-flex-1">{children || resolvedText}</span>
      {action}
      {typeof onDismiss === 'function' && (
        <button
          type="button"
          className="sys-banner__dismiss"
          onClick={onDismiss}
          aria-label="Dismiss message"
        >
          <IconX size={14} />
        </button>
      )}
    </div>
  );
};

export default StatusMsg;
