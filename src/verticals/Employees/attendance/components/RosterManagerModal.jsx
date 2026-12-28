// Roster modal combining:
//  1) One-go full-team Hub Roster View (all Attendance Board users)
//  2) Download Template (.xlsx) (Editors+ on Desktop)
//  3) Upload Roster (.xlsx) with dry-run validation (Master Admin on Desktop)

import React, { useState, useMemo, useRef } from 'react';
import ModalShell from '../../../../components/ui/ModalShell';
import { IconDownload, IconUpload, IconWarning, IconCheckCircle } from '../../../../components/ui/Icons';
import RosterMatrixView from './RosterMatrixView';
import {
  buildDateRange,
  formatReadableDate,
  getTodayISTString,
  shiftDateString,
} from '../utils/attendanceDateUtils';
import {
  MAX_ROSTER_DAYS,
  buildRosterTemplateFilename,
  downloadRosterTemplate,
  buildRosterDisplayGroups,
  parseRosterWorkbook,
} from '../utils/rosterWorkbookUtils';
import {
  fetchApprovedRosterMap,
  publishRosterPlan,
} from '../../../../services/employees/rosterService';
import './RosterManagerModal.css';

const TAB_VIEW = 'view';
const TAB_DOWNLOAD = 'download';
const TAB_UPLOAD = 'upload';

const TEMPLATE_PRESETS = [
  { id: 'next-7', label: 'Next 7 Days', startOffset: 1, endOffset: 7 },
  { id: 'next-14', label: 'Next 14 Days', startOffset: 1, endOffset: 14 },
  { id: 'today-7', label: 'Starting Today (7d)', startOffset: 0, endOffset: 6 },
];

const PREVIEW_TILES = [
  { key: 'day', label: 'Day (D)', tone: 'day' },
  { key: 'night', label: 'Night (N)', tone: 'night' },
  { key: 'weekOff', label: 'Week-Off', tone: 'wo' },
  { key: 'leave', label: 'Leave (L)', tone: 'leave' },
];

const ModalAlert = ({ tone, title, items = [], children }) => {
  const Icon = tone === 'success' ? IconCheckCircle : IconWarning;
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
  initialStartDate = '',
  initialEndDate = '',
  canDownload = true,
  canUpload = true,
  defaultTab = TAB_VIEW,
  onClose,
  onPublishComplete,
}) => {
  const todayStr = useMemo(() => getTodayISTString(), []);
  const availableTabs = useMemo(() => {
    const list = [{ id: TAB_VIEW, label: 'Roster View' }];
    if (canDownload) list.push({ id: TAB_DOWNLOAD, label: 'Download Template' });
    if (canUpload) list.push({ id: TAB_UPLOAD, label: 'Upload Roster' });
    return list;
  }, [canDownload, canUpload]);

  const [activeTab, setActiveTab] = useState(() =>
    availableTabs.some((t) => t.id === defaultTab) ? defaultTab : TAB_VIEW
  );
  const [matrixRefreshKey, setMatrixRefreshKey] = useState(0);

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
      const res = await downloadRosterTemplate({ employees, startDate: tplStartDate, endDate: tplEndDate, existingRosterMap });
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
      const parsed = await parseRosterWorkbook({ arrayBuffer: await file.arrayBuffer(), employees, todayStr });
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
      setMatrixRefreshKey((k) => k + 1);
      if (onPublishComplete) onPublishComplete(result);
    } catch (err) {
      setUploadError(err?.message || 'Failed to publish roster.');
    } finally {
      setIsPublishing(false);
    }
  };

  const footer = activeTab === TAB_VIEW ? null : activeTab === TAB_DOWNLOAD ? (
    <>
      <button type="button" className="sys-btn-ghost" onClick={onClose}>Close</button>
      <button type="button" className="halo-button" onClick={handleDownloadTemplate} disabled={Boolean(templateRangeError) || isDownloading}>
        <IconDownload size={15} strokeWidth={2} />
        <span>{isDownloading ? 'Generating…' : 'Download Template (.xlsx)'}</span>
      </button>
    </>
  ) : (
    <>
      <button type="button" className="sys-btn-ghost" onClick={onClose}>{publishResult ? 'Done' : 'Cancel'}</button>
      {!publishResult && (
        <button type="button" className="halo-button" onClick={handleConfirmPublish} disabled={!canPublish}>
          <IconUpload size={15} strokeWidth={2} />
          <span>{isPublishing ? 'Publishing…' : preview?.counts?.total ? `Publish Roster (${preview.counts.total})` : 'Publish Roster'}</span>
        </button>
      )}
    </>
  );

  const subtitle = canUpload
    ? 'Browse the hub-wise roster, download the template, or upload a filled roster (.xlsx).'
    : canDownload
      ? 'Browse the hub-wise roster or download a pre-filled roster template (.xlsx).'
      : 'Hub-wise planned roster across physical hubs.';

  return (
    <ModalShell
      isOpen
      onClose={onClose}
      title="Hub Roster"
      subtitle={subtitle}
      closeAriaLabel="Close Roster Manager modal"
      cardClassName={`roster-modal${activeTab === TAB_VIEW ? ' roster-modal--wide' : ''}`}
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

      {activeTab === TAB_VIEW ? (
        <RosterMatrixView
          employees={employees}
          initialStartDate={initialStartDate}
          initialEndDate={initialEndDate}
          refreshKey={matrixRefreshKey}
        />
      ) : activeTab === TAB_DOWNLOAD ? (
        <div className="roster-modal__section">
          <div className="roster-modal__presets" role="group" aria-label="Template date presets">
            {TEMPLATE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`roster-modal__preset-btn${activePreset === p.id ? ' roster-modal__preset-btn--active' : ''}`}
                onClick={() => applyPreset(p)}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="roster-modal__date-row">
            <label className="roster-modal__field">
              <span className="roster-modal__label">START DATE</span>
              <input
                type="date"
                className="roster-modal__input"
                value={tplStartDate}
                onChange={(e) => { setTplStartDate(e.target.value); setActivePreset(''); setDownloadFeedback(''); }}
              />
            </label>
            <label className="roster-modal__field">
              <span className="roster-modal__label">END DATE (MAX {MAX_ROSTER_DAYS} DAYS)</span>
              <input
                type="date"
                className="roster-modal__input"
                value={tplEndDate}
                onChange={(e) => { setTplEndDate(e.target.value); setActivePreset(''); setDownloadFeedback(''); }}
              />
            </label>
          </div>

          <div className="roster-modal__meta">
            <div>
              <span className="roster-modal__label">HUB SECTIONS INCLUDED</span>
              <span className="roster-modal__value">
                All Hubs ({hubSections.length} {hubSections.length === 1 ? 'hub' : 'hubs'} · {eligibleCount} {eligibleCount === 1 ? 'employee' : 'employees'})
              </span>
            </div>
            <div>
              <span className="roster-modal__label">DATE WINDOW</span>
              <span className="roster-modal__value">
                {templateDates.length > 0
                  ? `${formatReadableDate(tplStartDate)} to ${formatReadableDate(tplEndDate)} (${templateDates.length} / ${MAX_ROSTER_DAYS} days)`
                  : '—'}
              </span>
            </div>
            <div>
              <span className="roster-modal__label">FILE NAME</span>
              <span className="roster-modal__value roster-modal__value--mono">
                {buildRosterTemplateFilename(tplStartDate, tplEndDate)}
              </span>
            </div>
          </div>

          {templateRangeError && <ModalAlert tone="danger" title={templateRangeError} />}
          {downloadError && <ModalAlert tone="danger" title={downloadError} />}
          {downloadFeedback && <ModalAlert tone="success" title={downloadFeedback} />}

          <p className="roster-modal__note">
            Matches the online Hub Roster layout (actual hubs only, color-coded hub groups, subtle JM1 highlight, separate senior section) with native Excel/Sheets dropdowns (D, N, WO, L) and existing entries pre-filled.
          </p>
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
            <IconUpload size={22} strokeWidth={1.8} />
            <span className="roster-modal__dropzone-title">
              {isParsing ? 'Reading spreadsheet…' : selectedFileName ? `Selected: ${selectedFileName} (click to replace)` : 'Choose filled Roster Excel file (.xlsx)'}
            </span>
            <span className="roster-modal__dropzone-hint">
              Max {MAX_ROSTER_DAYS} days · Supports D, N, WO, L across all hub sections
            </span>
          </label>

          {uploadError && <ModalAlert tone="danger" title={uploadError} />}

          {publishResult && (
            <ModalAlert tone="success" title="Roster published successfully">
              <p className="roster-modal__note">
                Saved {publishResult.entries_saved ?? 0} planned entries · Pre-marked {publishResult.premarked_count ?? 0} Week-Off/Leave rows on Attendance Board.
              </p>
            </ModalAlert>
          )}

          {preview && !publishResult && (
            <>
              <div className="roster-modal__meta">
                <div>
                  <span className="roster-modal__label">DRY-RUN PREVIEW</span>
                  <span className="roster-modal__value">
                    {formatReadableDate(preview.dateFrom)} to {formatReadableDate(preview.dateTo)} · {preview.counts.employeesCovered} employees · {preview.counts.hubsCovered} hubs
                  </span>
                </div>
              </div>

              <div className="roster-modal__counts-grid">
                {PREVIEW_TILES.map((t) => (
                  <div key={t.key} className={`roster-modal__count-tile roster-modal__count-tile--${t.tone}`}>
                    <span className="roster-modal__count-num">{preview.counts[t.key]}</span>
                    <span className="roster-modal__count-label">{t.label}</span>
                  </div>
                ))}
              </div>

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

              <label className="roster-modal__field">
                <span className="roster-modal__label">UPLOAD NOTE (OPTIONAL)</span>
                <input
                  type="text"
                  className="roster-modal__input"
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder="e.g. Week 1 Jan Hub Roster"
                  maxLength={140}
                />
              </label>

              <p className="roster-modal__note">
                Non-binding schedule: Week-Off (WO) and Leave (L) are pre-marked for today/future dates only. Real punch-ins and manual attendance marks always win.
              </p>
            </>
          )}
        </div>
      )}
    </ModalShell>
  );
};

export default RosterManagerModal;
