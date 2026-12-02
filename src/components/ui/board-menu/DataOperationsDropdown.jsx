import React, { useState, useRef, useEffect, useCallback } from 'react';
import { IconChevronDown } from '../Icons';
import './BoardMenu.css';

/**
 * DataOperationsDropdown
 *
 * Modular dropdown container for board-level bulk/CSV/admin operations in MasterPageHeader.
 * - Controlled by default (if `isOpen` & `onToggle` are passed), uncontrolled as fallback.
 * - Matches the exact 36px height and 0.75rem uppercase typography of left-side menu controls.
 * - Keeps `.actions-dropdown-menu` mounted in the DOM (toggled via `.is-open` / `.is-closed`)
 *   so MobileHeader's Quick Actions bottom sheet (`.expanded-actions-list`) can flatten and
 *   display all action buttons inline without extra clicks.
 */
const DataOperationsDropdown = ({
  label = 'Data Operations',
  hideLabel = false,
  isOpen: controlledIsOpen,
  onToggle: controlledOnToggle,
  align = 'right',
  activeCount = 0,
  icon = null,
  className = '',
  children,
}) => {
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = typeof controlledIsOpen === 'boolean';
  const isOpen = isControlled ? controlledIsOpen : internalOpen;

  const containerRef = useRef(null);
  const triggerRef = useRef(null);

  const setOpenState = useCallback(
    (nextVal) => {
      const resolved = typeof nextVal === 'function' ? nextVal(isOpen) : nextVal;
      if (isControlled) {
        if (controlledOnToggle) controlledOnToggle(resolved);
      } else {
        setInternalOpen(resolved);
      }
    },
    [isControlled, isOpen, controlledOnToggle]
  );

  // Close on outside click or Escape key
  useEffect(() => {
    if (!isOpen) return undefined;

    const handlePointerDown = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpenState(false);
      }
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpenState(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, setOpenState]);

  const alignClass = align === 'left' ? 'data-operations-wrapper--align-left' : '';

  return (
    <div className={`data-operations-wrapper ${alignClass} ${className}`.trim()} ref={containerRef}>
      <div className="actions-dropdown-container">
        <button
          ref={triggerRef}
          type="button"
          className={`data-ops-trigger filters-row-toggle ${hideLabel ? 'data-ops-trigger--compact' : ''} ${isOpen ? 'is-open' : ''} ${activeCount > 0 ? 'has-active' : ''}`.trim()}
          aria-haspopup="menu"
          aria-expanded={isOpen}
          aria-label={hideLabel ? (activeCount > 0 ? `${label} (${activeCount} active)` : label) : undefined}
          title={hideLabel ? (activeCount > 0 ? `${label} (${activeCount} active)` : label) : undefined}
          onClick={() => setOpenState(!isOpen)}
        >
          {icon && <span className="data-ops-trigger__icon" aria-hidden="true">{icon}</span>}
          {!hideLabel && <span className="data-ops-trigger__label u-uppercase">{label}</span>}
          {activeCount > 0 && (
            <span className="data-ops-count" aria-hidden="true">
              {activeCount}
            </span>
          )}
          {!hideLabel && (
            <span
              className={`data-ops-chevron dropdown-chevron-icon ${isOpen ? 'is-open' : ''}`.trim()}
              aria-hidden="true"
            >
              <IconChevronDown size={12} />
            </span>
          )}
        </button>

        <div
          className={`actions-dropdown-menu ${isOpen ? 'is-open' : 'is-closed'}`.trim()}
          role="menu"
          aria-label={label}
        >
          {children}
        </div>
      </div>
    </div>
  );
};

export default DataOperationsDropdown;
