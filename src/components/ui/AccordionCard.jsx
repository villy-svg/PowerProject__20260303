import React from 'react';

/**
 * AccordionCard
 *
 * Shared expandable group card promoted from BillingAccordionCard.
 * Displays an optional badge, title, right-aligned count/summary, meta line,
 * and collapsible children body.
 */
const AccordionCard = ({
  badge,
  title,
  rightText,
  meta,
  isOpen = false,
  onToggle,
  bodyClassName = '',
  className = '',
  children,
}) => (
  <div className={`billing-dir-group-card ${className}`.trim()}>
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

export default AccordionCard;
