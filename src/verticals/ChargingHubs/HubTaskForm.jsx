// @prod-critical
import React, { useState, useEffect, useRef } from 'react';
import SubmissionHistory from '../../components/tasks/SubmissionHistory';
import { taskUtils } from '../../utils/taskUtils';
import { useAssignees } from '../../hooks/useAssignees';
import { IconUpload } from '../../components/ui/Icons';
import { useTaskForm } from '../../hooks/useTaskForm';
import { orchestrationService } from '../../services/tasks/orchestrationService';
import { isEmployeeApprovalTask } from '../../services/employees/employeeRequestService';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import HubTaskMobileComposer from './HubTaskMobileComposer';
import MagicTaskCreator from '../../features/magic-task-creator/MagicTaskCreator';
import { useHubFormLookups } from './hooks/useHubFormLookups';
import {
  HubTaskDesktopStep1,
  HubTaskOrchestrationStep,
} from './components/HubTaskDesktopSteps';
import './HubTaskForm.css';

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_BATCH = 10;

/**
 * HubTaskForm
 * Vertical-specific form for Charging Hub & Escalation tasks.
 * Composes useTaskForm, useHubFormLookups, HubTaskMobileComposer, and HubTaskDesktopSteps.
 */
const HubTaskForm = ({
  onSubmit,
  onCancel,
  loading,
  initialData = {},
  availableTasks = [],
  permissions = {},
  currentUser = {},
  onSubmissionStatusUpdate,
  onUploadProof,
  activeVertical,
}) => {
  const { isMobile } = useLayoutShell();
  const {
    formData,
    updateField,
    updateFields,
    isDirty,
    step,
    setStep,
    orchestrationMapping,
    setOrchestrationMapping,
  } = useTaskForm(initialData);

  const isEmployeeApproval = isEmployeeApprovalTask(initialData);
  const [activeTab, setActiveTab] = useState(() =>
    initialData?.id && (isEmployeeApproval || initialData?.stageId === 'REVIEW')
      ? 'history'
      : 'details'
  );
  const [submissionCount, setSubmissionCount] = useState(0);
  const { hubs, functions } = useHubFormLookups(formData.city);
  const { assignees: allEmployees } = useAssignees(true);

  useEffect(() => {
    if (initialData?.id && (isEmployeeApprovalTask(initialData) || initialData?.stageId === 'REVIEW')) {
      setActiveTab('history');
    }
  }, [initialData?.id, initialData?.stageId, initialData?.description]);

  // Initial photo upload capability for new tasks and escalations
  const [files, setFiles] = useState([]);
  const fileInputRef = useRef(null);

  const handleFiles = (newFiles) => {
    const fileArray = Array.from(newFiles);
    const invalidFiles = fileArray.filter((f) => !ALLOWED_IMAGE_TYPES.includes(f.type));
    if (invalidFiles.length > 0) {
      alert(`Invalid file type(s) detected: ${invalidFiles.map((f) => f.name).join(', ')}. \n\nOnly JPG, PNG, and WEBP are allowed.`);
      return;
    }
    if (files.length + fileArray.length > MAX_IMAGE_BATCH) {
      alert(`Batch limit exceeded. You can only upload a maximum of ${MAX_IMAGE_BATCH} images.`);
      return;
    }
    if (fileArray.some((f) => f.size > MAX_IMAGE_BYTES)) {
      alert('One or more images exceed the 25MB limit. Please select smaller files.');
      return;
    }
    setFiles((prev) => [...prev, ...fileArray]);
  };

  const removeFile = (index) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  // Auto-save [DRAFT] strictly for NEW unsaved tasks (!initialData?.id)
  const stateRef = useRef({ formData, orchestrationMapping, isDirty, hubs, allEmployees, existingId: initialData?.id });
  const onSubmitRef = useRef(onSubmit);
  const isSubmitted = useRef(false);

  useEffect(() => {
    stateRef.current = { formData, orchestrationMapping, isDirty, hubs, allEmployees, existingId: initialData?.id };
  }, [formData, orchestrationMapping, isDirty, hubs, allEmployees, initialData?.id]);

  useEffect(() => {
    onSubmitRef.current = onSubmit;
  }, [onSubmit]);

  useEffect(() => () => {
    const {
      formData: latestData,
      orchestrationMapping: latestMapping,
      isDirty: latestDirty,
      hubs: latestHubs,
      allEmployees: latestEmployees,
      existingId,
    } = stateRef.current;

    if (!existingId && latestDirty && !isSubmitted.current && latestData.text) {
      const draftText = latestData.text.startsWith('[DRAFT]')
        ? latestData.text
        : `[DRAFT] ${latestData.text}`;
      const isMultiHub = latestData.hub_ids.length > 1;
      const multiHub = latestHubs.find((h) => h.city === latestData.city && h.name === 'MULTI');

      const leader = latestEmployees?.length > 0
        ? latestData.assigned_to
          .map((id) => latestEmployees.find((e) => e.id === id || e.employeeId === id))
          .filter(Boolean)
          .sort((a, b) => (a.seniority_level ?? 999) - (b.seniority_level ?? 999))[0]
        : null;

      const sortedAssigneeIds = [...latestData.assigned_to].sort((a, b) => {
        if (a === leader?.id || a === leader?.employeeId) return -1;
        if (b === leader?.id || b === leader?.employeeId) return 1;
        return 0;
      });

      onSubmitRef.current?.({
        ...latestData,
        text: draftText,
        assigned_to: sortedAssigneeIds,
        hub_id: isMultiHub ? (multiHub?.id || null) : (latestData.hub_ids[0] || null),
        orchestration_mapping: latestMapping,
      });
    }
  }, []);

  // Auto-deduce city for new subtasks where hub_ids are pre-set from parent
  useEffect(() => {
    if (!initialData?.id && !formData.city && formData.hub_ids?.length > 0 && hubs.length > 0) {
      const hub = hubs.find((h) => h.id === formData.hub_ids[0]);
      if (hub?.city) updateField('city', hub.city);
    }
  }, [initialData?.id, formData.city, formData.hub_ids, hubs, updateField]);

  const uniqueCities = [...new Set(hubs.map((h) => h.city))].filter(Boolean).sort();
  const filteredHubs = formData.city ? hubs.filter((h) => h.city === formData.city) : hubs;

  const handleCityChange = (e) => {
    updateFields({ city: e.target.value, hub_ids: [] });
  };

  const handleHubChange = (val) => {
    updateField('hub_ids', val);
    if (val.length > 0 && (!formData.city || isMobile)) {
      const selectedHub = hubs.find((h) => h.id === val[0]);
      if (selectedHub?.city) updateField('city', selectedHub.city);
    }
  };

  const handleNextStep = (e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!allEmployees || allEmployees.length === 0) {
      alert('Employee data is still loading. Please wait a moment and try again.');
      return;
    }
    const mapping = orchestrationService.calculateOrchestration(
      formData.hub_ids,
      formData.assigned_to,
      allEmployees
    );
    setOrchestrationMapping(mapping);
    setStep(2);
  };

  const handleSubmit = (e) => {
    if (e) e.preventDefault();
    isSubmitted.current = true;

    const isMultiHub = formData.hub_ids.length > 1;
    if (activeVertical !== 'escalation_tasks' && step === 1 && (formData.hub_ids.length > 1 || formData.assigned_to.length > 1)) {
      handleNextStep();
      return;
    }

    const primaryHub = hubs.find((h) => h.id === formData.hub_ids[0]);
    const multiHub = hubs.find((h) => h.city === formData.city && h.name === 'MULTI');
    if (isMultiHub && !multiHub) {
      console.warn('[HubTaskForm] MULTI hub not yet provisioned for city:', formData.city, '— umbrella parent will have null hub_id.');
    }

    // Hierarchy expansion for escalations
    let finalAssignees = [...formData.assigned_to];
    if (activeVertical === 'escalation_tasks') {
      const expandedSet = new Set(finalAssignees);
      for (const assigneeId of formData.assigned_to) {
        let currentId = assigneeId;
        while (currentId) {
          const emp = allEmployees.find((em) => em.id === currentId || em.employeeId === currentId);
          if (emp?.manager_id && !expandedSet.has(emp.manager_id)) {
            expandedSet.add(emp.manager_id);
            currentId = emp.manager_id;
          } else {
            currentId = null;
          }
        }
      }
      finalAssignees = Array.from(expandedSet);
    }

    const leader = orchestrationService.getSeniorMostAssignee(finalAssignees, allEmployees);
    const sortedAssigneeIds = finalAssignees.sort((a, b) => {
      if (a === leader?.id) return -1;
      if (b === leader?.id) return 1;
      return 0;
    });

    const finalTaskText = taskUtils.formatTaskText(formData.text, {
      assetCode: isMultiHub ? 'MULTI' : primaryHub?.hub_code,
      cityCode: primaryHub?.city,
      functionName: formData.function,
      forcePrefix: formData.hub_ids.length > 0,
    });

    onSubmit({
      ...formData,
      text: finalTaskText,
      assigned_to: sortedAssigneeIds,
      hub_id: isMultiHub ? (multiHub?.id || null) : (formData.hub_ids[0] || null),
      orchestration_mapping: orchestrationMapping,
      files,
    });
  };

  const handleCancelWithConfirm = () => {
    if (isDirty || files.length > 0) {
      if (window.confirm('You have unsaved changes. Are you sure you want to close?')) {
        onCancel();
      }
    } else {
      onCancel();
    }
  };

  const fanOutInfo = orchestrationService.predictFanOut(formData.hub_ids, formData.assigned_to);

  return (
    <form className="vertical-task-form hub-task-form" onSubmit={handleSubmit}>
      <div className="modal-content-area">
        {initialData?.id && (
          <div className="task-form-tabs">
            <button type="button" className={`task-form-tab ${activeTab === 'details' ? 'active' : ''}`} onClick={() => setActiveTab('details')}>📝 Details</button>
            <button type="button" className={`task-form-tab ${activeTab === 'history' ? 'active' : ''}`} onClick={() => setActiveTab('history')}>
              📋 History {(submissionCount > 0 || isEmployeeApproval) && <span className="tab-count">{submissionCount + (isEmployeeApproval ? 1 : 0)}</span>}
            </button>
            {onUploadProof && !isEmployeeApproval && (
              <button type="button" className="halo-button proof-btn-inline" onClick={onUploadProof} title="Upload Proof of Work">
                <IconUpload size={12} /> <span>Proof</span>
              </button>
            )}
          </div>
        )}

        {activeTab === 'details' ? (
          <div className="tab-pane fade-in">
            {step === 1 ? (
              isMobile ? (
                <HubTaskMobileComposer
                  formData={formData}
                  updateField={updateField}
                  initialData={initialData}
                  activeVertical={activeVertical}
                  permissions={permissions}
                  currentUser={currentUser}
                  allHubs={hubs}
                  functions={functions}
                  availableTasks={availableTasks}
                  handleHubChange={handleHubChange}
                  files={files}
                  handleFiles={handleFiles}
                  removeFile={removeFile}
                  fileInputRef={fileInputRef}
                />
              ) : (
                <HubTaskDesktopStep1
                  formData={formData}
                  updateField={updateField}
                  initialData={initialData}
                  activeVertical={activeVertical}
                  permissions={permissions}
                  currentUser={currentUser}
                  uniqueCities={uniqueCities}
                  filteredHubs={filteredHubs}
                  functions={functions}
                  availableTasks={availableTasks}
                  onCityChange={handleCityChange}
                  onHubChange={handleHubChange}
                  files={files}
                  fileInputRef={fileInputRef}
                  onFilesAdded={handleFiles}
                  onRemoveFile={removeFile}
                />
              )
            ) : (
              <HubTaskOrchestrationStep
                hubs={hubs}
                formData={formData}
                orchestrationMapping={orchestrationMapping}
                setOrchestrationMapping={setOrchestrationMapping}
                currentUser={currentUser}
                fanOutInfo={fanOutInfo}
              />
            )}
          </div>
        ) : (
          <div className="history-tab-content fade-in">
            <SubmissionHistory
              taskId={initialData?.id}
              task={initialData}
              permissions={permissions}
              currentUser={currentUser}
              onStatusUpdate={onSubmissionStatusUpdate}
              onCountLoad={setSubmissionCount}
            />
          </div>
        )}
      </div>

      {/* Mobile Magic Bar: directly above Create Task / Create Batch footer */}
      {isMobile && !initialData?.id && step === 1 && activeTab === 'details' && (
        <div className="hub-form-mobile-magic">
          <MagicTaskCreator
            variant="mobile-tray"
            activeVertical={activeVertical}
            onCreateTask={async (payload) => {
              const saved = await onSubmit(payload);
              if (saved === false) {
                throw new Error('Failed to create task. Please try again.');
              }
              isSubmitted.current = true;
              return saved;
            }}
            onOpenFullForm={(draftData) => {
              updateFields({
                text: draftData.text || '',
                priority: draftData.priority || 'Medium',
                assigned_to: draftData.assigned_to || [],
                hub_ids: draftData.hub_ids || [],
                city: draftData.city || '',
                function: draftData.function || '',
              });
            }}
            disabled={loading}
          />
        </div>
      )}

      {/* @stable — Locked borderless equal-size compact ALL CAPS footer (.sys-action-bar in systemButtons.css); max 1 .halo-button primary CTA */}
      <div className="form-footer sticky sys-action-bar">
        {step === 2 ? (
          <>
            <button key="back-btn" type="button" className="sys-btn-ghost u-mr-auto" onClick={() => setStep(1)}>
              ← Back
            </button>
            <button key="close-btn" type="button" className="sys-btn-ghost" onClick={handleCancelWithConfirm}>
              Close
            </button>
            <button key="save-btn" type="submit" className="halo-button save-btn" disabled={loading}>
              {loading ? 'Saving...' : (initialData?.id ? 'Save Changes' : 'Create Task')}
            </button>
          </>
        ) : activeVertical !== 'escalation_tasks' && (formData.hub_ids.length > 1 || formData.assigned_to.length > 1) ? (
          <button
            key="next-btn"
            type="button"
            className="halo-button save-btn u-ml-auto"
            onClick={handleNextStep}
            disabled={!allEmployees || allEmployees.length === 0}
          >
            Next: Orchestrate Team
          </button>
        ) : isDirty ? (
          <button key="save-btn" type="submit" className="halo-button save-btn u-ml-auto" disabled={loading}>
            {loading
              ? 'Saving...'
              : initialData?.id
                ? 'Update Task'
                : activeVertical === 'escalation_tasks'
                  ? 'Submit Request'
                  : formData.hub_ids.length > 1
                    ? 'Create Batch'
                    : 'Create Task'}
          </button>
        ) : (
          <button key="close-btn" type="button" className="sys-btn-ghost u-ml-auto" onClick={handleCancelWithConfirm}>
            Close
          </button>
        )}
      </div>
    </form>
  );
};

export default HubTaskForm;
