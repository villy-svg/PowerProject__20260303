// @prod-critical
import React from 'react';
import { isAttendanceClosureTask } from '../../services/employees/unmarkedAttendanceTaskService';
import UnmarkedAttendanceActionPanel from './UnmarkedAttendanceActionPanel';
import RejectionModal from '../modals/RejectionModal';
import { IconDatabase } from '../ui/Icons';
import { TaskHistoryEventRow, SubmissionTimelineRow } from '../../features/task-history';
import EmployeeApprovalReviewCard from './EmployeeApprovalReviewCard';
import { useSubmissionHistory } from './hooks/useSubmissionHistory';
import './SubmissionHistory.css';

/**
 * SubmissionHistory
 * Displays the unified, newest-first Task & Submission History timeline for a task.
 * Thin view orchestrator composing useSubmissionHistory, EmployeeApprovalReviewCard,
 * UnmarkedAttendanceActionPanel, and timeline row renderers.
 */
const SubmissionHistory = ({ taskId, task, permissions = {}, currentUser = {}, onStatusUpdate, onCountLoad }) => {
  const h = useSubmissionHistory({ taskId, task, permissions, currentUser, onStatusUpdate, onCountLoad });

  const isAttendanceTask = isAttendanceClosureTask(task);
  const isTaskResolved = task?.stageId === 'COMPLETED' || task?.stageId === 'DEPRIORITIZED';
  const showFilterBar = h.unifiedTimeline.length > 0 && !h.historyDegraded;

  if (
    !h.loading &&
    h.unifiedTimeline.length === 0 &&
    !h.bankUpdatePayload &&
    !h.statusChangePayload &&
    !h.photoUpdatePayload &&
    !isAttendanceTask
  ) {
    return (
      <div className="submission-history">
        <div className="submission-history-header">
          <span className="submission-history-title">
            <IconDatabase size={18} className="u-mr-8" />
            Task &amp; Submission History
          </span>
        </div>
        <div className="submission-empty-state">No activity or submissions yet.</div>
      </div>
    );
  }

  return (
    <div className="submission-history">
      <div className="submission-history-header">
        <span className="submission-history-title">
          <IconDatabase size={18} className="u-mr-8" />
          Task &amp; Submission History
          {h.unifiedTimeline.length > 0 && (
            <span className="submission-count-badge">{h.unifiedTimeline.length}</span>
          )}
        </span>

        {showFilterBar && (
          <div className="timeline-filter-bar" role="group" aria-label="Filter timeline">
            <button
              type="button"
              className={`timeline-filter-pill ${h.activeFilter === 'all' ? 'active' : ''}`}
              aria-pressed={h.activeFilter === 'all'}
              onClick={() => h.setActiveFilter('all')}
            >
              All ({h.unifiedTimeline.length})
            </button>
            <button
              type="button"
              className={`timeline-filter-pill ${h.activeFilter === 'submissions' ? 'active' : ''}`}
              aria-pressed={h.activeFilter === 'submissions'}
              onClick={() => h.setActiveFilter('submissions')}
            >
              Submissions ({h.submissions.length})
            </button>
            <button
              type="button"
              className={`timeline-filter-pill ${h.activeFilter === 'changes' ? 'active' : ''}`}
              aria-pressed={h.activeFilter === 'changes'}
              onClick={() => h.setActiveFilter('changes')}
            >
              Changes ({h.changeCount})
            </button>
          </div>
        )}
      </div>

      {isAttendanceTask && (
        <UnmarkedAttendanceActionPanel
          task={task}
          currentUser={currentUser}
          onActionComplete={h.handleAttendanceActionComplete}
        />
      )}

      <EmployeeApprovalReviewCard
        bankUpdatePayload={h.bankUpdatePayload}
        photoUpdatePayload={h.photoUpdatePayload}
        statusChangePayload={h.statusChangePayload}
        canReviewEmployeeReq={h.canReviewEmployeeReq}
        isTaskResolved={isTaskResolved}
        taskStageId={task?.stageId}
        updating={h.updating}
        onBankApproval={h.handleBankApproval}
        onPhotoUpdateApproval={h.handlePhotoUpdateApproval}
        onStatusChangeApproval={h.handleStatusChangeApproval}
      />

      {h.loading ? (
        <div className="submission-loading">Loading activity &amp; submissions...</div>
      ) : h.filteredTimeline.length === 0 ? (
        <div className="submission-empty-state">
          {h.activeFilter === 'submissions'
            ? 'No proof-of-work submissions yet.'
            : 'No task changes recorded yet.'}
        </div>
      ) : (
        <div className="timeline-container">
          {h.groupedTimeline.map((group) => (
            <div className="timeline-date-group" key={group.dateKey}>
              <div className="timeline-date-divider">{group.label}</div>
              {group.items.map((item, idx) => {
                const isLastInGroup = idx === group.items.length - 1;
                if (item.kind === 'history') {
                  return (
                    <TaskHistoryEventRow
                      key={item.id}
                      item={item}
                      isExpanded={h.expandedId === item.id}
                      onToggle={() => h.toggleExpand(item.id)}
                      isLast={isLastInGroup}
                      formatDate={h.formatDate}
                    />
                  );
                }

                return (
                  <SubmissionTimelineRow
                    key={item.id}
                    submission={item.data}
                    isExpanded={h.expandedId === item.id}
                    onToggle={() => h.toggleExpand(item.id)}
                    isLast={isLastInGroup}
                    canReview={h.canReview}
                    updating={h.updating}
                    onApprove={(submissionId) => h.handleStatusUpdate(submissionId, 'approved')}
                    onRequestReject={(submission) => h.setRejectionSubmission(submission)}
                    submitterName={h.getSubmitterName(item.data)}
                    formatDate={h.formatDate}
                  />
                );
              })}
            </div>
          ))}
        </div>
      )}

      <RejectionModal
        isOpen={!!h.rejectionSubmission}
        onClose={() => h.setRejectionSubmission(null)}
        task={{ text: h.rejectionSubmission ? `Submission #${h.rejectionSubmission.submission_number}` : '' }}
        onSubmit={(reason) => h.handleStatusUpdate(h.rejectionSubmission.id, 'rejected', reason)}
      />
    </div>
  );
};

export default SubmissionHistory;
