import React from 'react';

/**
 * InlineNavTray
 *
 * Blended borderless horizontal switcher tray (Home summary-tray aesthetic
 * with side-by-side icon + label) that sits flush with the page canvas.
 */
const InlineNavTray = ({
  items = [],
  value,
  onChange,
  ariaLabel = 'Section navigation',
  compact = false,
  className = '',
}) => {
  if (!items.length) return null;

  return (
    <nav
      className={`sys-inline-tray ${compact ? 'sys-inline-tray--compact' : ''} ${className}`.trim()}
      aria-label={ariaLabel}
    >
      <div className="sys-inline-tray__list" role="tablist">
        {items.map((item) => {
          const isActive = item.value === value;
          return (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={isActive}
              disabled={item.disabled}
              className={`sys-inline-tray__item ${isActive ? 'is-active' : ''}`.trim()}
              onClick={() => onChange?.(item.value)}
            >
              {item.icon && (
                <span className="sys-inline-tray__icon" aria-hidden="true">
                  {item.icon}
                </span>
              )}
              <span className="sys-inline-tray__label">{item.label}</span>
              {item.count !== undefined && item.count !== null && (
                <span className="sys-inline-tray__count">{item.count}</span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
};

export default InlineNavTray;
