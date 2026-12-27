import React, { useState, useEffect, useMemo, useCallback } from 'react';
import StatusMsg from '../../components/ui/StatusMsg';
import { IconWarning, IconChevronDown, IconMapPin } from '../../components/ui/Icons';
import { billingMeterService, getMappedMachines } from '../../services/billing/billingMeterService';
import { billingPartnerService } from '../../services/billing/billingPartnerService';
import {
  billingMeterCaptureService,
  readConfirmedCaptureHubId,
  saveConfirmedCaptureHubId,
  getMidnightMonthEndContextIST,
  evaluateReadingSanity,
  generateClientSubmissionId,
  copyTextToClipboard,
  shareCaptureToWhatsapp,
} from '../../services/billing/billingMeterCaptureService';
import CaptureHubPicker from './components/capture/CaptureHubPicker';
import CaptureMeterList from './components/capture/CaptureMeterList';
import CapturePhotoStep from './components/capture/CapturePhotoStep';
import CaptureReviewForm from './components/capture/CaptureReviewForm';
import CaptureDoneStep from './components/capture/CaptureDoneStep';
import '../../styles/ManagementForms.css';
import './BillingDirectory.css';
import './MeterReadingCapture.css';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const formatShortDate = (iso) => {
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
  const ma = String(a?.serial_number || a?.meter_code || '');
  const mb = String(b?.serial_number || b?.meter_code || '');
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
 * MeterReadingCapture (Sub-Runbook 1C)
 *
 * Mobile-first ground operator capture workflow:
 *   1. One-time hub confirmation (stored in localStorage, NOT employee.hub_id)
 *   2. Select meter number from ONLY active meters in that hub (or "Meter not listed?")
 *   3. Capture meter photo (rear camera + gallery fallback)
 *   4. Review pre-filled Hub/Meter/Partner/Prev Reading, type current reading & Submit
 *   5. Share to WhatsApp with laptop-searchable caption (clipboard-backed)
 *
 * Saves strictly to Supabase (billing_meter_readings + billing-meter-photos).
 * Zero Google Sheets writes and zero Zoho API calls.
 */
const MeterReadingCapture = ({
  user = null,
  canReview = false,
  search: controlledSearch,
  onSearchChange: controlledOnSearchChange,
  hideInlineSearch = false,
}) => {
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

  // Active capture session state (single object eliminates 16-setter reset boilerplate)
  const [session, setSession] = useState(() => createEmptySession());
  const [submitting, setSubmitting] = useState(false);
  const [shareFeedback, setShareFeedback] = useState(null);

  const patchSession = useCallback(
    (patch) => setSession((prev) => ({ ...prev, ...patch })),
    []
  );

  const {
    step,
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
    formError,
    savedResult,
  } = session;

  const confirmedHub = useMemo(
    () => hubs.find((h) => h.id === confirmedHubId) || null,
    [hubs, confirmedHubId]
  );

  const draftedHub = useMemo(
    () => hubs.find((h) => h.id === hubDraftId) || null,
    [hubs, hubDraftId]
  );

  // Group hubs by city for the compact hub-code matrix (mirrors HubSelector in tasks)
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
  useEffect(() => {
    return () => {
      if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(photoPreviewUrl);
      }
    };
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

        // If saved hubId no longer exists in physical hubs, prompt confirmation again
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

  // Load ONLY active meters for the confirmed hub + today's captured map + prior readings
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

  const handleConfirmHub = () => {
    if (!hubDraftId) return;
    saveConfirmedCaptureHubId(hubDraftId);
    setConfirmedHubId(hubDraftId);
    setPickingHub(false);
    resetCaptureSession();
  };

  const handleOpenHubSwitcher = () => {
    setHubDraftId(confirmedHubId);
    setPickingHub(true);
  };

  const startMeterCapture = (meter) => {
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
  };

  const startUnlistedCapture = () => {
    setShareFeedback(null);
    setSession(createEmptySession({ step: 'photo', isUnlistedMode: true }));
  };

  const handlePhotoSelected = (file, source) => {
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
  };

  const prevInfo = selectedMeter ? previousByMeterId.get(selectedMeter.id) || null : null;
  const parsedCurrent = readingInput.trim() === '' ? null : Number(readingInput.replace(/,/g, '').trim());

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

  const handleShareWhatsapp = async (caption, fileForShare, readingId) => {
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
      setShareFeedback({
        type: 'success',
        message: 'Caption shared to WhatsApp.',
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
  };

  const handleCopyCaption = async (caption) => {
    const copied = await copyTextToClipboard(caption);
    setShareFeedback(
      copied
        ? { type: 'success', message: 'Searchable caption copied to clipboard.' }
        : { type: 'info', message: 'Clipboard unavailable on this browser — select and copy text above.' }
    );
  };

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

  if (loadingBoot) {
    return (
      <div className="meter-capture-shell">
        <div className="meter-capture-card billing-empty-state">Loading hubs and partners…</div>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="meter-capture-shell">
        <StatusMsg msg={{ type: 'error', text: bootError }} />
      </div>
    );
  }

  if (pickingHub || !confirmedHub) {
    return (
      <CaptureHubPicker
        groupedHubs={groupedHubs}
        hubDraftId={hubDraftId}
        draftedHub={draftedHub}
        confirmedHub={confirmedHub}
        onSelectHubDraft={setHubDraftId}
        onConfirmHub={handleConfirmHub}
        onCancel={() => setPickingHub(false)}
      />
    );
  }

  const meterDisplayNumber = isUnlistedMode
    ? (unlistedMeterNumber || 'Unlisted Meter')
    : (selectedMeter?.serial_number || selectedMeter?.meter_code || '—');

  return (
    <div className="meter-capture-shell">
      {/* Single-row slim context bar: equal-scale Hub Code switcher + Reading Date */}
      <div className="meter-capture-topbar">
        <button
          type="button"
          className="meter-capture-topbar__chip meter-capture-topbar__chip--hub"
          onClick={handleOpenHubSwitcher}
          title={`${confirmedHub.name} — Change Hub`}
          aria-label={`Change Hub (${confirmedHub.hub_code || confirmedHub.name})`}
        >
          <IconMapPin size={15} aria-hidden="true" />
          <span className="meter-capture-topbar__value">
            {confirmedHub.hub_code || confirmedHub.name}
          </span>
          <IconChevronDown size={14} aria-hidden="true" />
        </button>

        <label className="meter-capture-topbar__chip" htmlFor="capture-reading-date">
          <span className="meter-capture-topbar__value">
            {formatShortDate(readingDate)}
          </span>
          <IconChevronDown size={14} aria-hidden="true" />
          <input
            id="capture-reading-date"
            type="date"
            className="meter-capture-date-input"
            aria-label="Reading date (IST)"
            value={readingDate}
            max={midnightCtx.todayIST}
            onClick={(e) => {
              try {
                e.currentTarget.showPicker?.();
              } catch {
                // Fallback to native input click behavior on browsers without showPicker
              }
            }}
            onChange={(e) => {
              if (e.target.value) setReadingDate(e.target.value);
            }}
          />
        </label>
      </div>

      {midnightCtx.isLateMonthEnd && readingDate === midnightCtx.todayIST && (
        <div className="meter-capture-banner meter-capture-banner--warning">
          <IconWarning size={16} />
          <span>
            It is close to midnight IST. Readings saved right now will be dated <strong>{readingDate}</strong> (wait until 12:00 AM for {midnightCtx.nextDayIST}).
          </span>
        </div>
      )}

      {shareFeedback && <StatusMsg msg={{ type: shareFeedback.type, text: shareFeedback.message }} />}
      {hubError && <StatusMsg msg={{ type: 'error', text: hubError }} />}

      {step === 'list' && (
        <CaptureMeterList
          confirmedHub={confirmedHub}
          readingDate={readingDate}
          meters={meters}
          filteredMeters={filteredMeters}
          capturedByMeterId={capturedByMeterId}
          remainingCount={remainingCount}
          capturedCount={capturedCount}
          listFilter={listFilter}
          onListFilterChange={setListFilter}
          search={search}
          onSearchChange={setSearch}
          hideInlineSearch={hideInlineSearch}
          loadingHub={loadingHub}
          onRefresh={loadHubWorkspace}
          onSelectMeter={startMeterCapture}
          onReShare={handleShareWhatsapp}
          onStartUnlisted={startUnlistedCapture}
        />
      )}

      {step === 'photo' && (
        <CapturePhotoStep
          meterDisplayNumber={meterDisplayNumber}
          isUnlistedMode={isUnlistedMode}
          selectedMeter={selectedMeter}
          replacePendingId={replacePendingId}
          readingDate={readingDate}
          onBack={resetCaptureSession}
          onPhotoSelected={handlePhotoSelected}
        />
      )}

      {step === 'review' && (
        <CaptureReviewForm
          confirmedHub={confirmedHub}
          meterDisplayNumber={meterDisplayNumber}
          isUnlistedMode={isUnlistedMode}
          selectedMeter={selectedMeter}
          prevInfo={prevInfo}
          photoPreviewUrl={photoPreviewUrl}
          unlistedMeterNumber={unlistedMeterNumber}
          readingInput={readingInput}
          partnerId={partnerId}
          partners={partners}
          canReview={canReview}
          isMeterReset={isMeterReset}
          unableToRead={unableToRead}
          notes={notes}
          sanity={sanity}
          formError={formError}
          submitting={submitting}
          onRetakePhoto={() => patchSession({ step: 'photo' })}
          onPatchSession={patchSession}
          onSubmit={handleSubmitReading}
        />
      )}

      {step === 'done' && (
        <CaptureDoneStep
          savedResult={savedResult}
          onShareWhatsapp={handleShareWhatsapp}
          onCopyCaption={handleCopyCaption}
          onNextMeter={resetCaptureSession}
        />
      )}
    </div>
  );
};

export default MeterReadingCapture;
