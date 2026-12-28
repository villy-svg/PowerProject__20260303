// @prod-critical
import React from 'react';
import StatusMsg from '../../components/ui/StatusMsg';
import { IconWarning, IconChevronDown, IconMapPin } from '../../components/ui/Icons';
import CaptureHubPicker from './components/capture/CaptureHubPicker';
import CaptureMeterList from './components/capture/CaptureMeterList';
import CapturePhotoStep from './components/capture/CapturePhotoStep';
import CaptureReviewForm from './components/capture/CaptureReviewForm';
import CaptureDoneStep from './components/capture/CaptureDoneStep';
import {
  useMeterReadingCapture,
  formatShortCaptureDate,
} from './hooks/useMeterReadingCapture';
import '../../styles/ManagementForms.css';
import './BillingDirectory.css';
import './MeterReadingCapture.css';

/**
 * MeterReadingCapture (Sub-Runbook 1C)
 *
 * Mobile-first ground operator capture workflow.
 * Thin orchestrator composing useMeterReadingCapture and the 5 step components.
 */
const MeterReadingCapture = ({
  user = null,
  canReview = false,
  search: controlledSearch,
  onSearchChange: controlledOnSearchChange,
  hideInlineSearch = false,
}) => {
  const c = useMeterReadingCapture({
    user,
    canReview,
    controlledSearch,
    controlledOnSearchChange,
  });

  if (c.loadingBoot) {
    return (
      <div className="meter-capture-shell">
        <div className="meter-capture-card sys-center-state sys-center-state--compact">Loading hubs and partners…</div>
      </div>
    );
  }

  if (c.bootError) {
    return (
      <div className="meter-capture-shell">
        <StatusMsg msg={{ type: 'error', text: c.bootError }} />
      </div>
    );
  }

  if (c.pickingHub || !c.confirmedHub) {
    return (
      <CaptureHubPicker
        groupedHubs={c.groupedHubs}
        hubDraftId={c.hubDraftId}
        draftedHub={c.draftedHub}
        confirmedHub={c.confirmedHub}
        onSelectHubDraft={c.setHubDraftId}
        onConfirmHub={c.handleConfirmHub}
        onCancel={() => c.setPickingHub(false)}
      />
    );
  }

  const {
    step,
    selectedMeter,
    isUnlistedMode,
    unlistedMeterNumber,
    replacePendingId,
    photoPreviewUrl,
    readingInput,
    partnerId,
    isMeterReset,
    unableToRead,
    notes,
    formError,
    savedResult,
  } = c.session;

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
          onClick={c.handleOpenHubSwitcher}
          title={`${c.confirmedHub.name} — Change Hub`}
          aria-label={`Change Hub (${c.confirmedHub.hub_code || c.confirmedHub.name})`}
        >
          <IconMapPin size={15} aria-hidden="true" />
          <span className="meter-capture-topbar__value">
            {c.confirmedHub.hub_code || c.confirmedHub.name}
          </span>
          <IconChevronDown size={14} aria-hidden="true" />
        </button>

        <label className="meter-capture-topbar__chip" htmlFor="capture-reading-date">
          <span className="meter-capture-topbar__value">
            {formatShortCaptureDate(c.readingDate)}
          </span>
          <IconChevronDown size={14} aria-hidden="true" />
          <input
            id="capture-reading-date"
            type="date"
            className="meter-capture-date-input"
            aria-label="Reading date (IST)"
            value={c.readingDate}
            max={c.midnightCtx.todayIST}
            onClick={(e) => {
              try {
                e.currentTarget.showPicker?.();
              } catch {
                // Fallback to native input click behavior on browsers without showPicker
              }
            }}
            onChange={(e) => {
              if (e.target.value) c.setReadingDate(e.target.value);
            }}
          />
        </label>
      </div>

      {c.midnightCtx.isLateMonthEnd && c.readingDate === c.midnightCtx.todayIST && (
        <div className="meter-capture-banner meter-capture-banner--warning">
          <IconWarning size={16} />
          <span>
            It is close to midnight IST. Readings saved right now will be dated <strong>{c.readingDate}</strong> (wait until 12:00 AM for {c.midnightCtx.nextDayIST}).
          </span>
        </div>
      )}

      {c.shareFeedback && <StatusMsg msg={{ type: c.shareFeedback.type, text: c.shareFeedback.message }} />}
      {c.hubError && <StatusMsg msg={{ type: 'error', text: c.hubError }} />}

      {step === 'list' && (
        <CaptureMeterList
          confirmedHub={c.confirmedHub}
          readingDate={c.readingDate}
          meters={c.meters}
          filteredMeters={c.filteredMeters}
          capturedByMeterId={c.capturedByMeterId}
          previousByMeterId={c.previousByMeterId}
          remainingCount={c.remainingCount}
          capturedCount={c.capturedCount}
          listFilter={c.listFilter}
          onListFilterChange={c.setListFilter}
          search={c.search}
          onSearchChange={c.setSearch}
          hideInlineSearch={hideInlineSearch}
          loadingHub={c.loadingHub}
          onRefresh={c.loadHubWorkspace}
          onSelectMeter={c.startMeterCapture}
          onReShare={c.handleShareWhatsapp}
          onStartUnlisted={c.startUnlistedCapture}
        />
      )}

      {step === 'photo' && (
        <CapturePhotoStep
          meterDisplayNumber={meterDisplayNumber}
          isUnlistedMode={isUnlistedMode}
          selectedMeter={selectedMeter}
          replacePendingId={replacePendingId}
          readingDate={c.readingDate}
          onBack={c.resetCaptureSession}
          onPhotoSelected={c.handlePhotoSelected}
        />
      )}

      {step === 'review' && (
        <CaptureReviewForm
          confirmedHub={c.confirmedHub}
          meterDisplayNumber={meterDisplayNumber}
          isUnlistedMode={isUnlistedMode}
          selectedMeter={selectedMeter}
          prevInfo={c.prevInfo}
          photoPreviewUrl={photoPreviewUrl}
          unlistedMeterNumber={unlistedMeterNumber}
          matchedExistingMeter={c.matchedExistingMeter}
          onSwitchToExistingMeter={c.handleSwitchToExistingMeter}
          readingInput={readingInput}
          partnerId={partnerId}
          partners={c.partners}
          canReview={canReview}
          isMeterReset={isMeterReset}
          unableToRead={unableToRead}
          notes={notes}
          sanity={c.sanity}
          formError={formError}
          submitting={c.submitting}
          onRetakePhoto={() => c.patchSession({ step: 'photo' })}
          onPatchSession={c.patchSession}
          onSubmit={c.handleSubmitReading}
        />
      )}

      {step === 'done' && (
        <CaptureDoneStep
          savedResult={savedResult}
          onShareWhatsapp={c.handleShareWhatsapp}
          onCopyCaption={c.handleCopyCaption}
          onNextMeter={c.resetCaptureSession}
        />
      )}
    </div>
  );
};

export default MeterReadingCapture;
