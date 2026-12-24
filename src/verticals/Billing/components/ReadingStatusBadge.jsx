import React from 'react';
import { getReadingStatusMeta } from '../utils/billingFormatters';

// Maps semantic badge classes to borderless status-dot modifiers in MeterReadingsNavigator.css
const DOT_TONE_BY_BADGE_CLS = {
  'badge-warning': 'meter-nav-status-dot--warning',
  'badge-success': 'meter-nav-status-dot--success',
  'badge-danger': 'meter-nav-status-dot--danger',
};

/**
 * Shared meter reading status badge (`variant="badge"`, default) or
 * desktop navigator status dot (`variant="dot"`).
 */
const ReadingStatusBadge = ({ status, fallbackLabel = '', variant = 'badge' }) => {
  const meta = getReadingStatusMeta(status, fallbackLabel);

  if (variant === 'dot') {
    const toneCls = DOT_TONE_BY_BADGE_CLS[meta.cls] || '';
    return (
      <span className={`meter-nav-status-dot ${toneCls}`.trim()}>
        {String(meta.label || '').toLowerCase()}
      </span>
    );
  }

  return (
    <span className={`badge-base ${meta.cls}`.trim()}>
      {meta.label}
    </span>
  );
};

export default ReadingStatusBadge;
