// Roster Manager modal for Desktop & Mobile Attendance Board:
//  1) Download template (.xlsx) — Contributors, Editors, Vertical Admins & Master roles
//  2) Upload roster (.xlsx) with dry-run validation — Master Admin only in frontend
//     (backend RPC already permits 'editor' & 'admin' for future unlock).
// Composes global systemSheets.css + systemModals.css primitives (visual-clarity-and-typography).

import React, { useState, useMemo, useRef } from 'react';
import ModalShell from '../../../../components/ui/ModalShell';
import { IconDownload, IconUpload, IconWarning, IconCheckCircle } from '../../../../components/ui/Icons';
import {
  buildDateRange,
  formatReadableDate,
  getTodayISTString,
  shiftDateString,
} from '../utils/attendanceDateUtils';
import {
  MAX_ROSTER_DAYS,
  downloadRosterTemplate,
  buildRosterDisplayGroups,
  parseRosterWorkbook,
} from '../utils/rosterWorkbookUtils';
import {
  fetchApprovedRosterMap,
  publishRosterPlan,
} from '../../../../services/employees/rosterService';
import './RosterManagerModal.css';

const TAB_DOWNLOAD = 'download';
const TAB_UPLOAD = 'upload';

const TEMPLATE_PRESETS = [
  { id: 'next-7', label: 'Next 7 days', startOffset: 1, endOffset: 7 },
  { id: 'next-14', label: 'Next 14 days', startOffset: 1, endOffset: 14 },
  { id: 'today-7', label: 'From today', startOffset: 0, endOffset: 6 },
];

const PREVIEW_TILES = [
  { key: 'day', label: 'Day shifts' },
  { key: 'night', label: 'Night shifts' },
  { key: 'weekOff', label: 'Week-off' },
  { key: 'leave', label: 'Leave' },
];

const ModalAlert = ({ tone, title, items = [], children }) => {
  const Icon = (tone === 'success' || tone === 'info') ? IconCheckCircle : IconWarning;
  return (
    <div className={`roster-modal__alert roster-modal__alert--${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <span className="roster-modal__alert-title">
        <Icon size={15} />
        <span>{title}</span>
      </span>
      {items.length > 0 && (
        <ul className="roster-modal__alert-list">
          {items.map((item, idx) => <li key={idx}>{item.reason}</li>)}
        </ul>
      )}
      {children}
    </div>
  );
};

const RosterManagerModal = ({
  employees = [],
  hubMap = null,
  canDownload = true,
  canUpload = true,
  isTeamScoped = false,
  defaultTab = TAB_DOWNLOAD,
  onClose,
  onPublishComplete,
}) => {
  const todayStr = useMemo(() => getTodayISTString(), []);
  const availableTabs = useMemo(() => {
    const list = [];
    if (canDownload) list.push({ id: TAB_DOWNLOAD, label: 'Download template' });
    if (canUpload) list.push({ id: TAB_UPLOAD, label: 'Upload roster' });
    return list;
  }, [canDownload, canUpload]);

  const [activeTab, setActiveTab] = useState(() =>
    availableTabs.some((t) => t.id === defaultTab) ? defaultTab : (availableTabs[0]?.id || TAB_DOWNLOAD)
  );

  // Download tab state
  const [tplStartDate, setTplStartDate] = useState(() => shiftDateString(todayStr, 1));
  const [tplEndDate, setTplEndDate] = useState(() => shiftDateString(todayStr, 7));
  const [activePreset, setActivePreset] = useState('next-7');
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadFeedback, setDownloadFeedback] = useState('');
  const [downloadError, setDownloadError] = useState('');

  // Upload tab state
  const fileInputRef = useRef(null);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [preview, setPreview] = useState(null);
  const [reviewNote, setReviewNote] = useState('');
  const [isPublishing, setIsPublishing] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [publishResult, setPublishResult] = useState(null);

  const templateDates = useMemo(
    () => (tplStartDate && tplEndDate && tplEndDate >= tplStartDate ? buildDateRange(tplStartDate, tplEndDate) : []),
    [tplStartDate, tplEndDate]
  );
  const { hubSections, seniorEmployees } = useMemo(
    () => buildRosterDisplayGroups(employees, tplStartDate),
    [employees, tplStartDate]
  );
  const eligibleCount = useMemo(
    () => hubSections.reduce((sum, s) => sum + s.employees.length, 0) + seniorEmployees.length,
    [hubSections, seniorEmployees]
  );

  // Scope filename & summary cleanly for team-scoped Contributors vs org-wide roles
  const templateScopeTag = useMemo(() => {
    if (!isTeamScoped) return 'AllHubs';
    if (hubSections.length === 1 && hubSections[0]?.hubCode) return hubSections[0].hubCode;
    return 'Team';
  }, [isTeamScoped, hubSections]);

  const templateScopeSummary = useMemo(() => {
    const hubText = `${hubSections.length} ${hubSections.length === 1 ? 'hub' : 'hubs'}`;
    const empText = `${eligibleCount} ${eligibleCount === 1 ? 'employee' : 'employees'}`;
    const prefix = isTeamScoped ? 'Your team' : 'All hubs';
    return `${prefix} · ${hubText} · ${empText}`;
  }, [isTeamScoped, hubSections.length, eligibleCount]);

  const templateRangeError = useMemo(() => {
    if (!tplStartDate || !tplEndDate) return 'Select both start and end dates.';
    if (tplEndDate < tplStartDate) return 'End date cannot be earlier than start date.';
    if (templateDates.length > MAX_ROSTER_DAYS) {
      return `Maximum ${MAX_ROSTER_DAYS} days per roster upload (currently ${templateDates.length} days).`;
    }
    if (eligibleCount === 0) return 'No active, non-exempt employees available.';
    return '';
  }, [tplStartDate, tplEndDate, templateDates.length, eligibleCount]);

  const applyPreset = (preset) => {
    setActivePreset(preset.id);
    setTplStartDate(shiftDateString(todayStr, preset.startOffset));
    setTplEndDate(shiftDateString(todayStr, preset.endOffset));
    setDownloadError('');
    setDownloadFeedback('');
  };

  const handleDownloadTemplate = async () => {
    if (templateRangeError || isDownloading) return;
    setIsDownloading(true);
    setDownloadError('');
    setDownloadFeedback('');
    try {
      const existingRosterMap = await fetchApprovedRosterMap(tplStartDate, tplEndDate);
      const res = await downloadRosterTemplate({
        employees,
        hubMap,
        startDate: tplStartDate,
        endDate: tplEndDate,
        existingRosterMap,
        scopeTag: templateScopeTag,
      });
      setDownloadFeedback(`Downloaded ${res.filename} (${res.hubCount} hub sections · ${res.dayCount} days).`);
    } catch (err) {
      setDownloadError(err?.message || 'Could not generate roster template.');
    } finally {
      setIsDownloading(false);
    }
  };

  const handleFileSelected = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setSelectedFileName(file.name);
    setUploadError('');
    setPublishResult(null);
    setPreview(null);
    setIsParsing(true);
    try {
      const parsed = await parseRosterWorkbook({ arrayBuffer: await file.arrayBuffer(), employees, hubMap, todayStr });
      setPreview(parsed);
    } catch (err) {
      setUploadError(err?.message || 'Unable to read this .xlsx file. Please use the downloaded template.');
    } finally {
      setIsParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const canPublish = Boolean(preview && preview.errors.length === 0 && preview.entries.length > 0 && !isPublishing && !publishResult);

  const handleConfirmPublish = async () => {
    if (!canPublish) return;
    setIsPublishing(true);
    setUploadError('');
    try {
      const result = await publishRosterPlan({
        dateFrom: preview.dateFrom,
        dateTo: preview.dateTo,
        entries: preview.entries,
        reviewNote: reviewNote || selectedFileName,
      });
      setPublishResult(result);
      if (onPublishComplete) onPublishComplete(result);
    } catch (err) {
      setUploadError(err?.message || 'Failed to publish roster.');
    } finally {
      setIsPublishing(false);
    }
  };

  if (availableTabs.length === 0) return null;

  const footer = activeTab === TAB_DOWNLOAD ? (
    <>
      <button type="button" className="sys-btn-ghost sys-footer-cancel" onClick={onClose}>Cancel</button>
      <button type="button" className="halo-button" onClick={handleDownloadTemplate} disabled={Boolean(templateRangeError) || isDownloading}>
        <IconDownload size={15} strokeWidth={2} />
        <span>{isDownloading ? 'Generating…' : 'Download template (.xlsx)'}</span>
      </button>
    </>
  ) : publishResult ? null : (
    <>
      <button type="button" className="sys-btn-ghost sys-footer-cancel" onClick={onClose}>Cancel</button>
      <button type="button" className="halo-button" onClick={handleConfirmPublish} disabled={!canPublish}>
        <IconUpload size={15} strokeWidth={2} />
        <span>{isPublishing ? 'Publishing…' : preview?.counts?.total ? `Publish roster (${preview.counts.total})` : 'Publish roster'}</span>
      </button>
    </>
  );

  const subtitle = canUpload
    ? 'Download a template or publish a filled roster.'
    : 'Pre-filled Excel template with shift dropdowns.';

  return (
    <ModalShell
      isOpen
      onClose={onClose}
      title="Roster Manager"
      subtitle={subtitle}
      closeAriaLabel="Close Roster Manager modal"
      cardClassName="roster-modal"
      bodyClassName="roster-modal__body"
      footer={footer}
    >
      {availableTabs.length > 1 && (
        <div className="sys-tabs sys-tabs--compact roster-modal__tabs" role="tablist" aria-label="Roster actions">
          {availableTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`sys-tab${activeTab === tab.id ? ' sys-tab--active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {activeTab === TAB_DOWNLOAD ? (
        <div className="roster-modal__section">
          <div className="roster-modal__presets" role="group" aria-label="Template date presets">
            {TEMPLATE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={activePreset === p.id}
                className={`roster-modal__preset-btn${activePreset === p.id ? ' roster-modal__preset-btn--active' : ''}`}
                onClick={() => applyPreset(p)}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Editable Start / End date chips on unified 12px inner rail */}
          <div className="sys-chip-grid roster-modal__date-grid">
            <label className="sys-chip sys-chip--editable">
              <span className="sys-field-label">Start date</span>
              <input
                type="date"
                className="sys-chip-input roster-modal__date-input"
                value={tplStartDate}
                onChange={(e) => { setTplStartDate(e.target.value); setActivePreset(''); setDownloadFeedback(''); }}
              />
            </label>
            <label className="sys-chip sys-chip--editable">
              <span className="sys-field-label">End date</span>
              <input
                type="date"
                className="sys-chip-input roster-modal__date-input"
                value={tplEndDate}
                min={tplStartDate || undefined}
                onChange={(e) => { setTplEndDate(e.target.value); setActivePreset(''); setDownloadFeedback(''); }}
              />
            </label>
          </div>

          {/* Flat hairline summary rows aligned to the exact same 12px rail */}
          <div className="sys-flat-list">
            <div className="sys-flat-row sys-flat-row--first">
              <span className="sys-field-label">Scope</span>
              <span className="sys-field-value roster-modal__row-value">{templateScopeSummary}</span>
            </div>
            <div className="sys-flat-row">
              <span className="sys-field-label">Duration</span>
              <span className="sys-field-value roster-modal__row-value">
                {templateDates.length > 0 ? `${templateDates.length} of ${MAX_ROSTER_DAYS} days max` : '—'}
              </span>
            </div>
            <div className="sys-flat-row">
              <span className="sys-field-label">Format</span>
              <span className="sys-field-value roster-modal__row-value">Excel (.xlsx)</span>
            </div>
          </div>

          {templateRangeError && <ModalAlert tone="danger" title={templateRangeError} />}
          {downloadError && <ModalAlert tone="danger" title={downloadError} />}
          {downloadFeedback && <ModalAlert tone="success" title={downloadFeedback} />}
        </div>
      ) : (
        <div className="roster-modal__section">
          <label className="roster-modal__dropzone">
            <input
              ref={fileInputRef}
              type="file"
              aria-label="Upload roster Excel file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="roster-modal__file-input"
              onChange={handleFileSelected}
            />
            <IconUpload size={20} strokeWidth={1.8} />
            <span className="roster-modal__dropzone-title">
              {isParsing
                ? 'Reading spreadsheet…'
                : selectedFileName
                  ? `${selectedFileName} (tap to replace)`
                  : 'Choose filled roster (.xlsx)'}
            </span>
            <span className="sys-field-sub">
              Excel (.xlsx) · up to {MAX_ROSTER_DAYS} days
            </span>
          </label>

          {uploadError && <ModalAlert tone="danger" title={uploadError} />}

          {publishResult && (
            <ModalAlert tone="success" title="Roster published successfully">
              <p className="sys-field-sub">
                Saved {publishResult.entries_saved ?? 0} planned entries · Pre-marked {publishResult.premarked_count ?? 0} Week-off/Leave rows.
              </p>
            </ModalAlert>
          )}

          {preview && !publishResult && (
            <>
              {/* Neutral resting counts on 2x2 systemSheets chip grid */}
              <div className="sys-chip-grid roster-modal__counts-grid">
                {PREVIEW_TILES.map((t) => (
                  <div key={t.key} className="sys-chip">
                    <span className="sys-field-label">{t.label}</span>
                    <span className="sys-field-value">{preview.counts[t.key]}</span>
                  </div>
                ))}
              </div>

              <div className="sys-flat-list">
                <div className="sys-flat-row sys-flat-row--first">
                  <span className="sys-field-label">Window</span>
                  <span className="sys-field-value roster-modal__row-value">
                    {formatReadableDate(preview.dateFrom)} – {formatReadableDate(preview.dateTo)}
                  </span>
                </div>
                <div className="sys-flat-row">
                  <span className="sys-field-label">Coverage</span>
                  <span className="sys-field-value roster-modal__row-value">
                    {preview.counts.employeesCovered} employees · {preview.counts.hubsCovered} hubs
                  </span>
                </div>
              </div>

              {preview.crossHubShifts?.length > 0 && (
                <ModalAlert
                  tone="info"
                  title={`${preview.crossHubShifts.length} cross-hub ${preview.crossHubShifts.length === 1 ? 'shift' : 'shifts'} detected`}
                  items={preview.crossHubShifts.slice(0, 15).map((ch) => ({
                    reason: `${ch.employeeName} (${ch.fromHubCode} → ${ch.toHubCode}) · ${formatReadableDate(ch.date)} · ${ch.slot}`,
                  }))}
                />
              )}

              {preview.errors.length > 0 && (
                <ModalAlert
                  tone="danger"
                  title={`${preview.errors.length} blocking ${preview.errors.length === 1 ? 'issue' : 'issues'} — fix before publishing`}
                  items={preview.errors.slice(0, 25)}
                />
              )}
              {preview.warnings.length > 0 && (
                <ModalAlert
                  tone="warning"
                  title={`${preview.warnings.length} ${preview.warnings.length === 1 ? 'row/cell skipped' : 'rows/cells skipped'}`}
                  items={preview.warnings.slice(0, 15)}
                />
              )}

              <label className="sys-chip sys-chip--editable sys-chip--full">
                <span className="sys-field-label">Upload note (optional)</span>
                <input
                  type="text"
                  className="sys-chip-input"
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder="e.g. Week 1 Jan hub roster"
                  maxLength={140}
                  enterKeyHint="done"
                />
              </label>
            </>
          )}
        </div>
      )}
    </ModalShell>
  );
};

export default RosterManagerModal;
