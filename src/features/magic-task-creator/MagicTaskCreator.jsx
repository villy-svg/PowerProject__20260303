import React, { useState, useMemo, useRef, useCallback } from 'react';
import {
  parseMagicTaskInput,
  matchAssigneeQuery,
  getMentionQueryAtCursor,
  insertMentionAtCursor,
  buildMagicTaskPayload,
} from './parseMagicTaskInput';
import { useMagicTaskCatalog } from './useMagicTaskCatalog';
import { magicTaskCatalogService } from './magicTaskCatalogService';
import MagicTaskPreview from './MagicTaskPreview';
import './MagicTaskCreator.css';

const INITIAL_OVERRIDES = {
  priority: null,
  functionName: undefined,
  removedAssigneeIds: [],
  removedHubIds: [],
  resolvedMentions: {},
};

/**
 * MagicTaskCreator
 * Low-weight, client-side natural-language task creator with live preview.
 *
 * Variants:
 *  - "desktop-bar": Inline command bar mounted below MasterPageHeader on desktop Hub boards.
 *  - "mobile-tray": Compact quick-create input mounted inside MobileHeader's Quick Actions sub-tray
 *                   directly above the Create button ("Or just type here for magic...").
 */
const MagicTaskCreator = ({
  variant = 'desktop-bar',
  activeVertical,
  onCreateTask,
  onOpenFullForm,
  onAfterAction,
  disabled = false,
}) => {
  const [rawText, setRawText] = useState('');
  const [cursorPos, setCursorPos] = useState(0);
  const [overrides, setOverrides] = useState(INITIAL_OVERRIDES);
  const [activeMentionIndex, setActiveMentionIndex] = useState(0);
  const [dismissedMentionStart, setDismissedMentionStart] = useState(null);
  const [hasInteracted, setHasInteracted] = useState(variant === 'mobile-tray');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const inputRef = useRef(null);

  // Lazy-load catalog once the user focuses/types (or immediately in mobile-tray since user just tapped +Add)
  const { assignees, hubs, functions, registerMultiHub } = useMagicTaskCatalog(hasInteracted);

  // Escalation board restricts manual tagging to managers/seniors (seniority_level >= 3),
  // matching HubTaskForm and HubTaskMobileComposer.
  const assignableEmployees = useMemo(
    () =>
      activeVertical === 'escalation_tasks'
        ? assignees.filter((emp) => (emp.seniority_level || 0) >= 3)
        : assignees,
    [activeVertical, assignees]
  );

  const catalog = useMemo(
    () => ({ assignees: assignableEmployees, hubs, functions }),
    [assignableEmployees, hubs, functions]
  );

  const draft = useMemo(
    () => parseMagicTaskInput(rawText, catalog, overrides),
    [rawText, catalog, overrides]
  );

  // Active @mention autocomplete state
  const activeMention = useMemo(
    () => getMentionQueryAtCursor(rawText, cursorPos),
    [rawText, cursorPos]
  );

  const mentionSuggestions = useMemo(() => {
    if (!activeMention || dismissedMentionStart === activeMention.start) return [];
    if (!activeMention.query) return assignableEmployees.slice(0, 6);
    return matchAssigneeQuery(activeMention.query, assignableEmployees).slice(0, 6);
  }, [activeMention, dismissedMentionStart, assignableEmployees]);

  const resetDraft = useCallback(() => {
    setRawText('');
    setCursorPos(0);
    setOverrides(INITIAL_OVERRIDES);
    setActiveMentionIndex(0);
    setDismissedMentionStart(null);
    setErrorMessage('');
  }, []);

  const handleSelectMention = useCallback(
    (employee) => {
      if (!activeMention || !employee) return;
      const { text: nextText, nextCursor } = insertMentionAtCursor(rawText, activeMention, employee);
      setRawText(nextText);
      setCursorPos(nextCursor);
      setActiveMentionIndex(0);
      setErrorMessage('');

      // Restore focus & caret position after mention insertion
      requestAnimationFrame(() => {
        if (inputRef.current) {
          inputRef.current.focus();
          inputRef.current.setSelectionRange(nextCursor, nextCursor);
        }
      });
    },
    [activeMention, rawText]
  );

  const handleInputChange = (e) => {
    if (!hasInteracted) setHasInteracted(true);
    const val = e.target.value;
    setRawText(val);
    setCursorPos(e.target.selectionStart ?? val.length);
    setActiveMentionIndex(0);
    setDismissedMentionStart(null);
    setErrorMessage('');
    if (!val.trim()) {
      setOverrides(INITIAL_OVERRIDES);
    }
  };

  const handleSelectionSync = (e) => {
    setCursorPos(e.target.selectionStart ?? rawText.length);
  };

  const handleSubmit = useCallback(async () => {
    if (!draft.canSubmit || isSubmitting || disabled) return;
    setIsSubmitting(true);
    setErrorMessage('');
    try {
      let multiHub = null;
      if (draft.isMultiHub && draft.city) {
        multiHub = await magicTaskCatalogService.ensureMultiHubForCity(draft.city, hubs);
        if (multiHub) registerMultiHub(multiHub);
      }

      const payload = buildMagicTaskPayload(draft, {
        activeVertical,
        allHubs: hubs,
        allEmployees: assignees,
        multiHub,
      });

      await onCreateTask(payload);
      resetDraft();
      if (onAfterAction) onAfterAction();
    } catch (err) {
      console.error('[MagicTaskCreator] Failed to create task:', err);
      setErrorMessage(err?.message || 'Failed to create task. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }, [
    draft,
    isSubmitting,
    disabled,
    hubs,
    registerMultiHub,
    activeVertical,
    assignees,
    onCreateTask,
    resetDraft,
    onAfterAction,
  ]);

  const handleOpenFullForm = useCallback(() => {
    if (!onOpenFullForm) return;
    onOpenFullForm({
      text: draft.title || draft.rawText.trim(),
      priority: draft.priority || 'Medium',
      assigned_to: draft.assigneeIds || [],
      hub_ids: draft.hubIds || [],
      hub_id: draft.hubIds?.[0] || null,
      city: draft.city || '',
      function: draft.functionName || '',
    });
    resetDraft();
    if (onAfterAction) onAfterAction();
  }, [draft, onOpenFullForm, resetDraft, onAfterAction]);

  const handleKeyDown = (e) => {
    if (mentionSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveMentionIndex((prev) => (prev + 1) % mentionSuggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveMentionIndex((prev) => (prev - 1 + mentionSuggestions.length) % mentionSuggestions.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = mentionSuggestions[activeMentionIndex] || mentionSuggestions[0];
        if (chosen) handleSelectMention(chosen);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDismissedMentionStart(activeMention?.start ?? null);
        return;
      }
    }

    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || !e.shiftKey)) {
      e.preventDefault();
      if (draft.canSubmit) {
        handleSubmit();
      }
    } else if (e.key === 'Escape' && rawText) {
      e.preventDefault();
      resetDraft();
    }
  };

  const placeholder =
    variant === 'mobile-tray'
      ? 'Or just type here for magic...'
      : 'Magic create — try: @raju get water cleaning done in KIA, TSR hubs !high';

  return (
    <section
      className={`magic-task-creator magic-task-creator--${variant}`}
      aria-label="Magic Task Creator"
    >
      <div className="magic-input-shell">
        <span className="magic-input-spark" aria-hidden="true">✦</span>
        <input
          ref={inputRef}
          type="text"
          className="magic-input-field"
          value={rawText}
          onFocus={() => setHasInteracted(true)}
          onChange={handleInputChange}
          onClick={handleSelectionSync}
          onKeyUp={handleSelectionSync}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          aria-label="Magic task input"
          disabled={disabled || isSubmitting}
          autoComplete="off"
          enterKeyHint="done"
        />
        {Boolean(rawText) && (
          <button
            type="button"
            className="magic-input-clear-btn"
            onClick={resetDraft}
            aria-label="Clear magic input"
            disabled={isSubmitting}
          >
            ✕
          </button>
        )}
      </div>

      {variant === 'mobile-tray' && !draft.hasContent && (
        <p className="magic-mobile-helper">
          Example: @raju get water cleaning done in KIA, TSR hubs
        </p>
      )}

      {/* @mention Autocomplete Popover */}
      {mentionSuggestions.length > 0 && (
        <div className="magic-mention-popover" role="listbox" aria-label="Employee suggestions">
          {mentionSuggestions.map((emp, idx) => (
            <button
              key={emp.id}
              type="button"
              role="option"
              aria-selected={idx === activeMentionIndex}
              className={`magic-mention-option ${idx === activeMentionIndex ? 'is-active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                handleSelectMention(emp);
              }}
            >
              <span className="magic-mention-option__name">{emp.full_name}</span>
              {Boolean(emp.emp_code) && (
                <span className="magic-mention-option__code">{emp.emp_code}</span>
              )}
            </button>
          ))}
        </div>
      )}

      {/* Live Preview Card */}
      <MagicTaskPreview
        draft={draft}
        activeVertical={activeVertical}
        allHubs={hubs}
        allEmployees={assignees}
        isSubmitting={isSubmitting}
        errorMessage={errorMessage}
        onCyclePriority={(nextPriority) =>
          setOverrides((prev) => ({ ...prev, priority: nextPriority }))
        }
        onRemoveAssignee={(id) =>
          setOverrides((prev) => ({
            ...prev,
            removedAssigneeIds: [...prev.removedAssigneeIds, id],
          }))
        }
        onRemoveHub={(id) =>
          setOverrides((prev) => ({
            ...prev,
            removedHubIds: [...prev.removedHubIds, id],
          }))
        }
        onRemoveFunction={() =>
          setOverrides((prev) => ({ ...prev, functionName: '' }))
        }
        onResolveMention={(queryKey, empId) =>
          setOverrides((prev) => ({
            ...prev,
            resolvedMentions: {
              ...prev.resolvedMentions,
              [queryKey.toLowerCase()]: empId,
            },
          }))
        }
        onOpenFullForm={handleOpenFullForm}
        secondaryActionLabel={variant === 'mobile-tray' ? 'Fill Form' : 'Full Form'}
        onSubmit={handleSubmit}
      />
    </section>
  );
};

export default MagicTaskCreator;
