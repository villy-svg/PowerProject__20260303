import React from 'react';

/**
 * FilterPillBar
 *
 * Accessible horizontal pill filter bar wrapping .sys-filter-pills / .sys-filter-pill
 * in systemCards.css. Supports optional counts, icons, and mobile horizontal scroll.
 */
const FilterPillBar = ({
  options = [],
  value,
  onChange,
  scrollable = false,
  ariaLabel = 'Filter options',
  className = '',
}) => {
  const containerClass = [
    'sys-filter-pills',
    scrollable ? 'sys-filter-pills--scroll' : '',
    className,
  ].filter(Boolean).join(' ');

  return (
    <div className={containerClass} role="group" aria-label={ariaLabel}>
      {options.map((opt) => {
        const isActive = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            aria-pressed={isActive}
            className={`sys-filter-pill ${isActive ? 'sys-filter-pill--active' : ''}`.trim()}
            onClick={() => onChange?.(opt.value)}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {opt.count !== undefined && opt.count !== null && (
              <span className="sys-tab__count">{opt.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
};

export default FilterPillBar;
