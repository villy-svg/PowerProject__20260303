import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import StatusMsg from '../../components/ui/StatusMsg';
import { BoardViewToggle } from '../../components/ui/board-menu';
import {
  IconCamera,
  IconCheck,
  IconCopy,
  IconSearch,
  IconWarning,
  IconArrowLeft,
  IconRefresh,
  IconUpload,
} from '../../components/ui/Icons';
import { billingMeterService, getMappedMachines } from '../../services/billing/billingMeterService';
import { billingPartnerService } from '../../services/billing/billingPartnerService';
import { formatMeterNumber } from '../../services/billing/billingMeterReadingsService';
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
import '../../styles/ManagementForms.css';
import './MeterReadingCapture.css';

const FILTER_TABS = [
  { id: 'remaining', label: 'Remaining' },
  { id: 'captured', label: 'Captured' },
  { id: 'all', label: 'All' },
];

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

const MeterReadingCapture = ({ user = null }) => {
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

  // Meter list filter & search
  const [listFilter, setListFilter] = useState('remaining');
  const [search, setSearch] = useState('');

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

  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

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
      const entryType = isUnlistedMode
        ? 'unlisted_meter_flag'
        : unableToRead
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
        readingValue: unableToRead ? null : readingInput,
        previousReading: prevInfo?.value ?? null,
        recentUnits: prevInfo?.unitsConsumed ?? null,
        isMeterReset,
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

  // Filtered meter list for confirmed hub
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
    });

    return { remainingCount: rem, capturedCount: cap, filteredMeters: list };
  }, [meters, capturedByMeterId, listFilter, search]);

  if (loadingBoot) {
    return (
      <div className="meter-capture-shell">
        <div className="meter-capture-card meter-capture-empty">Loading hubs and partners…</div>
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

  // ── STEP 0: One-Time Hub Confirmation (Compact Hub-Code Matrix) ─────────
  if (pickingHub || !confirmedHub) {
    const showCityHeaders = groupedHubs.length > 1;
    return (
      <div className="meter-capture-shell">
        <section className="meter-capture-card" aria-label="Confirm working hub">
          <div className="meter-capture-card__header">
            <h2 className="meter-capture-title">Confirm Your Hub</h2>
            <p className="meter-capture-subtitle">
              Tap your hub code. We will remember it on this device and show only its active meters.
            </p>
          </div>

          <div
            className="bd-mobile-sheet-list--grid meter-capture-hub-matrix"
            role="radiogroup"
            aria-label="Physical hubs"
          >
            {groupedHubs.map(([city, cityHubs]) => {
              const tiles = cityHubs.map((hub) => {
                const selected = hubDraftId === hub.id;
                const code = hub.hub_code || hub.name;
                return (
                  <button
                    key={hub.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    title={hub.name}
                    aria-label={hub.name && hub.name !== code ? `${code} — ${hub.name}` : code}
                    className={`custom-dropdown-option ${selected ? 'selected' : ''}`}
                    onClick={() => setHubDraftId(hub.id)}
                  >
                    <span className="hub-code">{code}</span>
                  </button>
                );
              });

              return showCityHeaders ? (
                <div className="bd-option-group" key={city}>
                  <div className="bd-option-group-header">{city}</div>
                  <div className="bd-option-group-items">{tiles}</div>
                </div>
              ) : (
                <React.Fragment key={city}>{tiles}</React.Fragment>
              );
            })}
          </div>

          {draftedHub && (
            <p className="meter-capture-subtitle">
              Selected: <strong>{draftedHub.name}</strong> ({draftedHub.hub_code || 'HUB'})
            </p>
          )}

          <div className="meter-capture-actions">
            {confirmedHub && (
              <button
                type="button"
                className="meter-capture-ghost-btn"
                onClick={() => setPickingHub(false)}
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              className="halo-button meter-capture-primary-btn"
              disabled={!hubDraftId}
              onClick={handleConfirmHub}
            >
              Confirm Hub
            </button>
          </div>
        </section>
      </div>
    );
  }

  const meterDisplayNumber = isUnlistedMode
    ? (unlistedMeterNumber || 'Unlisted Meter')
    : (selectedMeter?.serial_number || selectedMeter?.meter_code || '—');

  return (
    <div className="meter-capture-shell">
      {/* Persistent Confirmed Hub Bar */}
      <div className="meter-capture-topbar">
        <div className="meter-capture-topbar__hub">
          <span className="meter-capture-code-badge">{confirmedHub.hub_code || 'HUB'}</span>
          <span className="meter-capture-topbar__name">{confirmedHub.name}</span>
          <button
            type="button"
            className="meter-capture-ghost-btn meter-capture-ghost-btn--sm"
            onClick={handleOpenHubSwitcher}
          >
            Change Hub
          </button>
        </div>

        <div className="meter-capture-topbar__meta">
          <label className="meter-capture-date-chip" htmlFor="capture-reading-date">
            <span>Date (IST)</span>
            <input
              id="capture-reading-date"
              type="date"
              className="meter-capture-date-input"
              value={readingDate}
              max={midnightCtx.todayIST}
              onChange={(e) => {
                if (e.target.value) setReadingDate(e.target.value);
              }}
            />
          </label>
          <span className="meter-capture-progress-pill">
            {capturedCount} / {meters.length} Captured
          </span>
        </div>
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

      {/* ── STEP 1: Select Meter Number First ─────────────────────────────── */}
      {step === 'list' && (
        <section className="meter-capture-section" aria-label="Hub meter checklist">
          <div className="meter-capture-toolbar">
            <BoardViewToggle
              options={FILTER_TABS.map((tab) => {
                const count =
                  tab.id === 'remaining'
                    ? remainingCount
                    : tab.id === 'captured'
                      ? capturedCount
                      : meters.length;
                return { value: tab.id, label: `${tab.label} (${count})` };
              })}
              value={listFilter}
              onChange={setListFilter}
              ariaLabel="Meter capture filter"
            />

            <div className="meter-capture-search-row">
              <div className="meter-capture-search">
                <IconSearch size={16} />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search meter number, asset key, or partner…"
                  aria-label="Search hub meters"
                />
              </div>
              <button
                type="button"
                className="meter-capture-ghost-btn meter-capture-ghost-btn--icon"
                onClick={loadHubWorkspace}
                title="Refresh hub meters"
                aria-label="Refresh hub meters"
              >
                <IconRefresh size={16} />
              </button>
            </div>
          </div>

          {loadingHub ? (
            <div className="meter-capture-card meter-capture-empty">Loading meters for {confirmedHub.hub_code}…</div>
          ) : filteredMeters.length === 0 ? (
            <div className="meter-capture-card meter-capture-empty">
              {meters.length === 0
                ? `No active meters are configured for ${confirmedHub.name} yet.`
                : listFilter === 'remaining' && !search
                  ? `All ${meters.length} meters at ${confirmedHub.hub_code} are captured for ${readingDate}!`
                  : 'No meters match your filter.'}
            </div>
          ) : (
            <div className="meter-capture-list">
              {filteredMeters.map((meter) => {
                const captured = capturedByMeterId.get(meter.id);
                const prev = previousByMeterId.get(meter.id);
                const primaryNumber = meter.serial_number || meter.meter_code;
                const machines = getMappedMachines(meter);
                const partnerCode = meter.default_partner?.partner_code || '';

                return (
                  <div
                    key={meter.id}
                    className={`meter-capture-row ${captured ? 'is-captured' : ''}`}
                  >
                    <button
                      type="button"
                      className="meter-capture-row__main"
                      onClick={() => startMeterCapture(meter)}
                    >
                      <div className="meter-capture-row__top">
                        <span className="meter-capture-meter-num">{primaryNumber}</span>
                        {partnerCode && (
                          <span className="meter-capture-code-badge">{partnerCode}</span>
                        )}
                        {captured && (
                          <span
                            className={`meter-capture-status-badge ${
                              captured.status === 'approved'
                                ? 'is-approved'
                                : captured.status === 'revision_requested'
                                  ? 'is-revision'
                                  : 'is-pending'
                            }`}
                          >
                            {captured.status === 'approved'
                              ? 'Approved'
                              : captured.status === 'revision_requested'
                                ? 'Revision Needed'
                                : 'Pending'}
                          </span>
                        )}
                      </div>

                      <div className="meter-capture-row__sub">
                        <span>
                          {meter.meter_code !== primaryNumber ? `Key ${meter.meter_code} · ` : ''}
                          {meter.meter_label}
                        </span>
                        {machines.length > 0 && (
                          <span className="meter-capture-machines">{machines.join(' | ')}</span>
                        )}
                      </div>

                      <div className="meter-capture-row__stats">
                        {captured ? (
                          <span>
                            {captured.status === 'revision_requested' ? 'Revision note: ' : 'Captured: '}
                            <strong>
                              {captured.status === 'revision_requested'
                                ? captured.rejection_reason || 'Please retake meter photo'
                                : captured.entry_type === 'unable_to_read'
                                  ? 'Unable to read'
                                  : `${formatMeterNumber(captured.approved_reading ?? captured.submitted_reading)} ${meter.unit || 'kWh'}`}
                            </strong>
                          </span>
                        ) : (
                          <span>
                            Prev: <strong>{prev ? `${formatMeterNumber(prev.value)} ${meter.unit || 'kWh'}` : 'First reading'}</strong>
                          </span>
                        )}
                        {Number(meter.multiplier) !== 1 && (
                          <span>CT ×{meter.multiplier}</span>
                        )}
                      </div>
                    </button>

                    {captured?.whatsapp_caption_snapshot && (
                      <button
                        type="button"
                        className="meter-capture-ghost-btn meter-capture-ghost-btn--sm"
                        onClick={() => handleShareWhatsapp(captured.whatsapp_caption_snapshot, null, captured.id)}
                      >
                        Re-Share
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="meter-capture-footer-link">
            <button
              type="button"
              className="meter-capture-ghost-btn"
              onClick={startUnlistedCapture}
            >
              Meter not listed in {confirmedHub.hub_code}? Flag Unlisted Meter
            </button>
          </div>
        </section>
      )}

      {/* ── STEP 2: Capture Meter Photo ───────────────────────────────────── */}
      {step === 'photo' && (
        <section className="meter-capture-card" aria-label="Capture meter photo">
          <div className="meter-capture-step-head">
            <button
              type="button"
              className="meter-capture-ghost-btn meter-capture-ghost-btn--sm"
              onClick={resetCaptureSession}
            >
              <IconArrowLeft size={15} /> Back to Meters
            </button>
            <span className="meter-capture-step-pill">Step 1 of 2 · Photo</span>
          </div>

          <div className="meter-capture-summary-strip">
            <div>
              <span className="meter-capture-field-label">Meter Number</span>
              <strong className="meter-capture-summary-val">{meterDisplayNumber}</strong>
            </div>
            {!isUnlistedMode && selectedMeter && (
              <>
                <div>
                  <span className="meter-capture-field-label">Partner</span>
                  <strong className="meter-capture-summary-val">
                    {selectedMeter.default_partner?.partner_code || 'Select on next step'}
                  </strong>
                </div>
                <div>
                  <span className="meter-capture-field-label">Expected Unit</span>
                  <strong className="meter-capture-summary-val">{selectedMeter.unit || 'kWh'}</strong>
                </div>
                <div>
                  <span className="meter-capture-field-label">Previous Reading</span>
                  <strong className="meter-capture-summary-val">
                    {prevInfo ? `${formatMeterNumber(prevInfo.value)} ${selectedMeter.unit || 'kWh'}` : 'First reading'}
                  </strong>
                </div>
              </>
            )}
          </div>

          {replacePendingId && (
            <div className="meter-capture-banner meter-capture-banner--warning">
              <IconWarning size={16} />
              <span>A pending reading already exists for this meter on {readingDate}. Submitting will replace it.</span>
            </div>
          )}

          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="meter-capture-hidden-input"
            aria-label="Take meter photo with camera"
            onChange={(e) => {
              handlePhotoSelected(e.target.files?.[0], 'camera');
              e.target.value = '';
            }}
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            className="meter-capture-hidden-input"
            aria-label="Upload meter photo from gallery"
            onChange={(e) => {
              handlePhotoSelected(e.target.files?.[0], 'gallery');
              e.target.value = '';
            }}
          />

          <div className="meter-capture-photo-cta">
            <button
              type="button"
              className="halo-button meter-capture-primary-btn meter-capture-camera-btn"
              onClick={() => cameraInputRef.current?.click()}
            >
              <IconCamera size={20} /> Take Meter Photo
            </button>
            <button
              type="button"
              className="meter-capture-ghost-btn"
              onClick={() => galleryInputRef.current?.click()}
            >
              <IconUpload size={16} /> Choose from Gallery
            </button>
          </div>
        </section>
      )}

      {/* ── STEP 3: Pre-Filled Review & Reading Entry ─────────────────────── */}
      {step === 'review' && (
        <form className="meter-capture-card" onSubmit={handleSubmitReading} aria-label="Review and submit reading">
          <div className="meter-capture-step-head">
            <button
              type="button"
              className="meter-capture-ghost-btn meter-capture-ghost-btn--sm"
              onClick={() => patchSession({ step: 'photo' })}
            >
              <IconArrowLeft size={15} /> Retake Photo
            </button>
            <span className="meter-capture-step-pill">Step 2 of 2 · Confirm & Submit</span>
          </div>

          {photoPreviewUrl && (
            <div className="meter-capture-photo-preview">
              <img src={photoPreviewUrl} alt={`Meter ${meterDisplayNumber}`} />
            </div>
          )}

          {/* Pre-filled Meter Context */}
          <div className="meter-capture-summary-strip">
            <div>
              <span className="meter-capture-field-label">Hub</span>
              <strong className="meter-capture-summary-val">{confirmedHub.hub_code}</strong>
            </div>
            {!isUnlistedMode && selectedMeter && (
              <>
                <div>
                  <span className="meter-capture-field-label">Meter #</span>
                  <strong className="meter-capture-summary-val">{meterDisplayNumber}</strong>
                </div>
                <div>
                  <span className="meter-capture-field-label">Prev Reading</span>
                  <strong className="meter-capture-summary-val">
                    {prevInfo ? `${formatMeterNumber(prevInfo.value)}` : 'First'}
                  </strong>
                </div>
                <div>
                  <span className="meter-capture-field-label">CT Factor</span>
                  <strong className="meter-capture-summary-val">×{selectedMeter.multiplier || 1}</strong>
                </div>
              </>
            )}
          </div>

          {isUnlistedMode && (
            <div className="form-group">
              <label htmlFor="unlisted-meter-number">Meter Number (on physical meter)</label>
              <input
                id="unlisted-meter-number"
                type="text"
                className="meter-capture-input"
                value={unlistedMeterNumber}
                onChange={(e) => patchSession({ unlistedMeterNumber: e.target.value })}
                placeholder="e.g. 24086908"
                required
              />
            </div>
          )}

          {!unableToRead && (
            <div className="form-group">
              <div className="meter-capture-label-row">
                <label htmlFor="capture-reading-value">
                  Current Reading ({selectedMeter?.unit || 'kWh'} only)
                </label>
                {sanity.unitsConsumed !== null && (
                  <span className="meter-capture-units-preview">
                    Units: {sanity.unitsConsumed >= 0 ? `+${formatMeterNumber(sanity.unitsConsumed)}` : formatMeterNumber(sanity.unitsConsumed)}{' '}
                    {selectedMeter?.unit || 'kWh'}
                  </span>
                )}
              </div>
              <input
                id="capture-reading-value"
                type="text"
                inputMode="decimal"
                className="meter-capture-input meter-capture-input--reading"
                value={readingInput}
                onChange={(e) => patchSession({ readingInput: e.target.value })}
                placeholder={prevInfo ? `Previous: ${prevInfo.value}` : 'Enter reading'}
                required={!isUnlistedMode}
                autoFocus
              />
            </div>
          )}

          {sanity.warnings.map((w) => (
            <div
              key={w.code}
              className={`meter-capture-banner meter-capture-banner--${w.severity}`}
            >
              <IconWarning size={16} />
              <span>{w.message}</span>
            </div>
          ))}

          {/* Pre-filled Partner (editable if needed) */}
          <div className="form-group">
            <label htmlFor="capture-partner-select">
              Partner {selectedMeter?.default_tentative_partner_id ? '(Pre-filled — change only if needed)' : ''}
            </label>
            <select
              id="capture-partner-select"
              className="master-dropdown"
              value={partnerId}
              onChange={(e) => patchSession({ partnerId: e.target.value })}
              required={!isUnlistedMode}
            >
              <option value="">Select partner…</option>
              {partners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.partner_code} — {p.partner_name}
                </option>
              ))}
            </select>
          </div>

          {/* Corner-case toggles */}
          {!isUnlistedMode && (
            <div className="meter-capture-toggles">
              <label className="meter-capture-checkbox">
                <input
                  type="checkbox"
                  checked={isMeterReset}
                  disabled={unableToRead}
                  onChange={(e) => patchSession({ isMeterReset: e.target.checked })}
                />
                <span>Meter Replaced / Reset</span>
              </label>

              <label className="meter-capture-checkbox">
                <input
                  type="checkbox"
                  checked={unableToRead}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    patchSession(
                      checked
                        ? { unableToRead: true, isMeterReset: false, readingInput: '' }
                        : { unableToRead: false }
                    );
                  }}
                />
                <span>Unable to Read / Faulty</span>
              </label>
            </div>
          )}

          <div className="form-group">
            <label htmlFor="capture-notes">
              Notes {unableToRead || isMeterReset ? '(Required)' : '(Optional)'}
            </label>
            <input
              id="capture-notes"
              type="text"
              className="meter-capture-input"
              value={notes}
              onChange={(e) => patchSession({ notes: e.target.value })}
              placeholder={
                unableToRead
                  ? 'e.g. Blank display / locked room'
                  : isMeterReset
                    ? 'e.g. Replaced meter on 15th'
                    : 'Any remarks for finance…'
              }
              required={unableToRead || isMeterReset}
            />
          </div>

          {formError && <StatusMsg msg={{ type: 'error', text: formError }} />}

          <div className="meter-capture-actions">
            <button
              type="submit"
              className="halo-button meter-capture-primary-btn"
              disabled={submitting}
            >
              {submitting ? 'Saving Reading…' : 'Submit Reading'}
            </button>
          </div>
        </form>
      )}

      {/* ── STEP 4: Saved & Share to WhatsApp ─────────────────────────────── */}
      {step === 'done' && savedResult && (
        <section className="meter-capture-card" aria-label="Reading saved and share">
          <div className="meter-capture-done-head">
            <span className="meter-capture-done-icon">
              <IconCheck size={20} />
            </span>
            <div>
              <h2 className="meter-capture-title">Reading Saved</h2>
              <p className="meter-capture-subtitle">
                Saved to PowerProject database (Pending Approval). Share to WhatsApp below.
              </p>
            </div>
          </div>

          <pre className="meter-capture-caption-box">{savedResult.caption}</pre>

          <div className="meter-capture-actions meter-capture-actions--stack">
            <button
              type="button"
              className="halo-button meter-capture-primary-btn"
              onClick={() =>
                handleShareWhatsapp(
                  savedResult.caption,
                  savedResult.compressedFile,
                  savedResult.reading?.id
                )
              }
            >
              Share to WhatsApp
            </button>

            <div className="meter-capture-actions__row">
              <button
                type="button"
                className="meter-capture-ghost-btn"
                onClick={() => handleCopyCaption(savedResult.caption)}
              >
                <IconCopy size={15} /> Copy Caption
              </button>
              <button
                type="button"
                className="meter-capture-ghost-btn"
                onClick={resetCaptureSession}
              >
                Next Meter →
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};

export default MeterReadingCapture;
