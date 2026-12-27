import React, { useState } from 'react';
import { IconSearch, IconX } from './Icons';
import './SearchBar.css';

/**
 * SearchInput
 *
 * Lightweight, controlled search-input pill with focus ring, Escape-to-clear,
 * and clear button. Use this for local list/directory filtering instead of the
 * context-coupled global SearchBar.
 */
const SearchInput = ({
  value = '',
  onChange,
  placeholder = 'Search...',
  ariaLabel = 'Search',
  inputType = 'text',
  enterKeyHint,
  autoFocus = false,
  iconSize = 14,
  className = '',
}) => {
  const [focused, setFocused] = useState(false);

  const wrapperClass = ['search-input-pill', className, focused ? 'pill-focused' : '']
    .filter(Boolean)
    .join(' ');

  return (
    <div className={wrapperClass}>
      <IconSearch size={iconSize} className="pill-icon" />
      <input
        type={inputType}
        className="search-input"
        placeholder={placeholder}
        aria-label={ariaLabel}
        enterKeyHint={enterKeyHint}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.stopPropagation();
            onChange?.('');
          }
        }}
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

export default SearchInput;
