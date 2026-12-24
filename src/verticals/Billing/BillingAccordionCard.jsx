import React from 'react';

/**
 * BillingAccordionCard
 * Shared expandable group card used by Meter Readings (By Hub / By Partner / By Month)
 * and Meter Setup (By Hub / By Partner). Styled by shared rules in BillingDirectory.css.
 */
const BillingAccordionCard = ({
  badge,
  title,
  rightText,
  meta,
  isOpen,
  onToggle,
  bodyClassName = '',
  children,
}) => (
  <div className="billing-dir-group-card">
    <button
      type="button"
      className="billing-dir-group-head"
      aria-expanded={isOpen}
      onClick={onToggle}
    >
      <div className="billing-dir-group-top">
        <div className="billing-dir-group-title">
          {badge && <span className="badge-base">{badge}</span>}
          <strong className="billing-dir-group-name">{title}</strong>
        </div>
        {rightText && <span className="billing-dir-group-count">{rightText}</span>}
      </div>
      {meta && <div className="billing-dir-group-meta">{meta}</div>}
    </button>

    {isOpen && (
      <div className={`billing-dir-group-body ${bodyClassName}`.trim()}>
        {children}
      </div>
    )}
  </div>
);

export default BillingAccordionCard;
