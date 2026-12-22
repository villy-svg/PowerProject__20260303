import React from 'react';

const PRIORITY_CYCLE = ['Low', 'Medium', 'High', 'Urgent'];

const PRIORITY_TONE_CLASS = {
  Urgent: 'magic-priority--danger',
  High: 'magic-priority--warning',
  Medium: 'magic-priority--neutral',
  Low: 'magic-priority--success',
};

/**
 * MagicTaskPreview
 * Presentational live-preview card rendered beneath the Magic Task input.
 * Displays parsed title, removable/editable chips, ambiguity resolvers,
 * multi-hub fan-out summary, and Create / Full Form actions.
 */
const MagicTaskPreview = ({
  draft,
  activeVertical,
  allHubs = [],
  allEmployees = [],
  isSubmitting = false,
  errorMessage = '',
  onCyclePriority,
  onRemoveAssignee,
  onRemoveHub,
  onRemoveFunction,
  onResolveMention,
  onOpenFullForm,
  secondaryActionLabel = 'Full Form',
  onSubmit,
}) => {
  if (!draft?.hasContent) return null;

  const isEscalation = activeVertical === 'escalation_tasks';
  const showFanOut = !isEscalation && draft.isMultiHub && draft.orchestrationPreview.length > 0;
  const priorityTone = PRIORITY_TONE_CLASS[draft.priority] || PRIORITY_TONE_CLASS.Medium;

  const submitLabel = isSubmitting
    ? 'Creating...'
    : isEscalation
      ? 'Submit Request'
      : draft.isMultiHub
        ? `Create Batch (${draft.hubIds.length})`
        : 'Create Task';

  const getHubCode = (hubId) => {
    const hub = allHubs.find((h) => h.id === hubId) || draft.hubs.find((h) => h.id === hubId);
    return hub?.hub_code || hub?.name || 'HUB';
  };

  const getEmployeeName = (empId) => {
    if (!empId) return 'Unassigned';
    const emp = allEmployees.find((e) => e.id === empId) || draft.assignees.find((a) => a.id === empId);
    return emp?.full_name || 'Assignee';
  };

  return (
    <div className="magic-preview-card" role="region" aria-label="Task preview">
      {/* Row 1: Title + Priority */}
      <div className="magic-preview-header">
        <div className="magic-preview-title-wrap">
          <span className="magic-preview-kicker">Preview</span>
          {draft.title ? (
            <p className="magic-preview-title">{draft.title}</p>
          ) : (
            <p className="magic-preview-title magic-preview-title--empty">
              Add a short task description...
            </p>
          )}
        </div>

        {!isEscalation && (
          <button
            type="button"
            className={`magic-priority-chip ${priorityTone}`}
            onClick={() => {
              const idx = PRIORITY_CYCLE.indexOf(draft.priority);
              const next = PRIORITY_CYCLE[(idx + 1) % PRIORITY_CYCLE.length];
              onCyclePriority(next);
            }}
            title="Click to cycle priority"
          >
            {draft.priority}
          </button>
        )}
      </div>

      {/* Row 2: Metadata Chips */}
      <div className="magic-preview-chips">
        {draft.assignees.map((emp) => (
          <span key={emp.id} className="magic-meta-chip">
            <span className="magic-meta-chip__prefix">@</span>
            <span className="magic-meta-chip__label">{emp.full_name}</span>
            <button
              type="button"
              className="magic-meta-chip__remove"
              onClick={() => onRemoveAssignee(emp.id)}
              aria-label={`Remove assignee ${emp.full_name}`}
            >
              ×
            </button>
          </span>
        ))}

        {draft.hubs.map((hub) => (
          <span key={hub.id} className="magic-meta-chip">
            <span className="magic-meta-chip__prefix">HUB</span>
            <span className="magic-meta-chip__label">{hub.hub_code || hub.name}</span>
            <button
              type="button"
              className="magic-meta-chip__remove"
              onClick={() => onRemoveHub(hub.id)}
              aria-label={`Remove hub ${hub.hub_code || hub.name}`}
            >
              ×
            </button>
          </span>
        ))}

        {Boolean(draft.city) && (
          <span className="magic-meta-chip magic-meta-chip--readonly">
            <span className="magic-meta-chip__prefix">CITY</span>
            <span className="magic-meta-chip__label">{draft.city}</span>
          </span>
        )}

        {Boolean(draft.functionName) && (
          <span className="magic-meta-chip">
            <span className="magic-meta-chip__prefix">FN</span>
            <span className="magic-meta-chip__label">{draft.functionName}</span>
            <button
              type="button"
              className="magic-meta-chip__remove"
              onClick={onRemoveFunction}
              aria-label={`Remove function ${draft.functionName}`}
            >
              ×
            </button>
          </span>
        )}

        {draft.assignees.length === 0 && draft.hubs.length === 0 && !draft.functionName && (
          <span className="magic-preview-hint">
            Tip: tag people with @name, hubs by code (e.g. KIA, TSR), or priority (!high)
          </span>
        )}
      </div>

      {/* Row 3: Ambiguous @mention disambiguation */}
      {draft.ambiguousMentions.length > 0 && (
        <div className="magic-disambiguation-box" role="alert">
          {draft.ambiguousMentions.map((item) => (
            <div key={item.query} className="magic-disambiguation-row">
              <span className="magic-disambiguation-label">
                Multiple matches for {item.rawToken}:
              </span>
              <div className="magic-disambiguation-options">
                {item.candidates.map((cand) => (
                  <button
                    key={cand.id}
                    type="button"
                    className="magic-disambiguation-btn"
                    onClick={() => onResolveMention(item.query, cand.id)}
                  >
                    {cand.full_name}
                    {cand.emp_code ? ` (${cand.emp_code})` : ''}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Row 4: Unresolved mention notice */}
      {draft.unresolvedMentions.length > 0 && (
        <div className="magic-notice-row">
          No assignable employee found for: {draft.unresolvedMentions.join(', ')}
        </div>
      )}

      {/* Row 5: Mixed-city warning */}
      {draft.hasMixedCities && (
        <div className="magic-notice-row">
          Hubs span multiple cities — umbrella parent will use {draft.city}. Use Full Form to customize.
        </div>
      )}

      {/* Row 6: Multi-Hub Fan-Out Summary */}
      {showFanOut && (
        <div className="magic-fanout-bar">
          <span className="magic-fanout-kicker">Multi-Hub Batch</span>
          <span className="magic-fanout-summary">
            1 parent (MULTI) + {draft.orchestrationPreview.length} hub tasks:{' '}
            {draft.orchestrationPreview
              .map((m) => {
                const assigneeId = Array.isArray(m.assigned_to) ? m.assigned_to[0] : m.assigned_to;
                return `${getHubCode(m.hub_id)} → ${getEmployeeName(assigneeId)}`;
              })
              .join(' · ')}
          </span>
        </div>
      )}

      {/* Error Message */}
      {Boolean(errorMessage) && (
        <div className="magic-error-row" role="alert">
          {errorMessage}
        </div>
      )}

      {/* Footer Actions */}
      <div className="magic-preview-actions">
        <button
          type="button"
          className="halo-button magic-secondary-btn"
          onClick={onOpenFullForm}
          disabled={isSubmitting}
        >
          {secondaryActionLabel}
        </button>
        <button
          type="button"
          className="halo-button magic-submit-btn"
          onClick={onSubmit}
          disabled={!draft.canSubmit || isSubmitting}
        >
          {submitLabel}
        </button>
      </div>
    </div>
  );
};

export default MagicTaskPreview;
