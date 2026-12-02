import React, { useMemo, useState, useCallback } from 'react';
import { hierarchyUtils } from '../../utils/hierarchyUtils';
import { taskUtils } from '../../utils/taskUtils';
import { groupRemarksByEmployeeStatus, getRemarkGradeCounts } from '../../verticals/Employees/remarksBoard';
import ListViewRow from './ListViewRow';
import RemarkStatusSection from './RemarkStatusSection';
import './TaskListView.css';

const TaskListView = ({
  tasks,
  stageList,
  activeVertical,
  canUpdate,
  canEditTask,
  canManageHierarchy,
  canAddSubtask,
  canCloneTask,      // <-- Add here
  canDelete,

  deleteTask,
  updateTaskStage,
  openEditModal,
  onCloneTask,
  openAddSubtaskModal,
  openSubmissionModal,
  onMoveToParent,
  TaskTileComponent, // To render vertical-specific metadata
  selectedTaskIds = [],
  onSelect,
  onToggleStageSelection,
  onDuplicateMerge,
  currentUser,
  canCreate,
  permissions = {},
  resolveTaskPermissions = null,
  handleApproveSubmission,
  handleRejectClick,
  expandedTaskId,
  setExpandedTaskId,
  groupByHubs = false,
  groupByEmployee = false,
  employeeStatusMap = {},
  allTasks,          // Full unfiltered task list for parent lookups in hub resolution
}) => {
  const [expandedIds, setExpandedIds] = useState(new Set(['ALL'])); // Default expand all or empty? 
  // Actually, user wants "dropdown kind of a nesting", let's default to expanded so they see the hierarchy first, or collapsed? 
  // Conventionally, project boards start expanded but let's just use an empty set and they can expand.
  const [collapsedStatuses, setCollapsedStatuses] = useState({});

  const toggleStatusSection = useCallback((statusKey) => {
    setCollapsedStatuses((prev) => ({
      ...prev,
      [statusKey]: !prev[statusKey],
    }));
  }, []);

  // Pre-index tasks once per tasks-array change for O(1) ancestor lookups during render
  const allTasksMap = useMemo(
    () => new Map((tasks || []).map(item => [item.id, item])),
    [tasks]
  );

  const toggleExpand = (id, e) => {
    if (e) e.stopPropagation();
    const newExpanded = new Set(expandedIds);
    if (newExpanded.has(id)) newExpanded.delete(id);
    else newExpanded.add(id);
    setExpandedIds(newExpanded);
  };

  /**
   * Renders the stage sections for a given subset of tasks.
   * Extracted so it can be called per-hub when groupByHubs is ON,
   * or directly on the full task list when it's OFF.
   */
  const renderStages = (tasksToRender) => stageList.map((stage) => {
    // Find tasks that belong to this stage section based on their top-level ancestor
    const rawStageRootTasks = tasksToRender.filter(t => !t.parentTask && t.stageId === stage.id);

    // Find all descendants of these roots
    const allMemberIds = new Set();
    rawStageRootTasks.forEach(root => {
      allMemberIds.add(root.id);
      const descendants = hierarchyUtils.getDescendants(tasksToRender, root.id, 'id', 'parentTask');
      descendants.forEach(d => allMemberIds.add(d.id));
    });

    const rawStageTasks = tasksToRender
      .filter(t => allMemberIds.has(t.id))
      .sort((a, b) => {
        // 1. Rework Priority (Rejected tasks always first)
        const isReworkA = a.latestSubmission?.status === 'rejected';
        const isReworkB = b.latestSubmission?.status === 'rejected';
        if (isReworkA && !isReworkB) return -1;
        if (!isReworkA && isReworkB) return 1;

        // 2. Review Priority (Children in review)
        const isReviewA = !!a.hasReviewDescendant;
        const isReviewB = !!b.hasReviewDescendant;
        if (isReviewA && !isReviewB) return -1;
        if (!isReviewA && isReviewB) return 1;

        // 3. Draft Priority (Starts with [DRAFT])
        const isDraftA = a.text?.startsWith('[DRAFT]');
        const isDraftB = b.text?.startsWith('[DRAFT]');
        if (isDraftA && !isDraftB) return -1;
        if (!isDraftA && isDraftB) return 1;

        // 4. Standard Priority Level
        const priorityOrderMap = { 'urgent': 0, 'high': 1, 'medium': 2, 'low': 3 };
        const pA = priorityOrderMap[(a.priority || '').toLowerCase()] ?? 99;
        const pB = priorityOrderMap[(b.priority || '').toLowerCase()] ?? 99;
        if (pA !== pB) return pA - pB;

        // 5. Fallback: Latest First (createdAt descending)
        const dateA = new Date(a.createdAt || a.created_at || 0).getTime();
        const dateB = new Date(b.createdAt || b.created_at || 0).getTime();
        if (dateA !== dateB) return dateB - dateA;

        return 0;
      });

    const stageTasks = hierarchyUtils.sortByHierarchy(rawStageTasks, 'id', 'parentTask');

    if (stageTasks.length === 0) return null;

    // Only reserve the 20px tree-expander column in stages that actually contain hierarchy
    const hasStageHierarchy = stageTasks.some(
      t => t.depth > 0 || tasks.some(child => child.parentTask === t.id)
    );

    return (
      <section key={stage.id} className="list-stage-section">
        <header className="list-stage-header" style={{ '--stage-color': stage.color }}>
          <div className="header-left-group">
            <h4 className="stage-label-text">{stage.label}</h4>
            {typeof onToggleStageSelection === 'function' &&
              (stage.id === 'DEPRIORITIZED' || stage.id === 'COMPLETED') &&
              stageTasks.length > 0 && (
              <button
                onClick={() => onToggleStageSelection(stage.id, stageTasks)}
                className="stage-select-all-btn"
              >
                {stageTasks.every(t => selectedTaskIds.includes(t.id)) ? 'Deselect All' : 'Select All'}
              </button>
            )}
          </div>
          <span className="task-count-badge">
            {stageTasks.length}
          </span>
        </header>

        <div className="list-task-container">
          {stageTasks.filter(t =>
            hierarchyUtils.areAncestorsExpanded(t, allTasksMap, expandedIds)
          ).map((task) => {
            // Resolve per-row vertical RBAC when provided (e.g. Home -> Centralised Task View)
            const rowPerms = resolveTaskPermissions ? resolveTaskPermissions(task) : permissions;
            return (
            <ListViewRow
              key={task.id}
              task={task}
              stage={stage}
              stageList={stageList}
              canUpdate={resolveTaskPermissions ? rowPerms.canUpdate : canUpdate}
              canEditTask={canEditTask}
              canManageHierarchy={canManageHierarchy}
              canAddSubtask={canAddSubtask}
              canDelete={resolveTaskPermissions ? rowPerms.canDelete : canDelete}

              deleteTask={deleteTask}
              updateTaskStage={updateTaskStage}
              openEditModal={openEditModal}
              onCloneTask={onCloneTask}
              openAddSubtaskModal={openAddSubtaskModal}
              openSubmissionModal={openSubmissionModal}
              onMoveToParent={onMoveToParent}
              TaskTileComponent={TaskTileComponent}
              selectedTaskIds={selectedTaskIds}
              onSelect={onSelect}
              onDuplicateMerge={onDuplicateMerge}
              currentUser={currentUser}
              canCreate={resolveTaskPermissions ? rowPerms.canCreate : canCreate}
              canCloneTask={canCloneTask}
              isExpanded={expandedIds.has(task.id)}
              onToggleExpand={() => toggleExpand(task.id)}
              hasChildren={tasks.some(child => child.parentTask === task.id)}
              showTreeExpander={hasStageHierarchy}
              tasks={tasks}
              permissions={rowPerms}
              handleApproveSubmission={handleApproveSubmission}
              handleRejectClick={handleRejectClick}
              isRowExpanded={expandedTaskId === task.id}
              onToggleRowExpand={() => setExpandedTaskId(expandedTaskId === task.id ? null : task.id)}
            />
            );
          })}
        </div>
      </section>
    );
  });

  // Pre-compute hub map once when groupByHubs is ON.
  // Uses allTasks (full unfiltered list) for parent lookups so subtasks
  // inherit their parent's hub even when the parent is filtered out.
  const taskHubMap = groupByHubs
    ? new Map(tasks.map(t => [t.id, taskUtils.getTaskHub(t, allTasks || tasks)]))
    : null;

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
   * Shared group section renderer used by both Employee-Grouped (Remarks Manager)
   * and Hub-Grouped ('By Hub') List modes.
   */
  const renderListGroupSection = ({ groupKey, title, groupTasks, badgeCounts, isInactive = false, useIdAsTooltip = false }) => (
    <div key={groupKey} className={`list-hub-group${isInactive ? ' list-hub-group--inactive' : ''}`}>
      <header className="list-hub-header">
        <div className="list-hub-title-group">
          <h3 className="list-hub-title">{title}</h3>
          <div className="remark-grade-tags-row">
            <span className="card-priority list-hub-task-count" title="Total">
              {groupTasks.length}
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
      </header>
      <div className="list-hub-content">
        {renderStages(groupTasks)}
      </div>
    </div>
  );

  return (
    <div className="task-list-view">
      {groupByEmployee ? (
        /* ── Employee-Grouped Mode (Remarks Manager) ──────────────────────
           Grouped by employee status (Active on top, then On Hold, Pre-Joining,
           Inactive, Unassigned), with each employee's remarks grouped by grade. */
        groupRemarksByEmployeeStatus(tasks, employeeStatusMap).map((statusGroup) => (
          <RemarkStatusSection
            key={statusGroup.statusKey}
            statusGroup={statusGroup}
            isCollapsed={!!collapsedStatuses[statusGroup.statusKey]}
            onToggle={() => toggleStatusSection(statusGroup.statusKey)}
          >
            {statusGroup.employees.map((group) =>
              renderListGroupSection({
                groupKey: group.key,
                title: group.label,
                groupTasks: group.tasks,
                badgeCounts: group.gradeCounts,
              })
            )}
          </RemarkStatusSection>
        ))
      ) : groupByHubs ? (
        /* ── Hub-Grouped Mode ────────────────────────────────────────────
           Hub Header → Stage Header → Tasks (3-level hierarchy) */
        uniqueHubs.map((hub) => {
          const hubTasks = tasks.filter((t) => taskHubMap.get(t.id) === hub);
          if (hubTasks.length === 0) return null;
          return renderListGroupSection({
            groupKey: hub,
            title: hub === 'MULTI' ? 'Multi-Hub' : hub === 'Unassigned' ? 'No Hub Assigned' : hub,
            groupTasks: hubTasks,
            badgeCounts: getRemarkGradeCounts(hubTasks, true),
            useIdAsTooltip: true,
          });
        })
      ) : (
        /* ── Standard Mode ───────────────────────────────────────────────── */
        renderStages(tasks)
      )}
    </div>
  );
};

export default TaskListView;
