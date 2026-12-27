import React from 'react';

/**
 * TabBar
 *
 * Accessible underline tab bar wrapping .sys-tabs / .sys-tab in systemCards.css.
 * Supports optional icons, count badges, compact mobile sizing, and a right-aligned slot.
 */
const TabBar = ({
  tabs = [],
  value,
  onChange,
  variant = 'default',
  ariaLabel = 'Tabs',
  className = '',
  rightSlot = null,
}) => {
  const containerClass = [
    'sys-tabs',
    variant === 'compact' ? 'sys-tabs--compact' : '',
    className,
  ].filter(Boolean).join(' ');

  return (
    <div className={containerClass} role="tablist" aria-label={ariaLabel}>
      {tabs.map((tab) => {
        const isActive = tab.id === value;
        return (
          <button
            key={tab.id}
            id={tab.buttonId}
            type="button"
            role="tab"
            aria-selected={isActive}
            disabled={tab.disabled}
            className={`sys-tab ${isActive ? 'sys-tab--active' : ''}`.trim()}
            onClick={() => onChange?.(tab.id)}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {tab.count !== undefined && tab.count !== null && (
              <span className="sys-tab__count">{tab.count}</span>
            )}
          </button>
        );
      })}
      {rightSlot && <div className="sys-tabs__right">{rightSlot}</div>}
    </div>
  );
};

export default TabBar;
