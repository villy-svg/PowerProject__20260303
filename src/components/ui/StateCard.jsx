import React from 'react';
import { IconLock, IconWarning } from './Icons';

/**
 * StateCard
 *
 * Shared centered state surface for empty, access-denied, loading, and error views.
 * Styled by .sys-center-state / .sys-spinner in src/styles/systems/systemCards.css.
 */
const StateCard = ({
  variant = 'empty',
  icon,
  title,
  message,
  action = null,
  card = false,
  compact = false,
  className = '',
  children,
}) => {
  const isError = variant === 'error';
  const isLoading = variant === 'loading';
  const isDenied = variant === 'denied';

  const resolvedIcon = icon !== undefined
    ? icon
    : isLoading
      ? <span className="sys-spinner" aria-hidden="true" />
      : isDenied
        ? <IconLock size={28} />
        : isError
          ? <IconWarning size={28} />
          : null;

  const classes = [
    'sys-center-state',
    isError ? 'sys-center-state--error' : '',
    isDenied ? 'sys-center-state--denied' : '',
    card ? 'sys-center-state--card' : '',
    compact ? 'sys-center-state--compact' : '',
    className,
  ].filter(Boolean).join(' ');

  return (
    <div className={classes} role={isError ? 'alert' : isLoading ? 'status' : undefined}>
      {resolvedIcon && (
        <div className="sys-center-state__icon" aria-hidden="true">
          {resolvedIcon}
        </div>
      )}
      {title && <h2 className="sys-center-state__title">{title}</h2>}
      {message && <p className="sys-center-state__text">{message}</p>}
      {children}
      {action && <div className="sys-center-state__action">{action}</div>}
    </div>
  );
};

export default StateCard;
