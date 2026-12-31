// @prod-critical
import { useState, useEffect, useMemo, useCallback } from 'react';
import { billingMeterService, getMappedMachines } from '../../../services/billing/billingMeterService';
import { billingPartnerService } from '../../../services/billing/billingPartnerService';
import { findHubMeterByNumber } from '../../../services/billing/billingMeterApprovalService';
import {
  billingMeterCaptureService,
  readConfirmedCaptureHubId,
  saveConfirmedCaptureHubId,
  getMidnightMonthEndContextIST,
  evaluateReadingSanity,
  generateClientSubmissionId,
  copyTextToClipboard,
  shareCaptureToWhatsapp,
} from '../../../services/billing/billingMeterCaptureService';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const formatShortCaptureDate = (iso) => {
  const [y, m, d] = String(iso || '').split('-');
  const monthName = MONTHS_SHORT[Number(m) - 1];
  return y && monthName && d ? `${Number(d)} ${monthName} ${y}` : iso || '—';
};

const getPartnerSortKey = (meter) =>
  (meter?.default_partner?.partner_name || meter?.default_partner?.partner_code || '').trim();

const compareMetersByPartner = (a, b) => {
  const pa = getPartnerSortKey(a);
  const pb = getPartnerSortKey(b);
  if (pa && !pb) return -1;
  if (!pa && pb) return 1;
  const partnerCmp = pa.localeCompare(pb, undefined, { numeric: true, sensitivity: 'base' });
  if (partnerCmp !== 0) return partnerCmp;
  // Order by meter_code while keeping serial_number as the primary display text
  const ma = String(a?.meter_code || a?.serial_number || '');
  const mb = String(b?.meter_code || b?.serial_number || '');
  return ma.localeCompare(mb, undefined, { numeric: true, sensitivity: 'base' });
};

const createEmptySession = (overrides = {}) => ({
  step: 'list',
  selectedMeter: null,
  isUnlistedMode: false,
  unlistedMeterNumber: '',
  replacePendingId: null,
  photoFile: null,
  photoPreviewUrl: '',
  captureSource: 'camera',
  readingInput: '',
  partnerId: '',
  isMeterReset: false,
  unableToRead: false,
  notes: '',
  clientSubmissionId: generateClientSubmissionId(),
  formError: '',
  savedResult: null,
  ...overrides,
});

/**
 * useMeterReadingCapture
 *
 * Encapsulates hub boot, localStorage hub persistence, meter workspace loading,
 * active capture session state, sanity evaluation, reading submission, and
 * WhatsApp/clipboard sharing for MeterReadingCapture.
 */
export function useMeterReadingCapture({
  user = null,
  canReview = false,
  controlledSearch,
  controlledOnSearchChange,
}) {
  const [hubs, setHubs] = useState([]);
  const [partners, setPartners] = useState([]);
  const [loadingBoot, setLoadingBoot] = useState(true);
  const [bootError, setBootError] = useState('');

  // One-time confirmed hub state (read localStorage once)
  const initialHubId = useMemo(() => readConfirmedCaptureHubId(), []);
  const [confirmedHubId, setConfirmedHubId] = useState(initialHubId);
  const [pickingHub, setPickingHub] = useState(!initialHubId);
  const [hubDraftId, setHubDraftId] = useState(initialHubId);

  // Reading date strictly in IST
  const midnightCtx = useMemo(() => getMidnightMonthEndContextIST(), []);
  const [readingDate, setReadingDate] = useState(midnightCtx.todayIST);

  // Hub workspace data
  const [meters, setMeters] = useState([]);
  const [capturedByMeterId, setCapturedByMeterId] = useState(() => new Map());
  const [previousByMeterId, setPreviousByMeterId] = useState(() => new Map());
  const [loadingHub, setLoadingHub] = useState(false);
  const [hubError, setHubError] = useState('');

  // Meter list filter & search (supports controlled bottom-bar search on mobile)
  const [listFilter, setListFilter] = useState('remaining');
  const [internalSearch, setInternalSearch] = useState('');
  const search = controlledSearch !== undefined ? controlledSearch : internalSearch;
  const setSearch = controlledOnSearchChange || setInternalSearch;

  // Active capture session state
  const [session, setSession] = useState(() => createEmptySession());
  const [submitting, setSubmitting] = useState(false);
  const [shareFeedback, setShareFeedback] = useState(null);

  const patchSession = useCallback(
    (patch) => setSession((prev) => ({ ...prev, ...patch })),
    []
  );

  const {
    selectedMeter,
    isUnlistedMode,
    unlistedMeterNumber,
    replacePendingId,
    photoFile,
    photoPreviewUrl,
    captureSource,
    readingInput,
    partnerId,
    isMeterReset,
    unableToRead,
    notes,
    clientSubmissionId,
  } = session;

  const confirmedHub = useMemo(
    () => hubs.find((h) => h.id === confirmedHubId) || null,
    [hubs, confirmedHubId]
  );

  const draftedHub = useMemo(
    () => hubs.find((h) => h.id === hubDraftId) || null,
    [hubs, hubDraftId]
  );

  const groupedHubs = useMemo(() => {
    const groups = new Map();
    hubs.forEach((hub) => {
      const city = hub.city || 'Other';
      if (!groups.has(city)) groups.set(city, []);
      groups.get(city).push(hub);
    });
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [hubs]);

  const partnerById = useMemo(() => {
    const map = new Map();
    partners.forEach((p) => map.set(p.id, p));
    return map;
  }, [partners]);

  // Clean up object URL on photo change / unmount to avoid memory leaks
  useEffect(() => () => {
    if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreviewUrl);
    }
  }, [photoPreviewUrl]);

  // Load physical hubs & active partners once
  useEffect(() => {
    let active = true;
    const boot = async () => {
      setLoadingBoot(true);
      setBootError('');
      try {
        const [hubList, partnerList] = await Promise.all([
          billingMeterService.listPhysicalHubs(),
          billingPartnerService.listPartners({ includeInactive: false }),
        ]);
        if (!active) return;
        setHubs(hubList);
        setPartners(partnerList);

        const savedId = readConfirmedCaptureHubId();
        if (savedId && !hubList.some((h) => h.id === savedId)) {
          saveConfirmedCaptureHubId('');
          setConfirmedHubId('');
          setHubDraftId('');
          setPickingHub(true);
        }
      } catch (err) {
        if (!active) return;
        setBootError(err.message || 'Failed to load hubs and partners.');
      } finally {
        if (active) setLoadingBoot(false);
      }
    };
    boot();
    return () => {
      active = false;
    };
  }, []);

  const loadHubWorkspace = useCallback(async () => {
    if (!confirmedHubId || pickingHub) return;
    setLoadingHub(true);
    setHubError('');
    try {
      const ws = await billingMeterCaptureService.loadHubCaptureWorkspace({
        hubId: confirmedHubId,
        readingDate,
      });
      setMeters(ws.meters);
      setCapturedByMeterId(ws.capturedByMeterId);
      setPreviousByMeterId(ws.previousByMeterId);
    } catch (err) {
      setHubError(err.message || 'Failed to load hub meters.');
    } finally {
      setLoadingHub(false);
    }
  }, [confirmedHubId, pickingHub, readingDate]);

  useEffect(() => {
    loadHubWorkspace();
  }, [loadHubWorkspace]);

  const resetCaptureSession = useCallback(() => {
    setSession(createEmptySession());
    setShareFeedback(null);
  }, []);

  const handleConfirmHub = useCallback(() => {
    if (!hubDraftId) return;
    saveConfirmedCaptureHubId(hubDraftId);
    setConfirmedHubId(hubDraftId);
    setPickingHub(false);
    resetCaptureSession();
  }, [hubDraftId, resetCaptureSession]);

  const handleOpenHubSwitcher = useCallback(() => {
    setHubDraftId(confirmedHubId);
    setPickingHub(true);
  }, [confirmedHubId]);

  const startMeterCapture = useCallback((meter) => {
    const existingToday = capturedByMeterId.get(meter.id);
    if (existingToday?.status === 'approved') {
      setShareFeedback({
        type: 'info',
        message: 'Already approved for this date — contact Master Admin to re-open if a correction is needed.',
      });
      return;
    }

    setShareFeedback(null);
    setSession(
      createEmptySession({
        step: 'photo',
        selectedMeter: meter,
        replacePendingId:
          existingToday?.status === 'pending_approval' || existingToday?.status === 'revision_requested'
            ? existingToday.id
            : null,
        partnerId: meter.default_tentative_partner_id || '',
      })
    );
  }, [capturedByMeterId]);

  const startUnlistedCapture = useCallback(() => {
    setShareFeedback(null);
    setSession(createEmptySession({ step: 'photo', isUnlistedMode: true }));
  }, []);

  const handlePhotoSelected = useCallback((file, source) => {
    if (!file) return;
    const previewUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : '';
    patchSession({
      photoFile: file,
      captureSource: source,
      photoPreviewUrl: previewUrl,
      formError: '',
      step: 'review',
    });
  }, [patchSession]);

  const prevInfo = selectedMeter ? previousByMeterId.get(selectedMeter.id) || null : null;
  const parsedCurrent = readingInput.trim() === '' ? null : Number(readingInput.replace(/,/g, '').trim());
  const matchedExistingMeter = useMemo(
    () => (isUnlistedMode ? findHubMeterByNumber(meters, unlistedMeterNumber) : null),
    [isUnlistedMode, meters, unlistedMeterNumber]
  );

  const handleSwitchToExistingMeter = useCallback(
    (meter) => {
      if (!meter) return;
      const existingToday = capturedByMeterId.get(meter.id);
      if (existingToday?.status === 'approved') {
        patchSession({
          formError: 'Already approved for this date — contact Master Admin to re-open if a correction is needed.',
        });
        return;
      }
      patchSession({
        isUnlistedMode: false,
        selectedMeter: meter,
        unlistedMeterNumber: '',
        replacePendingId:
          existingToday?.status === 'pending_approval' || existingToday?.status === 'revision_requested'
            ? existingToday.id
            : null,
        partnerId: meter.default_tentative_partner_id || partnerId || '',
        formError: '',
      });
    },
    [capturedByMeterId, partnerId, patchSession]
  );

  const sanity = useMemo(() => {
    if (unableToRead || isUnlistedMode) {
      return { unitsConsumed: null, anomalyFlags: [], warnings: [] };
    }
    return evaluateReadingSanity({
      readingValue: parsedCurrent,
      previousReading: prevInfo?.value ?? null,
      multiplier: selectedMeter?.multiplier ?? 1,
      isMeterReset,
      recentUnits: prevInfo?.unitsConsumed ?? null,
      readingDate,
    });
  }, [unableToRead, isUnlistedMode, parsedCurrent, prevInfo, selectedMeter, isMeterReset, readingDate]);

  const handleSubmitReading = async (e) => {
    e.preventDefault();
    patchSession({ formError: '' });
    if (isUnlistedMode && matchedExistingMeter) {
      const existingCode = matchedExistingMeter.serial_number || matchedExistingMeter.meter_code;
      patchSession({
        formError: `Meter ${existingCode} is already listed in ${confirmedHub?.hub_code || 'this hub'}. Tap "Switch to ${existingCode}" above to submit under the existing meter.`,
      });
      return;
    }
    setSubmitting(true);
    try {
      const effectiveUnable = canReview && unableToRead;
      const effectiveReset = canReview && isMeterReset;
      const entryType = isUnlistedMode
        ? 'unlisted_meter_flag'
        : effectiveUnable
          ? 'unable_to_read'
          : 'standard';

      const selectedPartner = partnerId ? partnerById.get(partnerId) || null : null;
      const result = await billingMeterCaptureService.submitOperatorReading({
        hub: confirmedHub,
        meter: selectedMeter,
        partner: selectedPartner,
        unlistedMeterNumber,
        readingDate,
        entryType,
        readingValue: effectiveUnable ? null : readingInput,
        previousReading: prevInfo?.value ?? null,
        recentUnits: prevInfo?.unitsConsumed ?? null,
        isMeterReset: effectiveReset,
        notes,
        photoFile,
        captureSource,
        clientSubmissionId,
        replacePendingReadingId: replacePendingId,
        submittedBy: user?.id || null,
        operatorName: user?.name || user?.fullName || user?.email || '',
      });

      patchSession({ savedResult: result, step: 'done' });
      loadHubWorkspace();
    } catch (err) {
      patchSession({ formError: err.message || 'Failed to save meter reading.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleShareWhatsapp = useCallback(async (caption, fileForShare, readingId) => {
    const res = await shareCaptureToWhatsapp({ caption, photoFile: fileForShare });
    if (res.shared || res.method === 'clipboard_only') {
      await billingMeterCaptureService.recordWhatsappShared({
        readingId,
        actorId: user?.id || null,
        method: res.method,
      });
    }

    if (res.method === 'native_files') {
      setShareFeedback({
        type: 'success',
        message: res.clipboardCopied
          ? 'Shared! Caption also copied — tap Paste if WhatsApp left it blank.'
          : 'Shared to WhatsApp.',
      });
    } else if (res.method === 'native_text') {
      setShareFeedback({ type: 'success', message: 'Caption shared to WhatsApp.' });
    } else if (res.method === 'whatsapp_deeplink') {
      setShareFeedback({
        type: res.apkUpdateNeeded ? 'info' : 'success',
        message: res.apkUpdateNeeded
          ? 'Opening WhatsApp (text only). To share meter photos directly, open Profile → Install APK Update.'
          : res.clipboardCopied
            ? 'Opening WhatsApp with caption (also copied to clipboard).'
            : 'Opening WhatsApp with caption.',
      });
    } else if (res.method === 'cancelled') {
      setShareFeedback({
        type: 'info',
        message: res.clipboardCopied ? 'Share cancelled — caption is still copied to clipboard.' : 'Share cancelled.',
      });
    } else {
      setShareFeedback({
        type: res.clipboardCopied ? 'success' : 'error',
        message: res.clipboardCopied
          ? 'Searchable caption copied — paste directly into your WhatsApp hub group.'
          : 'Could not open WhatsApp share. Copy the caption below manually.',
      });
    }
  }, [user?.id]);

  const handleCopyCaption = useCallback(async (caption) => {
    const copied = await copyTextToClipboard(caption);
    setShareFeedback(
      copied
        ? { type: 'success', message: 'Searchable caption copied to clipboard.' }
        : { type: 'info', message: 'Clipboard unavailable on this browser — select and copy text above.' }
    );
  }, []);

  const { remainingCount, capturedCount, filteredMeters } = useMemo(() => {
    const q = search.trim().toLowerCase();
    let rem = 0;
    let cap = 0;
    meters.forEach((m) => {
      if (capturedByMeterId.has(m.id)) cap += 1;
      else rem += 1;
    });

    const list = meters.filter((m) => {
      const isCaptured = capturedByMeterId.has(m.id);
      if (listFilter === 'remaining' && isCaptured) return false;
      if (listFilter === 'captured' && !isCaptured) return false;

      if (!q) return true;
      const machines = getMappedMachines(m).join(' ').toLowerCase();
      const haystack = [
        m.serial_number,
        m.meter_code,
        m.meter_label,
        m.meter_group,
        m.default_partner?.partner_code,
        m.default_partner?.partner_name,
        machines,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    }).sort(compareMetersByPartner);

    return { remainingCount: rem, capturedCount: cap, filteredMeters: list };
  }, [meters, capturedByMeterId, listFilter, search]);

  return {
    partners,
    loadingBoot,
    bootError,
    pickingHub,
    setPickingHub,
    hubDraftId,
    setHubDraftId,
    confirmedHub,
    draftedHub,
    groupedHubs,
    midnightCtx,
    readingDate,
    setReadingDate,
    meters,
    capturedByMeterId,
    previousByMeterId,
    loadingHub,
    hubError,
    listFilter,
    setListFilter,
    search,
    setSearch,
    session,
    patchSession,
    submitting,
    shareFeedback,
    prevInfo,
    matchedExistingMeter,
    handleSwitchToExistingMeter,
    sanity,
    remainingCount,
    capturedCount,
    filteredMeters,
    loadHubWorkspace,
    resetCaptureSession,
    handleConfirmHub,
    handleOpenHubSwitcher,
    startMeterCapture,
    startUnlistedCapture,
    handlePhotoSelected,
    handleSubmitReading,
    handleShareWhatsapp,
    handleCopyCaption,
  };
}
