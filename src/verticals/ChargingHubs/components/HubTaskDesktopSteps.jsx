import React from 'react';
import AssigneeSelector from '../../../components/ui/AssigneeSelector';
import TaskHierarchySelector from '../../../components/tasks/TaskHierarchySelector';
import CustomSelect from '../../../components/ui/CustomSelect';
import AnonToggle from '../../../components/ui/AnonToggle';
import { taskUtils } from '../../../utils/taskUtils';
import HubSelector from '../HubSelector';
import HubTaskPhotoUpload from './HubTaskPhotoUpload';

/**
 * HubTaskDesktopStep1
 *
 * Presentational desktop form fields for HubTaskForm step 1.
 */
export const HubTaskDesktopStep1 = ({
  formData,
  updateField,
  initialData,
  activeVertical,
  permissions,
  currentUser,
  uniqueCities,
  filteredHubs,
  functions,
  availableTasks,
  onCityChange,
  onHubChange,
  files,
  fileInputRef,
  onFilesAdded,
  onRemoveFile,
}) => (
  <>
    <div className="form-group">
      <label htmlFor="task-summary">{activeVertical === 'escalation_tasks' ? 'Support Request Summary' : 'Task Summary'}</label>
      <div className="form-input-container">
        <input
          id="task-summary"
          name="taskText"
          type="text"
          enterKeyHint="next"
          value={formData.text}
          onChange={(e) => updateField('text', e.target.value)}
          placeholder="e.g. Inspect Station 4"
          required
          disabled={!taskUtils.canUserEditField(initialData, 'text', permissions, currentUser)}
        />
      </div>
    </div>

    {initialData?.id && (
      <div className="form-group">
        <label htmlFor="task-board-select">MOVE TO BOARD</label>
        <div className="form-input-container">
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
      </div>
    )}

    {activeVertical === 'escalation_tasks' && (
      <div className="form-group anonymity-toggle-group">
        <AnonToggle
          id="anonymity-toggle"
          label="Submit Anonymously"
          description="Your identity will be hidden on the public board."
          checked={formData.is_anonymous || false}
          onChange={(val) => updateField('is_anonymous', val)}
        />
      </div>
    )}

    <div className="form-row-grid">
      {activeVertical !== 'escalation_tasks' && (
        <div className="form-group">
          <label htmlFor="city-select">City</label>
          <div className="form-input-container">
            <CustomSelect
              id="city-select"
              value={formData.city}
              onChange={(val) => onCityChange({ target: { value: val } })}
              options={uniqueCities.map((city) => ({ label: city, value: city }))}
              placeholder="Select City..."
              disabled={!taskUtils.canUserEditField(initialData, 'city', permissions, currentUser)}
            />
          </div>
        </div>
      )}

      <div className="form-group">
        <label htmlFor="hub-selector">CHARGING HUB(S)</label>
        <div className="form-input-container">
          <HubSelector
            id="hub-selector"
            hubs={filteredHubs}
            value={formData.hub_ids}
            onChange={onHubChange}
            disabled={!taskUtils.canUserEditField(initialData, 'hub_id', permissions, currentUser)}
          />
        </div>
      </div>
    </div>

    {activeVertical === 'escalation_tasks' ? (
      <div className="form-group">
        <label htmlFor="assignee-selector">TAG MANAGER(S)</label>
        <div className="form-input-container">
          <AssigneeSelector
            id="assignee-selector"
            value={formData.assigned_to}
            onChange={(val) => updateField('assigned_to', val)}
            currentUser={currentUser}
            disabled={!taskUtils.canUserEditField(initialData, 'assigned_to', permissions, currentUser)}
            filter={(emp) => emp.seniority_level >= 3}
          />
        </div>
      </div>
    ) : (
      <div className="form-row-grid">
        <div className="form-group">
          <label htmlFor="priority-select">Priority</label>
          <div className="form-input-container">
            <CustomSelect
              id="priority-select"
              value={formData.priority}
              onChange={(val) => updateField('priority', val)}
              options={[
                { label: 'Low', value: 'Low' },
                { label: 'Medium', value: 'Medium' },
                { label: 'High', value: 'High' },
                { label: 'Urgent', value: 'Urgent' },
              ]}
              disabled={!taskUtils.canUserEditField(initialData, 'priority', permissions, currentUser)}
            />
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="assignee-selector">ASSIGNEE(S)</label>
          <div className="form-input-container">
            <AssigneeSelector
              id="assignee-selector"
              value={formData.assigned_to}
              onChange={(val) => updateField('assigned_to', val)}
              currentUser={currentUser}
              disabled={!taskUtils.canUserEditField(initialData, 'assigned_to', permissions, currentUser)}
            />
          </div>
        </div>
      </div>
    )}

    {activeVertical !== 'escalation_tasks' && (
      <div className="form-row-grid">
        <div className="form-group">
          <label htmlFor="function-select">FUNCTION</label>
          <div className="form-input-container">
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
              placeholder="Select Function..."
              disabled={!taskUtils.canUserEditField(initialData, 'function', permissions, currentUser)}
            />
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="parent-task-selector">PARENT TASK</label>
          <div className="form-input-container">
            <TaskHierarchySelector
              id="parent-task-selector"
              value={formData.parentTask}
              onChange={(val) => updateField('parentTask', val)}
              availableTasks={availableTasks}
              disabled={!taskUtils.canUserEditField(initialData, 'parentTask', permissions, currentUser)}
            />
          </div>
        </div>
      </div>
    )}

    <div className="form-group">
      <label htmlFor="detailed-description">Detailed Description</label>
      <div className="form-input-container">
        <textarea
          id="detailed-description"
          name="description"
          enterKeyHint="done"
          value={formData.description}
          onChange={(e) => updateField('description', e.target.value)}
          placeholder="Enter task details..."
          rows={4}
          disabled={!taskUtils.canUserEditField(initialData, 'description', permissions, currentUser)}
        />
      </div>
    </div>

    {!initialData?.id && (
      <HubTaskPhotoUpload
        files={files}
        fileInputRef={fileInputRef}
        onFilesAdded={onFilesAdded}
        onRemoveFile={onRemoveFile}
      />
    )}
  </>
);

/**
 * HubTaskOrchestrationStep
 *
 * Presentational step 2 (multi-hub / multi-assignee orchestration mapping).
 */
export const HubTaskOrchestrationStep = ({
  hubs,
  formData,
  orchestrationMapping,
  setOrchestrationMapping,
  currentUser,
  fanOutInfo,
}) => (
  <div className="orchestration-page fade-in">
    <div className="orchestration-header">
      <h3>Task Orchestration</h3>
      <p>Assign specific team members to each hub execution.</p>
    </div>
    <div className="orchestration-list">
      {orchestrationMapping.map((item, idx) => (
        <div key={item.hub_id || idx} className="form-group">
          <label>{hubs.find((h) => h.id === item.hub_id)?.hub_code || 'HUB'}</label>
          <div className="form-input-container orch-assignee-select">
            <AssigneeSelector
              id={`orch-assignee-${idx}`}
              isSingle={true}
              limitToIds={formData.assigned_to?.length > 0 ? formData.assigned_to : undefined}
              value={item.assigned_to}
              onChange={(val) => {
                const next = [...orchestrationMapping];
                next[idx] = { ...next[idx], assigned_to: val };
                setOrchestrationMapping(next);
              }}
              currentUser={currentUser}
            />
          </div>
        </div>
      ))}
    </div>

    {fanOutInfo.mode > 1 && (
      <div className="fanout-prediction-box anim-slide-up">
        <div className="prediction-content">
          <div className="prediction-detail">
            <p><span className="prediction-icon">⚡</span> <strong>{fanOutInfo.type} Detected:</strong></p>
            <p>This will create <strong>{fanOutInfo.totalTasks}</strong> tasks ({fanOutInfo.description})</p>
          </div>
          <p className="prediction-disclaimer">Tasks will be generated as a &quot;Batch&quot; linked to a parent task.</p>
        </div>
      </div>
    )}
  </div>
);
