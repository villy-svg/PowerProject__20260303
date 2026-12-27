import React, { useEffect, useRef } from 'react';
import BottomSheet from './BottomSheet';
import { IconSearch, IconX } from './Icons';

/**
 * MobileFilterSheet
 *
 * Standardized mobile bottom sheet for board Filters and/or Search (modeled after
 * MobileProfileSheet). Reuses BottomSheet for portal, swipe-down, Escape, and
 * Android back-button dismissal.
 *
 * Supports three modes seamlessly:
 *  - Filters only: children rendered in scrollable sheet body
 *  - Search & Filters: search input pinned at top of sheet above children
 *  - Search only (no children): compact bottom search bar with auto-focus + Done
 */
const MobileFilterSheet = ({
  isOpen = false,
  onClose,
  title = 'Filters',
  search = null,
  autoFocusSearch = false,
  children,
}) => {
  const inputRef = useRef(null);
  const isSearchOnly = Boolean(search) && !children;

  useEffect(() => {
    if (!isOpen || !search || !(autoFocusSearch || isSearchOnly)) return undefined;
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
    return () => clearTimeout(timer);
  }, [isOpen, search, autoFocusSearch, isSearchOnly]);

  if (!isOpen) return null;

  const searchValue = search?.value ?? '';
  const handleSearchChange = search?.onChange;

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel={title}
      className={`sys-filter-sheet ${isSearchOnly ? 'sys-filter-sheet--search-only' : ''}`.trim()}
    >
      <div className="sys-filter-sheet__head">
        <span className="sys-filter-sheet__title">{title}</span>
        <button
          type="button"
          className="sys-filter-sheet__close"
          onClick={onClose}
          aria-label={`Close ${title.toLowerCase()}`}
        >
          <IconX size={18} />
        </button>
      </div>

      {search && (
        <form
          className="sys-filter-sheet__search-row"
          onSubmit={(e) => {
            e.preventDefault();
            onClose?.();
          }}
        >
          <div className="sys-filter-sheet__search-wrap">
            <IconSearch size={16} className="sys-filter-sheet__search-icon" />
            <input
              ref={inputRef}
              type="search"
              enterKeyHint="search"
              className="sys-filter-sheet__search-input"
              value={searchValue}
              onChange={(e) => handleSearchChange?.(e.target.value)}
              placeholder={search.placeholder || 'Search…'}
              aria-label={search.ariaLabel || search.placeholder || 'Search'}
            />
            {searchValue && (
              <button
                type="button"
                className="sys-filter-sheet__search-clear"
                onClick={() => {
                  handleSearchChange?.('');
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
              >
                <IconX size={15} />
              </button>
            )}
          </div>
          {isSearchOnly && (
            <button
              type="button"
              className="sys-filter-sheet__done-btn"
              onClick={onClose}
            >
              Done
            </button>
          )}
        </form>
      )}

      {children && (
        <div className="sys-filter-sheet__scroll">
          {children}
        </div>
      )}
    </BottomSheet>
  );
};

export default MobileFilterSheet;
