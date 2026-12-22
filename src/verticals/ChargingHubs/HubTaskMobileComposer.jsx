import React, { useState } from 'react';
import HubSelector from './HubSelector';
import AssigneeSelector from '../../components/ui/AssigneeSelector';
import CustomSelect from '../../components/ui/CustomSelect';
import TaskHierarchySelector from '../../components/tasks/TaskHierarchySelector';
import AnonToggle from '../../components/ui/AnonToggle';
import { taskUtils } from '../../utils/taskUtils';
import './HubTaskMobileComposer.css';

const PRIORITY_OPTIONS = [
  { value: 'Low', label: 'Low', tone: 'success' },
  { value: 'Medium', label: 'Med', tone: 'neutral' },
  { value: 'High', label: 'High', tone: 'warning' },
  { value: 'Urgent', label: 'Urgent', tone: 'danger' },
];

/**
 * HubTaskMobileComposer
 * Phone-first "Quick Composer" presentation for Step 1 of HubTaskForm.
 * Follows Linear / Todoist / Apple Reminders ergonomics:
 *   - Clean top title + details canvas (no wall of heavy boxes)
 *   - Removes redundant City selector (auto-deduced from Hub; hubs grouped by City)
 *   - 1-tap Priority segmented bar
 *   - Compact 2x2 property chip strip opening portaled bottom-sheet pickers
 *   - Progressive disclosure ("+ More options") for Parent Task / Board move
 */
const HubTaskMobileComposer = ({
  formData,
  updateField,
  initialData = {},
  activeVertical,
  permissions = {},
  currentUser = {},
  allHubs = [],
  functions = [],
  availableTasks = [],
  handleHubChange,
  files = [],
  handleFiles,
  removeFile,
  fileInputRef,
}) => {
  const isEscalation = activeVertical === 'escalation_tasks';
  const hasSecondaryValues = Boolean(formData.parentTask || initialData?.id);
  const [showMore, setShowMore] = useState(hasSecondaryValues);

  const canEditText = taskUtils.canUserEditField(initialData, 'text', permissions, currentUser);
  const canEditDesc = taskUtils.canUserEditField(initialData, 'description', permissions, currentUser);
  const canEditHub = taskUtils.canUserEditField(initialData, 'hub_id', permissions, currentUser);
  const canEditPriority = taskUtils.canUserEditField(initialData, 'priority', permissions, currentUser);
  const canEditAssignee = taskUtils.canUserEditField(initialData, 'assigned_to', permissions, currentUser);
  const canEditFunction = taskUtils.canUserEditField(initialData, 'function', permissions, currentUser);
  const canEditParent = taskUtils.canUserEditField(initialData, 'parentTask', permissions, currentUser);

  const hasHubs = Array.isArray(formData.hub_ids) && formData.hub_ids.length > 0;
  const hasAssignees = Array.isArray(formData.assigned_to) && formData.assigned_to.length > 0;
  const hasFunction = Boolean(formData.function);

  return (
    <div className="mobile-composer">
      {/* 1. Clean Hero Title + Details Canvas */}
      <div className="mobile-composer__canvas">
        <input
          id="task-summary"
          name="taskText"
          type="text"
          className="mobile-composer__title-input"
          enterKeyHint="next"
          value={formData.text}
          onChange={(e) => updateField('text', e.target.value)}
          placeholder={isEscalation ? 'What needs attention?' : 'Task summary...'}
          aria-label={isEscalation ? 'Support Request Summary' : 'Task Summary'}
          required
          disabled={!canEditText}
        />
        <textarea
          id="detailed-description"
          name="description"
          className="mobile-composer__desc-input"
          enterKeyHint="done"
          value={formData.description}
          onChange={(e) => updateField('description', e.target.value)}
          placeholder="Add details (optional)..."
          aria-label="Detailed Description"
          rows={2}
          disabled={!canEditDesc}
        />
      </div>

      {/* 2. 1-Tap Priority Segmented Control (non-escalation tasks) */}
      {!isEscalation && (
        <div className="mobile-composer__section">
          <span className="mobile-composer__micro-label">Priority</span>
          <div className="mobile-composer__priority-bar" role="radiogroup" aria-label="Priority">
            {PRIORITY_OPTIONS.map((opt) => {
              const isActive = formData.priority === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  disabled={!canEditPriority}
                  className={`mobile-composer__priority-btn mobile-composer__priority-btn--${opt.tone} ${isActive ? 'is-active' : ''}`}
                  onClick={() => updateField('priority', opt.value)}
                >
                  <span className="mobile-composer__priority-dot" aria-hidden="true" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. Compact 2x2 Property Chips (City removed — auto-deduced from Hub) */}
      <div className="mobile-composer__chips-grid">
        <div className={`mobile-composer__chip ${hasHubs ? 'is-filled' : ''}`}>
          <span className="mobile-composer__chip-kicker">Hub</span>
          <HubSelector
            id="hub-selector"
            hubs={allHubs}
            value={formData.hub_ids}
            onChange={handleHubChange}
            disabled={!canEditHub}
            placeholder="Select Hub"
            emptyLabel="Select hub"
            groupByCity={true}
          />
        </div>

        <div className={`mobile-composer__chip ${hasAssignees ? 'is-filled' : ''}`}>
          <span className="mobile-composer__chip-kicker">
            {isEscalation ? 'Manager' : 'Assignee'}
          </span>
          <AssigneeSelector
            id="assignee-selector"
            value={formData.assigned_to}
            onChange={(val) => updateField('assigned_to', val)}
            currentUser={currentUser}
            disabled={!canEditAssignee}
            placeholder={isEscalation ? 'Tag Manager' : 'Assignee'}
            emptyLabel={isEscalation ? 'Select manager' : 'Unassigned'}
            filter={isEscalation ? (emp) => emp.seniority_level >= 3 : null}
          />
        </div>

        {!isEscalation && (
          <div className={`mobile-composer__chip ${hasFunction ? 'is-filled' : ''}`}>
            <span className="mobile-composer__chip-kicker">Function</span>
            <CustomSelect
              id="function-select"
              value={formData.function}
              onChange={(val) => updateField('function', val)}
              options={[
                { label: 'N/A (General)', value: '' },
                ...functions.map((fn) => ({
                  label: fn.function_code ? `[${fn.function_code}] ${fn.name}` : fn.name,
                  value: fn.name,
                })),
              ]}
              placeholder="Select"
              disabled={!canEditFunction}
            />
          </div>
        )}

        {!initialData?.id && (
          <button
            type="button"
            className={`mobile-composer__chip mobile-composer__chip--photo ${isEscalation ? 'mobile-composer__chip--full' : ''} ${files.length > 0 ? 'is-filled' : ''}`}
            onClick={() => fileInputRef?.current?.click()}
          >
            <span className="mobile-composer__chip-kicker">Photos</span>
            <span className="mobile-composer__photo-value">
              {files.length > 0 ? `${files.length} attached` : '+ Attach photos'}
            </span>
          </button>
        )}
      </div>

      {/* Privacy option placed at the bottom of the flow right above Submit */}
      {isEscalation && (
        <div className="mobile-composer__anon-row">
          <AnonToggle
            id="anonymity-toggle"
            label="Submit Anonymously"
            description="Hide your name on the support board."
            checked={formData.is_anonymous || false}
            onChange={(val) => updateField('is_anonymous', val)}
          />
        </div>
      )}

      {/* Hidden file input for compact Photo chip */}
      {!initialData?.id && (
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => {
            if (e.target.files?.length > 0) {
              handleFiles(e.target.files);
            }
          }}
          className="u-hidden"
        />
      )}

      {/* Compact attached photo strip (only shown when photos exist) */}
      {!initialData?.id && files.length > 0 && (
        <div className="form-file-preview-strip">
          {files.map((file, idx) => (
            <div key={idx} className="file-chip">
              <img src={URL.createObjectURL(file)} alt="Preview" />
              <span className="file-chip-name">{file.name}</span>
              <button
                type="button"
                className="file-chip-remove"
                aria-label={`Remove ${file.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  removeFile(idx);
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {/* 4. Progressive Disclosure: Secondary Options */}
      {(!isEscalation || initialData?.id) && (
        <div className="mobile-composer__more">
          <button
            type="button"
            className="mobile-composer__more-toggle"
            aria-expanded={showMore}
            onClick={() => setShowMore((prev) => !prev)}
          >
            <span>{showMore ? '− Hide more options' : '+ More options'}</span>
            {!showMore && formData.parentTask && (
              <span className="mobile-composer__more-dot" aria-hidden="true" />
            )}
          </button>

          {showMore && (
            <div className="mobile-composer__more-body">
              {!isEscalation && (
                <div className={`mobile-composer__chip mobile-composer__chip--full ${formData.parentTask ? 'is-filled' : ''}`}>
                  <span className="mobile-composer__chip-kicker">Parent Task</span>
                  <TaskHierarchySelector
                    id="parent-task-selector"
                    value={formData.parentTask}
                    onChange={(val) => updateField('parentTask', val)}
                    availableTasks={availableTasks}
                    disabled={!canEditParent}
                  />
                </div>
              )}

              {initialData?.id && (
                <div className="mobile-composer__chip mobile-composer__chip--full is-filled">
                  <span className="mobile-composer__chip-kicker">Board</span>
                  <CustomSelect
                    id="task-board-select"
                    value={formData.task_board?.[0] || 'Hubs'}
                    onChange={(val) => updateField('task_board', [val])}
                    options={[
                      { label: 'Hubs Task Board', value: 'Hubs' },
                      { label: 'Escalation Task Board', value: 'Escalations' },
                    ]}
                    disabled={!permissions?.canUpdate}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default HubTaskMobileComposer;
