import React, { useState } from 'react';
import { IconSearch, IconX } from '../../../components/ui/Icons';
import '../../../components/ui/SearchBar.css';

/**
 * Shared search-input pill used across Billing directories and navigators.
 * Encapsulates focus ring styling and clear-button ergonomics.
 */
const BillingSearchInput = ({
  value = '',
  onChange,
  placeholder = 'Search...',
  ariaLabel = 'Search',
  className = '',
}) => {
  const [focused, setFocused] = useState(false);

  const wrapperClass = ['search-input-pill', className, focused ? 'pill-focused' : '']
    .filter(Boolean)
    .join(' ');

  return (
    <div className={wrapperClass}>
      <IconSearch size={14} className="pill-icon" />
      <input
        type="text"
        className="search-input"
        placeholder={placeholder}
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        autoComplete="off"
        spellCheck={false}
      />
      {value && (
        <button
          type="button"
          className="search-clear-btn"
          onClick={() => onChange?.('')}
          aria-label="Clear search"
        >
          <IconX size={12} />
        </button>
      )}
    </div>
  );
};

export default BillingSearchInput;
