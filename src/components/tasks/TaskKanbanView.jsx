import React, { useState, useCallback, useEffect } from 'react';
import TaskCard from './TaskCard';
import { 
  IconClock, 
  IconActivity, 
  IconEye, 
  IconCheck, 
  IconArchive,
  IconChevronDown,
  IconChevronRightSingle
} from '../ui/Icons';
import { useKanbanDnd } from '../../hooks/useKanbanDnd';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import { taskUtils } from '../../utils/taskUtils';
import { isEmployeeApprovalTask } from '../../services/employees/employeeRequestService';
import { isAttendanceClosureTask } from '../../services/employees/unmarkedAttendanceTaskService';
import { groupRemarksByEmployeeStatus, getRemarkGradeCounts } from '../../verticals/Employees/remarksBoard';
import RemarkStatusSection from './RemarkStatusSection';
import './TaskKanbanView.css';

/**
 * KanbanColumn
 * Renders an individual stage column, enabling drag & drop targeting.
 */
const KanbanColumn = ({
  stage,
  isActive,
  stageTasks,
  selectedTaskIds,
  toggleStageSelection,
  updateTaskStage,
  tasks,
  permissions,
  user,
  canEditTask,
  canUserUpdate,
  canUserDelete,
  canManageHierarchy,
  canAddSubtask,
  canCloneTask,
  deleteTask,
  openEditModal,
  onCloneTask,
  openAddSubtaskModal,
  openSubmissionModal,
  handleApproveSubmission,
  handleRejectClick,
  onMoveToParent,
  onDuplicateMerge,
  stageList,
  toggleTaskSelection,
  onPromote,
  setDrillDownId,
  expandedParents,
  expandedTaskId,
  toggleExpanded,
  setExpandedTaskId,
  TaskTileComponent,
  isMobile = false
}) => {
  const { isDragOver, dropProps } = useKanbanDnd({
    stageId: stage.id,
    tasks,
    permissions,
    user,
    updateTaskStage
  });

  const allSelected = stageTasks.length > 0 && stageTasks.every(t => selectedTaskIds.includes(t.id));

  return (
    <div
      className={`kanban-stage-halo ${isActive ? 'active' : ''} ${isDragOver ? 'drag-over' : ''}`}
      style={{
        borderTop: `4px solid ${stage.color}`,
        borderColor: `color-mix(in srgb, ${stage.color}, transparent 73%)`,
        backgroundColor: `color-mix(in srgb, ${stage.color}, transparent 97%)`
      }}
      {...dropProps}
    >
      <div className="stage-header">
        <div className="header-left-group">
          <h4>{stage.label}</h4>
          {(stage.id === 'DEPRIORITIZED' || stage.id === 'COMPLETED') && stageTasks.length > 0 && (
            <button
              onClick={() => toggleStageSelection(stage.id, stageTasks)}
              className="select-all-btn"
            >
              {allSelected ? 'DESELECT ALL' : 'SELECT ALL'}
            </button>
          )}
        </div>
        <span
          className="task-count-badge"
          style={{ backgroundColor: `color-mix(in srgb, ${stage.color}, transparent 87%)`, color: stage.color }}
        >
          {stageTasks.length}
        </span>
      </div>

      <div className="task-drop-zone">
        {isMobile && stageTasks.length === 0 ? (
          <div className="kanban-empty-state">
            <span>No tasks in this stage</span>
          </div>
        ) : (
          stageTasks.map((task) => (
          <div
            key={task.id}
            className={`task-card-container ${task.isSubTask ? 'is-subtask-render' : ''}`}
          >
            <TaskCard
              task={task}
              stage={stage}
              canUpdate={canEditTask ? canEditTask(task) : canUserUpdate}
              canDelete={canUserDelete}
              canManageHierarchy={canManageHierarchy(task)}
              canAddSubtask={canAddSubtask ? canAddSubtask(task) : false}
              canCloneTask={canCloneTask ? canCloneTask(task) : false}
              updateTaskStage={updateTaskStage}

              deleteTask={deleteTask}
              openEditModal={openEditModal}
              onCloneTask={onCloneTask}
              openAddSubtaskModal={openAddSubtaskModal}
              openSubmissionModal={openSubmissionModal}
              handleApproveSubmission={handleApproveSubmission}
              handleRejectClick={handleRejectClick}
              onMoveToParent={onMoveToParent}
              onDuplicateMerge={onDuplicateMerge}
              STAGE_LIST={stageList}
              isSelected={selectedTaskIds.includes(task.id)}
              onSelect={() => toggleTaskSelection(task.id)}
              currentUser={user}
              tasks={tasks}
              onPromote={onPromote}
              onDrillDown={setDrillDownId}
              showHierarchy={permissions.canViewKanbanHierarchy}
              permissions={permissions}
              isExpanded={expandedParents[task.id] || expandedTaskId === task.id}
              onToggleExpand={() => task.childCount > 0 ? toggleExpanded(task.id) : setExpandedTaskId(expandedTaskId === task.id ? null : task.id)}
            >
              {TaskTileComponent && (
                <TaskTileComponent
                  task={task}
                  stage={stage}
                />
              )}
            </TaskCard>
          </div>
          ))
        )}
      </div>
    </div>
  );
};

/**
 * StageNavigationTray
 * Fixed horizontal navigation for switching between Kanban columns on mobile.
 * Styled like the primary BottomNav for consistency.
 */
const StageNavigationTray = ({ stageList, activeStageId, setActiveStageId, filteredTasks }) => {
  // Compact 14px icons matching CentralisedTaskBoard (Track Requests) mobile stage tray
  const getStageIcon = (id) => {
    switch (id) {
      case 'BACKLOG': return <IconClock size={14} />;
      case 'IN_PROGRESS': return <IconActivity size={14} />;
      case 'REVIEW': return <IconEye size={14} />;
      case 'COMPLETED': return <IconCheck size={14} />;
      case 'DEPRIORITIZED': return <IconArchive size={14} />;
      default: return null;
    }
  };

  return (
    <nav className="stage-navigation-tray">
      <div className="stage-nav-container">
        {stageList.map((stage) => {
          const count = filteredTasks.filter(t => t.stageId === stage.id).length;
          const isActive = activeStageId === stage.id;
          
          return (
            <button 
              key={stage.id}
              type="button"
              className={`stage-nav-item ${isActive ? 'active' : ''}`}
              onClick={() => setActiveStageId(stage.id)}
              style={{ '--stage-accent': stage.color }}
            >
              <div className="stage-icon-wrapper">
                {getStageIcon(stage.id)}
                {count > 0 && <span className="stage-badge-count">{count}</span>}
              </div>
              <span className="stage-nav-label">{stage.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

const TaskKanbanView = ({
  tasks,
  filteredTasks,
  stageList,
  showDeprioritized,
  permissions,
  user,
  drillDownId,
  setDrillDownId,
  drillPath,
  boardLabel,
  label,
  selectedTaskIds,
  toggleTaskSelection,
  toggleStageSelection,
  canUserUpdate,
  canEditTask,
  canUserDelete,
  canManageHierarchy,
  canAddSubtask,
  canCloneTask,      // <-- Add here
  updateTaskStage,

  deleteTask,
  openEditModal,
  onCloneTask,
  openAddSubtaskModal,
  openSubmissionModal,
  onMoveToParent,
  onDuplicateMerge,
  onPromote,
  TaskTileComponent,
  handleApproveSubmission,
  handleRejectClick,
  expandedTaskId,
  setExpandedTaskId,
  groupByHubs = false,
  groupByEmployee = false,
  employeeStatusMap = {},
}) => {
  const { isMobile } = useLayoutShell();
  const [activeStageId, setActiveStageId] = useState(stageList.some(s => s.id === 'BACKLOG') ? 'BACKLOG' : stageList[0]?.id);
  const [expandedParents, setExpandedParents] = useState({});
  const [expandedEmployees, setExpandedEmployees] = useState({});
  const [collapsedStatuses, setCollapsedStatuses] = useState({});

  const toggleStatusSection = useCallback((statusKey) => {
    setCollapsedStatuses((prev) => ({
      ...prev,
      [statusKey]: !prev[statusKey],
    }));
  }, []);

  const toggleEmployeeRow = useCallback((empKey) => {
    setExpandedEmployees(prev => ({
      ...prev,
      [empKey]: !prev[empKey],
    }));
  }, []);

  const toggleExpanded = useCallback((parentId) => {
    setExpandedParents(prev => ({
      ...prev,
      [parentId]: !prev[parentId],
    }));
  }, []);

  const visibleStages = stageList.filter(s => showDeprioritized || s.id !== 'DEPRIORITIZED');

  // On mobile, if the current stage column is empty while other stages have tasks,
  // auto-switch to REVIEW (when employee approval tasks exist) or the first non-empty stage.
  useEffect(() => {
    if (!isMobile || groupByEmployee || !filteredTasks || filteredTasks.length === 0) return;
    const currentCount = filteredTasks.filter(t => t.stageId === activeStageId).length;
    if (currentCount === 0) {
      const hasReviewApproval = filteredTasks.some(
        t => t.stageId === 'REVIEW' && (isEmployeeApprovalTask(t) || isAttendanceClosureTask(t))
      );
      if (hasReviewApproval && visibleStages.some(s => s.id === 'REVIEW')) {
        setActiveStageId('REVIEW');
        return;
      }
      const firstNonEmpty = visibleStages.find(s => filteredTasks.some(t => t.stageId === s.id));
      if (firstNonEmpty) {
        setActiveStageId(firstNonEmpty.id);
      }
    }
  }, [isMobile, groupByEmployee, filteredTasks, activeStageId, visibleStages]);

  // Pre-compute hub map once (O(n)) to avoid O(n²) double-calls in render.
  // Uses full `tasks` prop as lookup pool so parent lookups succeed even when
  // parents are filtered out (e.g., "My Tasks Only" is active).
  const taskHubMap = groupByHubs
    ? new Map(filteredTasks.map(t => [t.id, taskUtils.getTaskHub(t, tasks)]))
    : null;

  // Sorted unique hub labels when grouped. 'Unassigned' is always sorted last.
  const uniqueHubs = groupByHubs
    ? [...new Set(taskHubMap.values())].sort((a, b) => {
        if (a === 'Unassigned') return 1;
        if (b === 'Unassigned') return -1;
        if (a === 'MULTI') return -1;
        if (b === 'MULTI') return 1;
        return a.localeCompare(b);
      })
    : null;

  /**
   * Renders the kanban columns for a given subset of tasks.
   * Extracted so it can be reused per-hub or as the full board.
   * When `hideEmptyStages` is true (mobile employee remarks stack), stages with 0 remarks
   * are omitted from the DOM so empty categories never render on mobile.
   */
  const renderKanbanColumns = (tasksForBoard, { hideEmptyStages = false } = {}) =>
    visibleStages.map((stage) => {
      const isActive = activeStageId === stage.id;
      const tasksInColumn = tasksForBoard.filter((t) => t.stageId === stage.id);

      // --- HIERARCHY NESTING LOGIC (preserved exactly) ---
      const parents = tasksInColumn.filter(t => !t.isSubTask);
      const stageTasks = [];

      parents.forEach(parent => {
        stageTasks.push(parent);
        if (expandedParents[parent.id]) {
          const children = tasksInColumn.filter(t => t.parentTask === parent.id);
          stageTasks.push(...children);
        }
      });

      // Orphan sub-tasks (parent in a different column or missing)
      const orphans = tasksInColumn.filter(t =>
        t.isSubTask && !parents.some(p => p.id === t.parentTask)
      );
      stageTasks.push(...orphans);

      // Adaptive UI (§3.A/§3.B): Do not mount empty remark categories in the DOM on mobile
      if (hideEmptyStages && stageTasks.length === 0) {
        return null;
      }

      stageTasks.sort((a, b) => {
        if (b.parentTask === a.id) return -1;
        if (a.parentTask === b.id) return 1;
        const isReworkA = a.latestSubmission?.status === 'rejected';
        const isReworkB = b.latestSubmission?.status === 'rejected';
        if (isReworkA && !isReworkB) return -1;
        if (!isReworkA && isReworkB) return 1;
        const isReviewA = !!a.hasReviewDescendant;
        const isReviewB = !!b.hasReviewDescendant;
        if (isReviewA && !isReviewB) return -1;
        if (!isReviewA && isReviewB) return 1;
        const isDraftA = a.text?.startsWith('[DRAFT]');
        const isDraftB = b.text?.startsWith('[DRAFT]');
        if (isDraftA && !isDraftB) return -1;
        if (!isDraftA && isDraftB) return 1;
        const priorityOrder = { 'urgent': 0, 'high': 1, 'medium': 2, 'low': 3 };
        const pA = priorityOrder[(a.priority || '').toLowerCase()] ?? 99;
        const pB = priorityOrder[(b.priority || '').toLowerCase()] ?? 99;
        if (pA !== pB) return pA - pB;
        const dateA = new Date(a.createdAt || a.created_at || 0).getTime();
        const dateB = new Date(b.createdAt || b.created_at || 0).getTime();
        if (dateA !== dateB) return dateB - dateA;
        return 0;
      });

      return (
        <KanbanColumn
          key={stage.id}
          stage={stage}
          isActive={isActive}
          stageTasks={stageTasks}
          selectedTaskIds={selectedTaskIds}
          toggleStageSelection={toggleStageSelection}
          updateTaskStage={updateTaskStage}
          tasks={tasks}
          permissions={permissions}
          user={user}
          canEditTask={canEditTask}
          canUserUpdate={canUserUpdate}
          canUserDelete={canUserDelete}
          canManageHierarchy={canManageHierarchy}
          canAddSubtask={canAddSubtask}
          canCloneTask={canCloneTask}
          deleteTask={deleteTask}
          openEditModal={openEditModal}
          onCloneTask={onCloneTask}
          openAddSubtaskModal={openAddSubtaskModal}
          openSubmissionModal={openSubmissionModal}
          handleApproveSubmission={handleApproveSubmission}
          handleRejectClick={handleRejectClick}
          onMoveToParent={onMoveToParent}
          onDuplicateMerge={onDuplicateMerge}
          stageList={stageList}
          toggleTaskSelection={toggleTaskSelection}
          onPromote={onPromote}
          setDrillDownId={setDrillDownId}
          expandedParents={expandedParents}
          expandedTaskId={expandedTaskId}
          toggleExpanded={toggleExpanded}
          setExpandedTaskId={setExpandedTaskId}
          TaskTileComponent={TaskTileComponent}
          isMobile={isMobile}
        />
      );
    });

  /**
   * Shared collapsible row renderer used by both Employee-Grouped (Remarks Manager)
   * and Hub-Grouped ('By Hub') Kanban modes.
   */
  const renderCollapsibleSection = ({ rowKey, title, rowTasks, badgeCounts, useIdAsTooltip = false }) => {
    const isExpanded = !!expandedEmployees[rowKey];
    return (
      <div
        key={rowKey}
        className={`kanban-hub-section ${isExpanded ? 'is-expanded' : 'is-collapsed'}`}
      >
        <div
          className="kanban-hub-header"
          role="button"
          tabIndex={0}
          onClick={() => toggleEmployeeRow(rowKey)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleEmployeeRow(rowKey);
            }
          }}
        >
          <div className="kanban-hub-title-group">
            <span className="kanban-employee-chevron">
              {isExpanded ? <IconChevronDown size={14} /> : <IconChevronRightSingle size={14} />}
            </span>
            <h3 className="kanban-hub-title">{title}</h3>
            <div className="remark-grade-tags-row">
              <span className="card-priority kanban-hub-task-count" title="Total">
                {rowTasks.length}
              </span>
              {badgeCounts.map((badge) => (
                <span
                  key={badge.id}
                  className={`card-priority ${badge.badgeClass}`}
                  title={useIdAsTooltip ? badge.id : badge.label}
                >
                  {badge.count}
                </span>
              ))}
            </div>
          </div>
        </div>
        {isExpanded && (
          <>
            {/* Option A (Mobile Remarks Manager): Omit StageNavigationTray when grouped by employee
                so remarks render in a unified vertical stack ordered by severity without empty category tabs. */}
            {!groupByEmployee && (
              <StageNavigationTray
                stageList={visibleStages}
                activeStageId={activeStageId}
                setActiveStageId={setActiveStageId}
                filteredTasks={rowTasks}
              />
            )}
            <div className={`kanban-board ${groupByEmployee ? 'kanban-employee-board' : ''}`}>
              {renderKanbanColumns(rowTasks, { hideEmptyStages: groupByEmployee && isMobile })}
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="kanban-view-container">
      {permissions.canViewKanbanHierarchy && (drillDownId || drillPath.length > 0) && (
        isMobile ? (() => {
          // Compact pill back button on mobile matching Track Requests (CentralisedTaskBoard)
          const currentParent = drillPath[drillPath.length - 1] || (tasks || []).find(t => t.id === drillDownId);
          const backTargetId = drillPath.length > 1
            ? drillPath[drillPath.length - 2].id
            : (currentParent?.parentTask || null);
          return (
            <div className="kanban-drill-breadcrumb-mobile">
              <button
                type="button"
                className="kanban-drill-back-btn"
                onClick={() => setDrillDownId(backTargetId)}
              >
                ← Back to {currentParent?.text || boardLabel || label || 'Board'}
              </button>
            </div>
          );
        })() : (
          <div className="drill-breadcrumb">
            <button 
              type="button"
              onClick={() => setDrillDownId(null)}
              className="breadcrumb-root-btn"
            >
              {boardLabel || label || 'Board'}
            </button>
            {drillPath.map((node, idx) => (
              <React.Fragment key={node.id}>
                <span>/</span>
                <button 
                  type="button"
                  onClick={() => setDrillDownId(node.id)}
                  className={`breadcrumb-node-btn${idx === drillPath.length - 1 ? ' breadcrumb-node-btn--active' : ''}`}
                >
                  {node.text}
                </button>
              </React.Fragment>
            ))}
          </div>
        )
      )}

      {groupByEmployee ? (
        /* ── Employee-Grouped Mode (Remarks Manager) ──────────────────────
           Grouped by employee status (Active on top, then On Hold, Pre-Joining,
           Inactive, Unassigned), with collapsible employee rows inside each section. */
        groupRemarksByEmployeeStatus(filteredTasks, employeeStatusMap).map((statusGroup) => (
          <RemarkStatusSection
            key={statusGroup.statusKey}
            statusGroup={statusGroup}
            isCollapsed={!!collapsedStatuses[statusGroup.statusKey]}
            onToggle={() => toggleStatusSection(statusGroup.statusKey)}
          >
            {statusGroup.employees.map((group) =>
              renderCollapsibleSection({
                rowKey: group.key,
                title: group.label,
                rowTasks: group.tasks,
                badgeCounts: group.gradeCounts,
              })
            )}
          </RemarkStatusSection>
        ))
      ) : groupByHubs ? (
        /* ── Hub-Grouped Mode ─────────────────────────────────────────────
           One collapsible kanban-hub-section per unique hub, with colored
           priority count tags (Urgent, High, Medium, Low).
           NOTE: groupByHubs is always false on mobile (guarded in TaskController),
           so this branch is never entered on mobile screens. */
        uniqueHubs.map((hub) => {
          const hubTasks = filteredTasks.filter((t) => taskHubMap.get(t.id) === hub);
          if (hubTasks.length === 0) return null;
          return renderCollapsibleSection({
            rowKey: hub,
            title: hub === 'MULTI' ? 'Multi-Hub' : hub === 'Unassigned' ? 'No Hub Assigned' : hub,
            rowTasks: hubTasks,
            badgeCounts: getRemarkGradeCounts(hubTasks, true),
            useIdAsTooltip: true,
          });
        })
      ) : (
        /* ── Standard Mode ───────────────────────────────────────────────── */
        <>
          <StageNavigationTray 
            stageList={visibleStages}
            activeStageId={activeStageId}
            setActiveStageId={setActiveStageId}
            filteredTasks={filteredTasks}
          />
          <div className="kanban-board">
            {renderKanbanColumns(filteredTasks)}
          </div>
        </>
      )}
    </div>
  );
};

export default TaskKanbanView;
