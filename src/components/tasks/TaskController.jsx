// @prod-critical
import React, { useState, useCallback } from 'react';
import { STAGE_LIST } from '../../constants/stages';
import { taskUtils } from '../../utils/taskUtils';
import TaskListView from './TaskListView';
import TaskKanbanView from './TaskKanbanView';
import WorkspaceModals from '../modals/WorkspaceModals';
import { TaskCSVDownload, TaskCSVImport } from '../../verticals/ChargingHubs';
import MasterPageHeader from '../layout/MasterPageHeader';
import TaskTreeView from './TaskTreeView';
import { useTaskController } from '../../features/task-board/hooks/useTaskController';
import { updateSubmissionStatus } from '../../services/tasks/submissionService';
import BulkActionBar from '../ui/BulkActionBar';
import './TaskController.css';
import AdminActionButton from '../ui/AdminActionButton';
import { taskService } from '../../services/tasks/taskService';
import { HUB_VIEWS, resolveAddButtonLabel } from '../../registry/verticalRegistry';
import { useIsMobile } from '../../hooks/useIsMobile';
import RBACManageButton from '../ui/RBACManageButton';
import { REMARK_COLUMNS, REMARKS_VERTICAL_ID, normalizeRemarkGrade } from '../../verticals/Employees/remarksBoard';
import { useEmployeeStatusMap } from '../../verticals/Employees/useEmployeeStatusMap';
import { BoardViewToggle, BoardFilterPill, BoardFilterGroup, DataOperationsDropdown } from '../ui/board-menu';
import MagicTaskCreator from '../../features/magic-task-creator/MagicTaskCreator';



/**
 * TaskController Component
 * Functional engine of the workspace.
 * Now refactored to use useTaskController hook for business logic.
 */
const TaskController = (props) => {
  const {
    activeVertical,
    tasks,
    refreshTasks,
    TaskFormComponent,
    TaskTileComponent,
    label,
    permissions,
    rootVerticalId,
    verticals,
    boardLabel,
    user,
    isSubSidebarOpen,
    setIsSubSidebarOpen,
    onShowBottomNav,
    SidebarComponent,
    handleFilterChange,
    resetFilters,
    onBatchFilter,
    filters,
    setActiveVertical,
  } = props;

  const controller = useTaskController(props);

  const {
    isModalOpen, setIsModalOpen,
    editingTask, setEditingTask,
    saving,
    viewMode, setViewMode,
    showDeprioritized, setShowDeprioritized,
    drillDownId, setDrillDownId,
    drillPath,
    showReworkOnly, setShowReworkOnly,
    showMyTasksOnly, setShowMyTasksOnly,
    setSearchQuery,
    selectedTaskIds,
    clearSelection,
    toggleTaskSelection,
    sameStage, commonStageId,
    confirmDialog, setConfirmDialog,
    mergeTaskCluster, setMergeTaskCluster,
    hierarchyFilteredTasks,
    filteredTasks,
    canUserCreate, canUserUpdate, canUserDelete, canManageHierarchy, canAddSubtask,
    handleBulkAction,

    handleUIMoveTask,
    handleInternalDelete,
    handleMoveToParent,
    handleSaveTask,
    handleQuickCreateTask,
    updateTaskStage,
    executeMerge,
    handleClearBoard,
    openAddModal, openEditModal, handleAddSubtask, handleCloneTask,
    toggleStageSelection,
    canEditTask, canCloneTask
  } = controller;



  // ─── Proof of Work Submission Modal State ────────────────────────────
  const [submissionTask, setSubmissionTask] = useState(null);
  const openSubmissionModal = (task) => setSubmissionTask(task);
  const closeSubmissionModal = () => setSubmissionTask(null);

  // ─── Proof of Work Approve / Reject State ────────────────────────────
  const [rejectionModalState, setRejectionModalState] = useState({ isOpen: false, taskId: null, submissionId: null, taskText: '' });

  // ─── Tray Visibility (synced FROM MasterPageHeader's scroll hook) ──────
  // We intentionally do NOT call useScrollDirection here. MasterPageHeader
  // owns the single authoritative instance and notifies us via the callback.
  const [isTrayVisible, setIsTrayVisible] = useState(true);
  const handleTrayVisibilityChange = useCallback((visible) => {
    setIsTrayVisible(visible);
    if (props.onTrayVisibilityChange) {
      props.onTrayVisibilityChange(visible);
    }
  }, [props.onTrayVisibilityChange]);

  // ─── Viewport Detection (guards component structures to mobile/tablet only) ────
  const { isDesktop } = useIsMobile();

  // ─── Header Menu State ───────────────────────────────────────────
  const [isHeaderMenuOpen, setIsHeaderMenuOpen] = useState(false);

  // ─── Compact Tiles Expansion State (For Touch Devices) ──────────
  const [expandedTaskId, setExpandedTaskId] = useState(null);

  // ─── Actions Dropdown Menu State (Export, Import, Template, Repair) ─────
  const [isActionsDropdownOpen, setIsActionsDropdownOpen] = useState(false);

  // ─── Group By Hubs Toggle (Hub board only; persists across kanban/list switches) ─
  const [groupByHubs, setGroupByHubs] = useState(false);

  // ─── Wrapped setViewMode: resets groupByHubs when switching to tree ──────────
  const handleSetViewMode = (mode) => {
    if (mode === 'tree') setGroupByHubs(false);
    setViewMode(mode);
  };

  // ─── Remarks Manager: kanban columns = remark grade, grouped by employee ─────
  const isRemarksBoard = activeVertical === REMARKS_VERTICAL_ID;
  const isHubBoard = activeVertical === verticals?.CHARGING_HUBS?.id || HUB_VIEWS.includes(activeVertical);
  const isMagicCreateEnabled = Boolean(
    canUserCreate && isHubBoard && !isRemarksBoard && !String(activeVertical || '').includes('daily')
  );
  const openAddModalWithDraft = useCallback((draftData) => {
    setEditingTask(draftData || null);
    setIsModalOpen(true);
  }, [setEditingTask, setIsModalOpen]);
  const employeeStatusMap = useEmployeeStatusMap(isRemarksBoard);
  const withGradeStage = (list) => (list || []).map(t => ({ ...t, stageId: normalizeRemarkGrade(t.priority) }));
  const handleGradeChange = (taskId, grade) => {
    const original = (tasks || []).find(t => t.id === taskId);
    if (!original || original.isContextOnly) return;
    if (taskUtils.isAssignedRemarkLocked(original, permissions, user)) {
      alert('Only an Admin can change a remark assigned to you.');
      return;
    }
    if (!taskUtils.canUserMoveTask(original, grade, permissions, user)) {
      alert('You do not have permission to change the grade of this remark.');
      return;
    }
    props.updateTask?.({ ...original, priority: grade });
  };

  // ─── Mobile Fallback ──────────────────────────────────────────────
  const actualViewMode = !isDesktop ? 'kanban' : viewMode;

  const handleApproveSubmission = async (taskId, submissionId) => {
    try {
      await updateSubmissionStatus(submissionId, 'approved');
      if (updateTaskStage) {
        await updateTaskStage(taskId, 'COMPLETED');
      } else if (props.refreshTasks) {
        await props.refreshTasks(false);
      }
    } catch (err) {
      alert(`Approval failed: ${err.message}`);
    }
  };

  const handleRejectClick = (taskOrId, submissionIdArg, taskTextArg) => {
    if (taskOrId && typeof taskOrId === 'object') {
      if (!taskOrId.latestSubmission) return;
      setRejectionModalState({ isOpen: true, taskId: taskOrId.id, submissionId: taskOrId.latestSubmission.id, taskText: taskOrId.text });
    } else if (taskOrId && submissionIdArg) {
      setRejectionModalState({ isOpen: true, taskId: taskOrId, submissionId: submissionIdArg, taskText: taskTextArg || '' });
    }
  };

  const submitRejection = async (reason) => {
    try {
      const targetTaskId = rejectionModalState.taskId;
      await updateSubmissionStatus(rejectionModalState.submissionId, 'rejected', reason);
      setRejectionModalState({ isOpen: false, taskId: null, submissionId: null, taskText: '' });
      if (updateTaskStage && targetTaskId) {
        await updateTaskStage(targetTaskId, 'IN_PROGRESS');
      } else if (props.refreshTasks) {
        await props.refreshTasks(false);
      }
    } catch (err) {
      alert(`Rejection failed: ${err.message}`);
    }
  };

  const featureId = activeVertical ? 
    (activeVertical === verticals?.CHARGING_HUBS?.id ? 'canAccessHubTasks' : 
    `canAccess${activeVertical.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('')}`) : null;

  return (
    <div className="task-controller" data-board={activeVertical || 'default'}>
      <MasterPageHeader
        title={boardLabel || `${(label === 'Hubs' || label === 'Hub' || label === 'Hubs List') ? 'Hub Task Board' : (label === 'Clients' || label === 'Client') ? 'Client Task Board' : label === 'Daily Task Board' ? 'Daily Task Board' : (label || 'Hub') + ' Task Board'}`}
        description="Unified workspace for overseeing charging hub maintenance, infrastructure upgrades, and operational tasks."
        isMenuOpen={isHeaderMenuOpen}
        setIsMenuOpen={setIsHeaderMenuOpen}
        hideMenuClose={label?.includes('Hub')}
        isSidebarOpen={props.isMainSidebarOpen}
        SidebarComponent={SidebarComponent}
        onFilterChange={handleFilterChange}
        onReset={resetFilters}
        onBatchFilter={onBatchFilter}
        filters={filters}
        tasks={tasks}
        setActiveVertical={setActiveVertical}
        activeVertical={activeVertical}
        permissions={permissions}
        user={user}
        verticals={verticals}
        onSearchQueryChange={setSearchQuery}
        searchPlaceholder={
          isRemarksBoard
            ? 'Filter remarks… (try @name or grade)'
            : isHubBoard
              ? 'Filter tasks… (try @raju KIA !high)'
              : 'Filter tasks…'
        }
        rightActions={
          <>
            {canUserCreate && !activeVertical.includes('daily') && (
              <button
                className="halo-button master-action-btn"
                onClick={openAddModal}
              >
                + {resolveAddButtonLabel(activeVertical)}
              </button>
            )}
            <RBACManageButton
              user={user}
              verticalId={(rootVerticalId || '').toLowerCase() || (activeVertical || '').toLowerCase()}
              featureId={featureId}
              label={boardLabel || label || 'Board'}
            />
          </>
        }
        isSubSidebarOpen={isSubSidebarOpen}
        onSidebarToggle={(val) => setIsSubSidebarOpen(typeof val === 'boolean' ? val : !isSubSidebarOpen)}
        canAdd={canUserCreate && !activeVertical.includes('daily')}
        addLabel={resolveAddButtonLabel(activeVertical)}
        onAddClick={openAddModal}
        isTaskModalOpen={isModalOpen}
        onShowBottomNav={onShowBottomNav}
        onTrayVisibilityChange={handleTrayVisibilityChange}
        expandedLeft={
          <>
            {/* Hide view-mode toggles on mobile since mobile intentionally locks to Kanban */}
            {isDesktop && (
              <BoardViewToggle
                options={['kanban', 'list', 'tree']}
                value={viewMode}
                onChange={handleSetViewMode}
                addon={
                  /* Hub grouping toggle — only visible on Hub boards, hidden in tree view */
                  viewMode !== 'tree' && isHubBoard ? (
                    <button
                      type="button"
                      aria-pressed={groupByHubs}
                      className={`board-view-toggle__btn view-toggle-btn view-toggle-btn--group mobile-hidden ${groupByHubs ? 'active' : ''}`}
                      onClick={() => setGroupByHubs(!groupByHubs)}
                      title={groupByHubs ? 'Ungroup by Hub' : 'Group by Hub'}
                    >
                      By Hub
                    </button>
                  ) : null
                }
              />
            )}

            <BoardFilterGroup ariaLabel="Task filters">
              {!isRemarksBoard && (
                <BoardFilterPill
                  active={showDeprioritized}
                  onClick={() => setShowDeprioritized(!showDeprioritized)}
                  title={showDeprioritized ? "Hide Deferred" : "Show Deferred"}
                >
                  Defer
                </BoardFilterPill>
              )}

              <BoardFilterPill
                active={showMyTasksOnly}
                onClick={() => setShowMyTasksOnly(!showMyTasksOnly)}
                title={showMyTasksOnly ? "Show All Tasks" : "Filter: My Tasks Only"}
              >
                My Tasks
              </BoardFilterPill>

              <BoardFilterPill
                active={showReworkOnly}
                onClick={() => setShowReworkOnly(!showReworkOnly)}
                title={showReworkOnly ? "Show All Tasks" : "Filter: Rework Required Only"}
              >
                Rework
              </BoardFilterPill>
            </BoardFilterGroup>
          </>
        }
        expandedRight={
          <>
            {isHubBoard && (
              <DataOperationsDropdown
                isOpen={isActionsDropdownOpen}
                onToggle={setIsActionsDropdownOpen}
              >
                {permissions.roleId === 'master_admin' && (
                  <button
                    type="button"
                    className="halo-button clear-board-btn master-action-btn"
                    onClick={() => {
                      handleClearBoard();
                      setIsActionsDropdownOpen(false);
                    }}
                    disabled={saving}
                    title="Move all active tasks to Deferred"
                  >
                    Clear Board
                  </button>
                )}
                <TaskCSVDownload 
                  className="master-action-btn" 
                  data={filteredTasks} 
                  label="Export Tasks" 
                />
                <TaskCSVDownload 
                  className="master-action-btn" 
                  isTemplate 
                  label="Download Template" 
                />
                {canUserCreate && (
                  <TaskCSVImport 
                    className="master-action-btn" 
                    verticalId={activeVertical} 
                    onImportComplete={() => {
                      refreshTasks(false);
                      setIsActionsDropdownOpen(false);
                    }} 
                    label="Import Tasks"
                  />
                )}
                <AdminActionButton
                  isVisible={permissions?.roleId === 'master_admin'}
                  className="master-action-btn halo-button"
                  label="Fix Tasks"
                  loadingLabel="Fixing..."
                  title="Fix missing or incorrect fields for all rows in the tasks table"
                  onAction={async () => {
                    const count = await taskService.fixAllTasks();
                    return { message: `Successfully analyzed and repaired ${count} tasks.` };
                  }}
                  onSuccess={() => {
                    refreshTasks(false);
                    setIsActionsDropdownOpen(false);
                  }}
                />
                <AdminActionButton
                  isVisible={permissions?.roleId === 'master_admin'}
                  className="master-action-btn halo-button"
                  label="Archive Old Tasks"
                  loadingLabel="Archiving..."
                  title="Manually archive old completed and deprioritized tasks"
                  onAction={async () => {
                    const result = await taskService.archiveOldTasks();
                    return {
                      message: `Successfully archived ${result.tasks_moved} tasks, ${result.submissions_moved} submissions, and ${result.links_moved} links.`,
                    };
                  }}
                  onSuccess={() => {
                    refreshTasks(false);
                    setIsActionsDropdownOpen(false);
                  }}
                />
              </DataOperationsDropdown>
            )}
          </>
        }
      />

      {/* Desktop Inline Magic Task Creator — directly below MasterPageHeader */}
      {isDesktop && isMagicCreateEnabled && (
        <MagicTaskCreator
          variant="desktop-bar"
          activeVertical={activeVertical}
          onCreateTask={handleQuickCreateTask}
          onOpenFullForm={openAddModalWithDraft}
          disabled={saving}
        />
      )}

      {/* Shared Consolidation Workspace Modals */}
      <WorkspaceModals
        isModalOpen={isModalOpen}
        setIsModalOpen={setIsModalOpen}
        editingTask={editingTask}
        setEditingTask={setEditingTask}
        saving={saving}
        user={props.user}
        permissions={permissions}
        tasks={tasks}
        verticals={verticals}
        handleSaveTask={handleSaveTask}
        updateTaskStage={updateTaskStage}
        fetchTasks={props.refreshTasks}
        submissionTask={submissionTask}
        closeSubmissionModal={closeSubmissionModal}
        openSubmissionModal={openSubmissionModal}
        rejectionModalState={rejectionModalState}
        setRejectionModalState={setRejectionModalState}
        submitRejection={submitRejection}
        mergeTaskCluster={mergeTaskCluster}
        setMergeTaskCluster={setMergeTaskCluster}
        executeMerge={executeMerge}
        confirmDialog={confirmDialog}
        setConfirmDialog={setConfirmDialog}
        activeVertical={activeVertical}
        rootVerticalId={rootVerticalId}
        TaskFormComponent={TaskFormComponent}
      />

      {/* Backdrop is hidden by CSS on desktop. */}
      {isHeaderMenuOpen && (
        <div 
          className="menu-backdrop" 
          onClick={() => setIsHeaderMenuOpen(false)} 
        />
      )}

      {/* Blur is neutralized by CSS on desktop. */}
      <div className={`workspace-main-view ${(isHeaderMenuOpen || isSubSidebarOpen) ? 'is-blurred' : ''}`}>
        {actualViewMode === 'kanban' ? (
          <TaskKanbanView
            tasks={isRemarksBoard ? withGradeStage(hierarchyFilteredTasks) : hierarchyFilteredTasks}
            filteredTasks={isRemarksBoard ? withGradeStage(filteredTasks) : filteredTasks}
            stageList={isRemarksBoard ? REMARK_COLUMNS : STAGE_LIST}
            showDeprioritized={isRemarksBoard ? true : showDeprioritized}
            groupByEmployee={isRemarksBoard}
            employeeStatusMap={employeeStatusMap}
            permissions={permissions}
            user={props.user}
            drillDownId={drillDownId}
            setDrillDownId={setDrillDownId}
            drillPath={drillPath}
            boardLabel={boardLabel}
            label={label}
            selectedTaskIds={selectedTaskIds}
            toggleTaskSelection={toggleTaskSelection}
            toggleStageSelection={toggleStageSelection}
            canUserUpdate={canUserUpdate}
            canEditTask={canEditTask}
            canUserDelete={canUserDelete}
            canManageHierarchy={canManageHierarchy}
            canAddSubtask={canAddSubtask}
            canCloneTask={canCloneTask}
            updateTaskStage={isRemarksBoard ? handleGradeChange : handleUIMoveTask}

            deleteTask={handleInternalDelete}
            openEditModal={openEditModal}
            onCloneTask={handleCloneTask}
            openAddSubtaskModal={handleAddSubtask}
            onMoveToParent={handleMoveToParent}
            onDuplicateMerge={openEditModal}
            onPromote={handleMoveToParent}
            TaskTileComponent={TaskTileComponent}
            openSubmissionModal={openSubmissionModal}
            handleApproveSubmission={handleApproveSubmission}
            handleRejectClick={handleRejectClick}
            expandedTaskId={expandedTaskId}
            setExpandedTaskId={setExpandedTaskId}
            groupByHubs={isDesktop && groupByHubs}
          />
        ) : actualViewMode === 'list' ? (
          <TaskListView
            tasks={isRemarksBoard ? withGradeStage(filteredTasks) : filteredTasks}
            stageList={isRemarksBoard ? REMARK_COLUMNS : STAGE_LIST.filter(s => showDeprioritized || s.id !== 'DEPRIORITIZED')}
            activeVertical={rootVerticalId || activeVertical}
            canUpdate={canUserUpdate}
            canEditTask={canEditTask}
            canManageHierarchy={canManageHierarchy}
            canAddSubtask={canAddSubtask}
            canCloneTask={canCloneTask}
            canDelete={canUserDelete}

            updateTaskStage={isRemarksBoard ? handleGradeChange : handleUIMoveTask}
            deleteTask={handleInternalDelete}
            openEditModal={openEditModal}
            onCloneTask={handleCloneTask}
            openAddSubtaskModal={handleAddSubtask}
            onMoveToParent={handleMoveToParent}
            onDuplicateMerge={openEditModal}
            TaskTileComponent={TaskTileComponent}
            selectedTaskIds={selectedTaskIds}
            onSelect={toggleTaskSelection}
            onToggleStageSelection={toggleStageSelection}
            currentUser={props.user}
            canCreate={canUserCreate}
            permissions={permissions}
            openSubmissionModal={openSubmissionModal}
            handleApproveSubmission={handleApproveSubmission}
            handleRejectClick={handleRejectClick}
            expandedTaskId={expandedTaskId}
            setExpandedTaskId={setExpandedTaskId}
            groupByHubs={isDesktop && groupByHubs}
            allTasks={isRemarksBoard ? withGradeStage(hierarchyFilteredTasks) : hierarchyFilteredTasks}
            groupByEmployee={isRemarksBoard}
            employeeStatusMap={employeeStatusMap}
          />
        ) : (
          <TaskTreeView
            tasks={isRemarksBoard ? withGradeStage(filteredTasks) : filteredTasks}
            activeVertical={rootVerticalId || activeVertical}
            canUpdate={canUserUpdate}
            canEditTask={canEditTask}
            canManageHierarchy={canManageHierarchy}
            canAddSubtask={canAddSubtask}
            canCloneTask={canCloneTask}
            canDelete={canUserDelete}

            updateTaskStage={isRemarksBoard ? handleGradeChange : handleUIMoveTask}
            deleteTask={handleInternalDelete}
            openEditModal={openEditModal}
            onCloneTask={handleCloneTask}
            openAddSubtaskModal={handleAddSubtask}
            onMoveToParent={handleMoveToParent}
            TaskTileComponent={TaskTileComponent}
            currentUser={props.user}
            canCreate={canUserCreate}
            permissions={permissions}
            openSubmissionModal={openSubmissionModal}
            handleApproveSubmission={handleApproveSubmission}
            handleRejectClick={handleRejectClick}
            expandedTaskId={expandedTaskId}
            setExpandedTaskId={setExpandedTaskId}
          />
        )}
      </div>

      <BulkActionBar 
        selectedCount={selectedTaskIds.length}
        isTrayVisible={isTrayVisible}
        canUpdate={canUserUpdate}
        canDelete={canUserDelete}
        sameStage={sameStage}
        commonStageId={commonStageId}
        onAction={handleBulkAction}
        onClear={clearSelection}
      />
    </div>
  );
};

export default TaskController;