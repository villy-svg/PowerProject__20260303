// @prod-critical
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { getSubmissionsForTask, updateSubmissionStatus } from '../../../services/tasks/submissionService';
import {
  REQUEST_TYPES,
  canReviewEmployeeRequests,
  approveBankUpdateRequest,
  approveStatusChangeRequest,
  approvePhotoUpdateRequest,
  rejectEmployeeRequest,
} from '../../../services/employees/employeeRequestService';
import { useAuth } from '../../../app/contexts/AuthContext';
import {
  getTaskHistory,
  mergeUnifiedTimeline,
  groupTimelineByDate,
  createEmptyLookupMaps,
} from '../../../features/task-history';

/**
 * Parse structured employee approval JSON payload from task.description (if any).
 */
export function parseEmployeeRequestPayloads(description) {
  let bankUpdatePayload = null;
  let statusChangePayload = null;
  let photoUpdatePayload = null;

  if (
    description &&
    (description.includes('"BANK_UPDATE"') ||
      description.includes('"EMPLOYEE_DEACTIVATION"') ||
      description.includes('"EMPLOYEE_STATUS_CHANGE"') ||
      description.includes('"PROFILE_PHOTO_UPDATE"'))
  ) {
    try {
      const parsed = JSON.parse(description);
      if (parsed.type === REQUEST_TYPES.BANK_UPDATE) {
        bankUpdatePayload = parsed;
      } else if (parsed.type === REQUEST_TYPES.STATUS_CHANGE) {
        statusChangePayload = parsed;
      } else if (parsed.type === REQUEST_TYPES.DEACTIVATION) {
        statusChangePayload = {
          ...parsed,
          fromStatus: parsed.fromStatus || 'Active',
          targetStatus: 'Inactive',
        };
      } else if (parsed.type === REQUEST_TYPES.PROFILE_PHOTO_UPDATE) {
        photoUpdatePayload = parsed;
      }
    } catch {
      // Not valid JSON
    }
  }

  return { bankUpdatePayload, statusChangePayload, photoUpdatePayload };
}

/**
 * useSubmissionHistory
 *
 * Manages unified timeline loading (with race/abort guards), filter pills,
 * submission approval/rejection, and Maker-Checker employee request actions.
 */
export function useSubmissionHistory({ taskId, task, permissions = {}, currentUser = {}, onStatusUpdate, onCountLoad }) {
  const [submissions, setSubmissions] = useState([]);
  const [historyRows, setHistoryRows] = useState([]);
  const [lookupMaps, setLookupMaps] = useState(() => createEmptyLookupMaps());
  const [historyDegraded, setHistoryDegraded] = useState(false);
  const [activeFilter, setActiveFilter] = useState('all'); // 'all' | 'submissions' | 'changes'
  const [expandedId, setExpandedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(null);
  const [rejectionSubmission, setRejectionSubmission] = useState(null);

  const inFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  const fetchSeqRef = useRef(0);
  const autoExpandedTaskRef = useRef(null);
  const taskRef = useRef(task);
  const onCountLoadRef = useRef(onCountLoad);

  taskRef.current = task;
  onCountLoadRef.current = onCountLoad;

  const { fetchUserProfile, realUser, impersonatedUser, handleImpersonate } = useAuth() || {};
  const canReview = permissions.canUpdate || ['editor', 'admin'].includes(permissions.level);
  const taskUpdatedAt = task?.updated_at || task?.updatedAt || null;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setExpandedId(null);
    setActiveFilter('all');
    autoExpandedTaskRef.current = null;
  }, [taskId]);

  const fetchTimeline = useCallback(async ({ signal = null, silent = false } = {}) => {
    if (!taskId) {
      setLoading(false);
      return;
    }

    const seq = ++fetchSeqRef.current;
    if (!silent) setLoading(true);

    try {
      const [subResult, histResult] = await Promise.allSettled([
        getSubmissionsForTask(taskId),
        getTaskHistory(taskId, { task: taskRef.current, signal }),
      ]);

      if (!isMountedRef.current || signal?.aborted || seq !== fetchSeqRef.current) return;

      if (subResult.status === 'fulfilled') {
        const subData = Array.isArray(subResult.value) ? subResult.value : [];
        setSubmissions(subData);
        if (onCountLoadRef.current) onCountLoadRef.current(subData.length);

        if (subData.length > 0 && autoExpandedTaskRef.current !== taskId) {
          setExpandedId(`sub_${subData[0].id}`);
          autoExpandedTaskRef.current = taskId;
        }
      } else {
        console.error('Failed to load submissions:', subResult.reason);
      }

      if (histResult.status === 'fulfilled' && histResult.value) {
        setHistoryRows(Array.isArray(histResult.value.rows) ? histResult.value.rows : []);
        setLookupMaps(histResult.value.lookupMaps || createEmptyLookupMaps());
        setHistoryDegraded(Boolean(histResult.value.degraded));
      } else {
        if (histResult.status === 'rejected') {
          console.warn('[SubmissionHistory] History fetch degraded to submissions-only:', histResult.reason);
        }
        setHistoryRows([]);
        setLookupMaps(createEmptyLookupMaps());
        setHistoryDegraded(true);
      }
    } catch (err) {
      console.error('Failed to load task timeline:', err);
    } finally {
      if (isMountedRef.current && seq === fetchSeqRef.current && !silent) {
        setLoading(false);
      }
    }
  }, [taskId]);

  useEffect(() => {
    const controller = new AbortController();
    fetchTimeline({ signal: controller.signal });
    return () => controller.abort();
  }, [fetchTimeline, taskUpdatedAt]);

  const toggleExpand = useCallback((id) => {
    setExpandedId((prev) => (prev === id ? null : id));
  }, []);

  const formatDate = useCallback((dateStr) => {
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }, []);

  const getSubmitterName = useCallback((submission) => {
    const profile = submission?.submitted_by_profile;
    if (!profile) return 'Unknown';
    if (submission.submitted_by === currentUser?.id) return 'YOU';
    return profile.name || profile.email || 'Unknown';
  }, [currentUser?.id]);

  const unifiedTimeline = useMemo(
    () => mergeUnifiedTimeline({ submissions, historyRows, lookupMaps, task, currentUser }),
    [submissions, historyRows, lookupMaps, task, currentUser]
  );

  const changeCount = useMemo(
    () => unifiedTimeline.filter((item) => item.kind === 'history').length,
    [unifiedTimeline]
  );

  const filteredTimeline = useMemo(() => {
    if (activeFilter === 'submissions') {
      return unifiedTimeline.filter((item) => item.kind === 'submission');
    }
    if (activeFilter === 'changes') {
      return unifiedTimeline.filter((item) => item.kind === 'history');
    }
    return unifiedTimeline;
  }, [unifiedTimeline, activeFilter]);

  const groupedTimeline = useMemo(
    () => groupTimelineByDate(filteredTimeline),
    [filteredTimeline]
  );

  const { bankUpdatePayload, statusChangePayload, photoUpdatePayload } = useMemo(
    () => parseEmployeeRequestPayloads(task?.description),
    [task?.description]
  );

  const taskCreatorId = task?.createdBy || task?.created_by;
  const canReviewEmployeeReq = canReviewEmployeeRequests(currentUser) && (
    currentUser?.roleId === 'master_admin' ||
    (
      taskCreatorId !== currentUser?.id &&
      (bankUpdatePayload?.requestedBy || statusChangePayload?.requestedBy || photoUpdatePayload?.requestedBy) !== currentUser?.id
    )
  );

  const refreshActiveAuthProfile = useCallback(async () => {
    try {
      if (impersonatedUser?.id && typeof handleImpersonate === 'function') {
        await handleImpersonate(impersonatedUser.id);
      } else if (realUser?.id && typeof fetchUserProfile === 'function') {
        await fetchUserProfile(realUser.id);
      } else if (currentUser?.id && typeof fetchUserProfile === 'function') {
        await fetchUserProfile(currentUser.id);
      }
    } catch (e) {
      console.warn('[SubmissionHistory] Profile refresh after approval skipped:', e);
    }
  }, [impersonatedUser?.id, handleImpersonate, realUser?.id, currentUser?.id, fetchUserProfile]);

  const handleStatusUpdate = useCallback(async (submissionId, newStatus, reason = null) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setUpdating(submissionId);
    try {
      const updated = await updateSubmissionStatus(submissionId, newStatus, reason);
      setSubmissions((prev) =>
        prev.map((s) =>
          s.id === submissionId
            ? { ...s, status: updated.status, rejection_reason: updated.rejection_reason }
            : s
        )
      );
      setRejectionSubmission(null);
      if (onStatusUpdate) await onStatusUpdate(submissionId, newStatus);
      if (isMountedRef.current) await fetchTimeline({ silent: true });
    } catch (err) {
      alert(`Failed to ${newStatus}: ${err.message}`);
    } finally {
      inFlightRef.current = false;
      if (isMountedRef.current) setUpdating(null);
    }
  }, [onStatusUpdate, fetchTimeline]);

  // Unified Maker-Checker approval/rejection runner (replaces 3 duplicate handlers)
  const runEmployeeRequestAction = useCallback(async ({ key, status, approveFn, approvedMsg, rejectedMsg }) => {
    if (inFlightRef.current || !task?.id) return;
    inFlightRef.current = true;
    setUpdating(key);
    try {
      if (status === 'approved') {
        await approveFn(task.id);
      } else {
        await rejectEmployeeRequest(task.id);
      }
      await refreshActiveAuthProfile();
      alert(status === 'approved' ? approvedMsg : rejectedMsg);
      if (onStatusUpdate) await onStatusUpdate();
      if (isMountedRef.current) await fetchTimeline({ silent: true });
    } catch (err) {
      alert(`Action failed: ${err.message}`);
    } finally {
      inFlightRef.current = false;
      if (isMountedRef.current) setUpdating(null);
    }
  }, [task?.id, refreshActiveAuthProfile, onStatusUpdate, fetchTimeline]);

  const handleBankApproval = useCallback((status) => {
    if (!bankUpdatePayload) return;
    return runEmployeeRequestAction({
      key: 'bank_update',
      status,
      approveFn: approveBankUpdateRequest,
      approvedMsg: 'Bank Update Approved & Applied.',
      rejectedMsg: 'Bank Update Rejected.',
    });
  }, [bankUpdatePayload, runEmployeeRequestAction]);

  const handleStatusChangeApproval = useCallback((status) => {
    if (!statusChangePayload) return;
    const targetLabel = statusChangePayload.targetStatus || 'Inactive';
    return runEmployeeRequestAction({
      key: 'status_change',
      status,
      approveFn: approveStatusChangeRequest,
      approvedMsg: `Status Change Request Approved & Employee Marked ${targetLabel}.`,
      rejectedMsg: 'Status Change Request Rejected.',
    });
  }, [statusChangePayload, runEmployeeRequestAction]);

  const handlePhotoUpdateApproval = useCallback((status) => {
    if (!photoUpdatePayload) return;
    return runEmployeeRequestAction({
      key: 'photo_update',
      status,
      approveFn: approvePhotoUpdateRequest,
      approvedMsg: 'Profile Picture Update Approved & Applied.',
      rejectedMsg: 'Profile Picture Update Rejected.',
    });
  }, [photoUpdatePayload, runEmployeeRequestAction]);

  const handleAttendanceActionComplete = useCallback(async () => {
    if (onStatusUpdate) await onStatusUpdate();
    if (isMountedRef.current) await fetchTimeline({ silent: true });
  }, [onStatusUpdate, fetchTimeline]);

  return {
    submissions,
    historyDegraded,
    activeFilter,
    setActiveFilter,
    expandedId,
    loading,
    updating,
    rejectionSubmission,
    setRejectionSubmission,
    canReview,
    canReviewEmployeeReq,
    unifiedTimeline,
    changeCount,
    filteredTimeline,
    groupedTimeline,
    bankUpdatePayload,
    statusChangePayload,
    photoUpdatePayload,
    toggleExpand,
    formatDate,
    getSubmitterName,
    handleStatusUpdate,
    handleBankApproval,
    handleStatusChangeApproval,
    handlePhotoUpdateApproval,
    handleAttendanceActionComplete,
  };
}
