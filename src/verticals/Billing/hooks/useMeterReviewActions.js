import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { getEffectivePartner } from '../../../services/billing/billingMeterReadingsService';
import {
  billingMeterApprovalService,
  isSelfSubmission,
  hasCheckerModification,
  computePreviewUnits,
  parseApprovalRpcError,
} from '../../../services/billing/billingMeterApprovalService';
import { buildActivePartnerOptions, getReadingStatusMeta } from '../utils/billingFormatters';

/**
 * State, prior-reading context, Maker-Checker validation, queue navigation,
 * keyboard shortcuts, and review/reopen/accept-anomaly mutations for MeterReviewDrawer.
 */
export function useMeterReviewActions({
  reading = null,
  queue = [],
  partners = [],
  user = null,
  onClose,
  onReviewed = null,
  onSelectReading = null,
} = {}) {
  const isMasterAdmin = user?.roleId === 'master_admin';
  const isPending = reading?.status === 'pending_approval';
  const isApproved = reading?.status === 'approved';
  const selfSubmitted = isSelfSubmission(reading, user?.id);

  // Prior approved reading context
  const [priorReading, setPriorReading] = useState(null);

  // Checker editable fields
  const [approvedReadingInput, setApprovedReadingInput] = useState('');
  const [approvedPartnerId, setApprovedPartnerId] = useState('');
  const [isMeterReset, setIsMeterReset] = useState(false);
  const [correctionReason, setCorrectionReason] = useState('');
  const [allowSelfOverride, setAllowSelfOverride] = useState(false);

  // Reject / Request Revision / Re-open / Accept Anomaly inline prompt mode
  const [actionMode, setActionMode] = useState(null);
  const [actionReason, setActionReason] = useState('');
  const reasonPanelRef = useRef(null);
  // Latest row returned after accepting anomalies (parent keeps the old row until it re-fetches)
  const [acceptedOverride, setAcceptedOverride] = useState(null);

  // Async submission state
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Reset form state whenever the active reading changes
  useEffect(() => {
    if (!reading) return;
    setApprovedReadingInput(
      reading.approved_reading !== null && reading.approved_reading !== undefined
        ? String(reading.approved_reading)
        : reading.submitted_reading !== null && reading.submitted_reading !== undefined
          ? String(reading.submitted_reading)
          : ''
    );
    setApprovedPartnerId(
      reading.approved_tentative_partner_id || reading.tentative_partner_id || ''
    );
    setIsMeterReset(Boolean(reading.is_meter_reset));
    setCorrectionReason(reading.correction_reason || '');
    setAllowSelfOverride(false);
    setAcceptedOverride(null);
    setActionMode(null);
    setActionReason('');
    setErrorMsg('');
    setSuccessMsg('');
  }, [reading]);

  // Load latest prior approved reading for accurate previous-reading display
  useEffect(() => {
    if (!reading?.meter_id || !reading?.reading_date) {
      setPriorReading(null);
      return;
    }
    let cancelled = false;
    billingMeterApprovalService
      .getLatestPriorApprovedReading(reading.meter_id, reading.reading_date)
      .then((res) => {
        if (!cancelled) setPriorReading(res);
      })
      .catch(() => {
        if (!cancelled) setPriorReading(null);
      });
    return () => {
      cancelled = true;
    };
  }, [reading?.id, reading?.meter_id, reading?.reading_date]);

  const currentQueueIndex = useMemo(() => {
    if (!reading || !queue.length) return -1;
    return queue.findIndex((r) => r.id === reading.id);
  }, [reading, queue]);

  const nextReadingInQueue = useMemo(() => {
    if (currentQueueIndex === -1 || queue.length <= 1) return null;
    return queue[currentQueueIndex + 1] || queue[0] || null;
  }, [currentQueueIndex, queue]);

  const prevReadingInQueue = useMemo(() => {
    if (currentQueueIndex === -1 || queue.length <= 1) return null;
    return queue[currentQueueIndex - 1] || queue[queue.length - 1] || null;
  }, [currentQueueIndex, queue]);

  const effectivePrevValue = useMemo(() => {
    if (priorReading) {
      return priorReading.approved_reading ?? priorReading.submitted_reading ?? null;
    }
    return reading?.previous_reading ?? null;
  }, [priorReading, reading?.previous_reading]);

  const meterMultiplier = Number(reading?.meter?.multiplier || 1);
  const meterUnit = reading?.meter?.unit || 'kWh';

  const previewUnits = useMemo(
    () =>
      computePreviewUnits({
        approvedReading: approvedReadingInput,
        previousReading: effectivePrevValue,
        multiplier: meterMultiplier,
        isMeterReset,
      }),
    [approvedReadingInput, effectivePrevValue, meterMultiplier, isMeterReset]
  );

  const wasModified = useMemo(
    () =>
      hasCheckerModification(reading, {
        approvedReading: approvedReadingInput,
        approvedPartnerId,
      }),
    [reading, approvedReadingInput, approvedPartnerId]
  );

  const partnerOptions = useMemo(
    () => buildActivePartnerOptions(partners),
    [partners]
  );

  const isUnlistedFlag = reading?.entry_type === 'unlisted_meter_flag' && !reading?.meter_id;
  const selfBlocked = selfSubmitted && (!isMasterAdmin || !allowSelfOverride);

  const handleDecision = useCallback(
    async (decision, { advanceToNext = false } = {}) => {
      if (!reading || submitting) return;
      setErrorMsg('');
      setSuccessMsg('');

      if (decision === 'approved') {
        if (selfBlocked) {
          setErrorMsg('Maker-Checker rule: Another reviewer must approve your submission.');
          return;
        }
        if (isUnlistedFlag) {
          setErrorMsg('Cannot approve an unlisted meter flag without a linked meter. Request revision or reject with notes.');
          return;
        }
        if (
          approvedReadingInput === '' ||
          !Number.isFinite(Number(approvedReadingInput)) ||
          Number(approvedReadingInput) < 0
        ) {
          setErrorMsg('Enter a valid non-negative meter reading value before approving.');
          return;
        }
        if (wasModified && !correctionReason.trim()) {
          setErrorMsg('Please enter a short Correction Reason explaining your change.');
          return;
        }
      } else if (decision === 'revision_requested' || decision === 'rejected') {
        if (!actionReason.trim()) {
          setErrorMsg(
            decision === 'revision_requested'
              ? 'Please enter a note telling the operator what to retake or fix.'
              : 'Please enter a rejection reason.'
          );
          return;
        }
      }

      setSubmitting(true);
      try {
        const updated = await billingMeterApprovalService.reviewReading({
          readingId: reading.id,
          decision,
          approvedReading: decision === 'approved' ? Number(approvedReadingInput) : null,
          approvedPartnerId: decision === 'approved' ? approvedPartnerId || null : null,
          reason: decision === 'approved' ? correctionReason.trim() : actionReason.trim(),
          isMeterReset: decision === 'approved' ? isMeterReset : null,
          allowSelfOverride: decision === 'approved' && selfSubmitted && isMasterAdmin && allowSelfOverride,
          actorUser: user,
        });

        await onReviewed?.(updated, decision);

        if (advanceToNext && nextReadingInQueue && nextReadingInQueue.id !== reading.id && onSelectReading) {
          onSelectReading(nextReadingInQueue);
        } else {
          onClose?.();
        }
      } catch (err) {
        const parsed = parseApprovalRpcError(err);
        setErrorMsg(parsed.message);
        if (parsed.code === 'ALREADY_PROCESSED') {
          await onReviewed?.(null, 'refresh');
        }
      } finally {
        setSubmitting(false);
      }
    },
    [
      reading,
      submitting,
      selfBlocked,
      isUnlistedFlag,
      approvedReadingInput,
      wasModified,
      correctionReason,
      actionReason,
      approvedPartnerId,
      isMeterReset,
      selfSubmitted,
      isMasterAdmin,
      allowSelfOverride,
      user,
      onReviewed,
      nextReadingInQueue,
      onSelectReading,
      onClose,
    ]
  );

  const handleReopen = useCallback(async () => {
    if (!reading || submitting) return;
    if (!actionReason.trim()) {
      setErrorMsg('A reason is required to re-open an approved meter reading.');
      return;
    }
    setErrorMsg('');
    setSubmitting(true);
    try {
      const updated = await billingMeterApprovalService.reopenReading({
        readingId: reading.id,
        reason: actionReason.trim(),
        actorUser: user,
      });
      setSuccessMsg('Reading re-opened and moved back to Pending Approval.');
      await onReviewed?.(updated, 'reopened');
      setActionMode(null);
      setActionReason('');
    } catch (err) {
      setErrorMsg(parseApprovalRpcError(err).message);
    } finally {
      setSubmitting(false);
    }
  }, [reading, submitting, actionReason, user, onReviewed]);

  // Accept the active anomaly flags on this reading (mandatory reason, audited in the RPC)
  const handleAcceptAnomalies = useCallback(async () => {
    if (!reading || submitting) return;
    if (!actionReason.trim()) {
      setErrorMsg('Please enter a reason for accepting this anomaly.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);
    try {
      const updated = await billingMeterApprovalService.acceptAnomalies({
        readingId: reading.id,
        reason: actionReason.trim(),
        // Approved rows have no override switch; Master Admin self-accept is audited via the reason + event log
        allowSelfOverride: selfSubmitted && isMasterAdmin && (allowSelfOverride || !isPending),
        actorUser: user,
      });
      setAcceptedOverride(updated || null);
      setSuccessMsg('Anomaly accepted. It will no longer be flagged on this reading.');
      setActionMode(null);
      setActionReason('');
      await onReviewed?.(updated, 'anomalies_accepted');
    } catch (err) {
      setErrorMsg(parseApprovalRpcError(err).message);
    } finally {
      setSubmitting(false);
    }
  }, [
    reading,
    submitting,
    actionReason,
    selfSubmitted,
    isMasterAdmin,
    allowSelfOverride,
    isPending,
    user,
    onReviewed,
  ]);

  // Fast keyboard shortcut: Ctrl/Cmd + Enter approves and advances to next pending reading
  useEffect(() => {
    if (!reading || !isPending) return undefined;
    const handleKeyDown = (e) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key === 'Enter' &&
        !submitting &&
        !selfBlocked &&
        !isUnlistedFlag &&
        !actionMode
      ) {
        e.preventDefault();
        handleDecision('approved', { advanceToNext: true });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [reading, isPending, submitting, selfBlocked, isUnlistedFlag, actionMode, handleDecision]);

  // Bring the inline reason box into view and focus its textarea whenever an action mode opens
  useEffect(() => {
    if (!actionMode) return undefined;
    const frame = requestAnimationFrame(() => {
      const panel = reasonPanelRef.current;
      if (!panel) return;
      panel.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      panel.querySelector('textarea')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [actionMode]);

  const openActionMode = useCallback((mode, { clearReason = false } = {}) => {
    setActionMode(mode);
    if (clearReason) setActionReason('');
    setErrorMsg('');
  }, []);

  const cancelActionMode = useCallback(() => {
    setActionMode(null);
    setActionReason('');
  }, []);

  const flagSource = acceptedOverride || reading;
  const anomalies = Array.isArray(flagSource?.anomaly_flags) ? flagSource.anomaly_flags : [];
  const acceptedFlags = Array.isArray(flagSource?.accepted_anomaly_flags)
    ? flagSource.accepted_anomaly_flags
    : [];
  const canAcceptAnomalies = anomalies.length > 0 && (isPending || isApproved);
  const statusMeta = getReadingStatusMeta(reading?.status);
  const effectivePartner = getEffectivePartner(reading);
  const hasNext = Boolean(reading && nextReadingInQueue && nextReadingInQueue.id !== reading.id);
  const verifiedNumber =
    approvedReadingInput !== '' && Number.isFinite(Number(approvedReadingInput))
      ? Number(approvedReadingInput)
      : null;

  return {
    isMasterAdmin,
    isPending,
    isApproved,
    selfSubmitted,
    isUnlistedFlag,
    selfBlocked,
    priorReading,
    approvedReadingInput,
    setApprovedReadingInput,
    approvedPartnerId,
    setApprovedPartnerId,
    isMeterReset,
    setIsMeterReset,
    correctionReason,
    setCorrectionReason,
    allowSelfOverride,
    setAllowSelfOverride,
    actionMode,
    actionReason,
    setActionReason,
    reasonPanelRef,
    submitting,
    errorMsg,
    successMsg,
    currentQueueIndex,
    nextReadingInQueue,
    prevReadingInQueue,
    effectivePrevValue,
    meterMultiplier,
    meterUnit,
    previewUnits,
    wasModified,
    partnerOptions,
    flagSource,
    anomalies,
    acceptedFlags,
    canAcceptAnomalies,
    statusMeta,
    effectivePartner,
    hasNext,
    verifiedNumber,
    handleDecision,
    handleReopen,
    handleAcceptAnomalies,
    openActionMode,
    cancelActionMode,
  };
}
