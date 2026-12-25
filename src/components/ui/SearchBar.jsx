import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useTaskBoard } from '../../app/contexts/TaskBoardContext';
import { useAuth } from '../../app/contexts/AuthContext';
import { useAppNavigation } from '../../app/contexts/AppNavigationContext';
import { hierarchyService } from '../../services/rules/hierarchyService';
import { getBoardLabelForVertical } from '../../constants/taskBoards';
import { MANAGER_SENIORITY_THRESHOLD } from '../../constants/roles';
import { resolvePriorityLabel } from '../../registry/verticalRegistry';
import {
  parseSmartSearchQuery,
  matchesTaskSmartSearch,
  matchesRecordSmartSearch,
} from '../../features/smart-search/smartSearchFilter';
import { IconSearch, IconX, IconEdit, IconArrowRight } from './Icons';
import './SearchBar.css';

/**
 * SearchBar
 *
 * Universal search bar with two operational modes:
 *
 * 1. Task Search (default)
 *    context="dashboard" → Global: searches all tasks across every vertical.
 *    context="board"     → Scoped: searches only the current board's task_board label.
 *    Sphere of Influence is enforced via hierarchyService.
 *
 * 2. Records Search (records managers)
 *    Pass `records` (array) and `recordType` ("employee"|"client"|etc.).
 *    The search runs against name/email/code fields in the record objects.
 *    No sphere filtering — records managers handle their own RBAC separately.
 *
 * Props:
 *   context    {string}  "dashboard" | "board"
 *   records    {Array}   Optional — record objects (employees, clients, etc.)
 *   recordType {string}  Optional — label for display ("Employee", "Client", etc.)
 *   onSelect   {fn}      Optional — called with the selected record when clicked
 */
const SearchBar = ({
  context = 'dashboard',
  records = null,
  recordType = 'Record',
  placeholder = '',
  scopeLabel: customScopeLabel = '',
  onSelect,
  onEdit,
  onGoTo,
  onQueryChange,
}) => {
  const [query, setQuery] = useState('');
  const [isFocused, setIsFocused] = useState(false);
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const inputRef = useRef(null);
  const containerRef = useRef(null);
  const onQueryChangeRef = useRef(onQueryChange);

  const { tasks, ensureTasksLoaded } = useTaskBoard();
  const { user } = useAuth();
  const { activeVertical, setActiveVertical } = useAppNavigation();

  const isAutoFilterMode = typeof onQueryChange === 'function';

  // Lazy-load tasks when the user focuses global task search on a non-task screen
  useEffect(() => {
    if (isFocused && !Array.isArray(records) && !isAutoFilterMode) {
      ensureTasksLoaded?.();
    }
  }, [isFocused, records, isAutoFilterMode, ensureTasksLoaded]);

  useEffect(() => {
    onQueryChangeRef.current = onQueryChange;
  });

  const [prevVertical, setPrevVertical] = useState(activeVertical);
  if (prevVertical !== activeVertical) {
    setPrevVertical(activeVertical);
    setQuery('');
    setDebouncedQuery('');
  }

  // ── Debounce ──────────────────────────────────────────────────────────────
  useEffect(() => {
    const delay = isAutoFilterMode ? 180 : 280;
    const handler = setTimeout(() => setDebouncedQuery(query.trim()), delay);
    return () => clearTimeout(handler);
  }, [query, isAutoFilterMode]);

  // ── Emit debounced query to live auto-filter consumers ────────────────────
  useEffect(() => {
    if (typeof onQueryChangeRef.current === 'function') {
      onQueryChangeRef.current(debouncedQuery);
    }
  }, [debouncedQuery]);

  // ── Close on outside click ────────────────────────────────────────────────
  useEffect(() => {
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsFocused(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // ── Detect mode ───────────────────────────────────────────────────────────
  // Treat any passed records array (even while empty/loading) as records mode
  // so record-scoped views never fall back to task search.
  const isRecordsMode = Array.isArray(records);

  const parsedQuery = useMemo(() => parseSmartSearchQuery(debouncedQuery), [debouncedQuery]);

  // ── Records search (dropdown mode) ────────────────────────────────────────
  const recordResults = useMemo(() => {
    if (isAutoFilterMode || !isRecordsMode || !parsedQuery.isActive) return [];
    return records
      .filter((rec) => matchesRecordSmartSearch(rec, parsedQuery))
      .slice(0, 12);
  }, [isAutoFilterMode, isRecordsMode, records, parsedQuery]);

  // ── Task search (Sphere-aware, dropdown mode) ─────────────────────────────
  const taskResults = useMemo(() => {
    if (isAutoFilterMode || isRecordsMode || !parsedQuery.isActive || !tasks?.length || !user) return [];

    // 1. Smart text/token match
    let candidates = tasks.filter((task) => matchesTaskSmartSearch(task, parsedQuery));

    // 2. Board scoping (board context only)
    if (context === 'board' && activeVertical) {
      const boardLabel = getBoardLabelForVertical(activeVertical);
      if (boardLabel) {
        candidates = candidates.filter(task => {
          const taskBoards = Array.isArray(task.task_board) ? task.task_board : [];
          return taskBoards.includes(boardLabel);
        });
      }
    }

    // 3. Sphere of Influence enforcement
    const isManager = Number(user.seniority ?? 100) > MANAGER_SENIORITY_THRESHOLD;
    const minimalPermissions = isManager ? { scope: 'global' } : {};

    const sphereFiltered = hierarchyService.filterTasksByHierarchy(
      user,
      candidates,
      activeVertical,
      {},
      minimalPermissions
    );

    // 4. Strip context-only (hierarchy-anchor) tasks to prevent data leakage
    return sphereFiltered.filter(t => !t.isContextOnly).slice(0, 12);
  }, [isAutoFilterMode, isRecordsMode, parsedQuery, tasks, user, context, activeVertical]);

  // ── Unified results ───────────────────────────────────────────────────────
  const searchResults = isRecordsMode ? recordResults : taskResults;

  // ── Helpers ───────────────────────────────────────────────────────────────
  const closeAndReset = () => {
    setIsFocused(false);
    setQuery('');
    setDebouncedQuery('');
  };

  const handleResultClick = (item) => {
    if (isRecordsMode) {
      onSelect?.(item);
    } else {
      if (item.verticalId) setActiveVertical(item.verticalId);
    }
    closeAndReset();
  };

  const handleEditClick = (e, item) => {
    e.stopPropagation();
    onEdit?.(item);
    closeAndReset();
  };

  const handleGoToClick = (e, item) => {
    e.stopPropagation();
    onGoTo?.(item);
    closeAndReset();
  };

  const handleClear = () => {
    setQuery('');
    setDebouncedQuery('');
    if (typeof onQueryChangeRef.current === 'function') {
      onQueryChangeRef.current('');
    }
    inputRef.current?.focus();
  };

  const showDropdown = !isAutoFilterMode && isFocused && debouncedQuery.length > 0;
  const isFilterActive = isAutoFilterMode && debouncedQuery.length > 0;
  const scopeLabel = customScopeLabel || (
    isRecordsMode
      ? `${recordType} records`
      : context === 'board' ? 'this board' : 'all boards'
  );

  const placeholderText = placeholder || (
    isRecordsMode
      ? `Search ${recordType.toLowerCase()} records…`
      : `Search tasks in ${context === 'board' ? 'this board' : 'all boards'}…`
  );

  return (
    <div
      className={`search-bar-root ${context}-ctx`}
      ref={containerRef}
      role="search"
    >
      {/* Input */}
      <div className={`search-input-pill ${isFocused ? 'pill-focused' : ''} ${isFilterActive ? 'has-active-filter' : ''}`}>
        <IconSearch size={14} className="pill-icon" />
        <input
          ref={inputRef}
          type="text"
          className="search-input"
          placeholder={placeholderText}
          value={query}
          onChange={e => setQuery(e.target.value)}
          onFocus={() => setIsFocused(true)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) {
              e.preventDefault();
              handleClear();
            }
          }}
          aria-label="Search"
          autoComplete="off"
          spellCheck={false}
        />
        {isFilterActive && (
          <span className="search-active-pill" aria-live="polite">
            Filtered
          </span>
        )}
        {query && (
          <button
            type="button"
            className="search-clear-btn"
            onClick={handleClear}
            tabIndex={-1}
            aria-label="Clear search"
          >
            <IconX size={12} />
          </button>
        )}
      </div>

      {/* Active smart-filter token chips (shown when @, !, #, or key:value tokens are active) */}
      {isFilterActive && parsedQuery.chips.length > 0 && (
        <div className="search-token-strip" aria-label="Active search filters">
          {parsedQuery.chips.map((chip, idx) => (
            <span key={`${chip.type}-${chip.label}-${idx}`} className={`search-token-chip search-token-chip--${chip.type}`}>
              {chip.label}
            </span>
          ))}
        </div>
      )}

      {/* Dropdown */}
      {showDropdown && (
        <div className="search-dropdown" role="listbox">
          {searchResults.length > 0 ? (
            <>
              <div className="search-dropdown-header">
                {searchResults.length} result{searchResults.length !== 1 ? 's' : ''} in {scopeLabel}
              </div>
              <ul className="search-results-list">
                {searchResults.map((item, idx) => (
                  isRecordsMode
                    ? <RecordResult key={item.id || idx} rec={item} query={debouncedQuery} onClick={() => handleResultClick(item)} onEdit={onEdit ? (e) => handleEditClick(e, item) : null} onGoTo={onGoTo ? (e) => handleGoToClick(e, item) : null} />
                    : <TaskResult  key={item.id}      task={item} query={debouncedQuery} onClick={() => handleResultClick(item)} />
                ))}
              </ul>
            </>
          ) : (
            <div className="search-no-results">
              No {customScopeLabel ? `matches in ${customScopeLabel}` : (isRecordsMode ? `${recordType.toLowerCase()} records` : 'tasks')} found
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/* ── Task result row ─────────────────────────────────────────────────────── */
function TaskResult({ task, query, onClick }) {
  return (
    <li className="search-result-item" role="option" onClick={onClick}>
      <span className="result-text">{highlightMatch(task.text, query)}</span>
      <div className="result-badges">
        {task.stageId && (
          <span className={`result-badge ${stageClass(task.stageId)}`}>
            {stageLabel(task.stageId)}
          </span>
        )}
        {task.priority && (
          <span className={`result-badge ${priorityClass(task.priority)}`}>
            {resolvePriorityLabel(task.priority, task.verticalId)}
          </span>
        )}
      </div>
    </li>
  );
}

/* ── Record result row ───────────────────────────────────────────────────── */
function RecordResult({ rec, query, onClick, onEdit, onGoTo }) {
  // Derive a display name from whichever field exists (supports tutorials via title/description/category)
  const primaryName = rec.full_name || rec.name || rec.title || rec.company_name || '—';
  const secondaryText = rec.email || rec.emp_code || rec.badge_id || rec.phone || rec.description || '';
  const metaText = rec.role_code || rec.dept_code || rec.hub_code || rec.category || rec.status || '';

  return (
    <li className="search-result-item" role="option" onClick={onClick}>
      {onGoTo && (
        <button
          type="button"
          className="search-result-goto-btn"
          onClick={onGoTo}
          title="Go to Card"
          aria-label="Go to Card"
        >
          <IconArrowRight size={14} />
        </button>
      )}
      <div className="result-record-col">
        <span className="result-text">{highlightMatch(primaryName, query)}</span>
        {secondaryText && (
          <span className="result-sub">{highlightMatch(secondaryText, query)}</span>
        )}
      </div>
      {(metaText || onEdit) && (
        <div className="result-badges">
          {metaText && <span className="result-badge">{metaText}</span>}
          {onEdit && (
            <button
              type="button"
              className="search-result-edit-btn"
              onClick={onEdit}
              title="Edit Record"
              aria-label="Edit Record"
            >
              <IconEdit size={14} />
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/* ── Utility helpers ─────────────────────────────────────────────────────── */
function highlightMatch(text = '', query = '') {
  if (!query) return text;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="search-highlight">{text.slice(idx, idx + query.length)}</mark>
      {text.slice(idx + query.length)}
    </>
  );
}

function stageLabel(stageId) {
  return (stageId || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}

function stageClass(stageId) {
  return {
    COMPLETED:    'stage-completed',
    IN_PROGRESS:  'stage-in-progress',
    REVIEW:       'stage-review',
    BACKLOG:      'stage-backlog',
    DEPRIORITIZED:'stage-deprioritized',
  }[stageId] || 'stage-default';
}

function priorityClass(priority) {
  return { Urgent: 'pri-urgent', High: 'pri-high', Medium: 'pri-medium', Low: 'pri-low' }[priority] || '';
}

export default SearchBar;
