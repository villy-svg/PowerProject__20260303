import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import TaskModal from '../../components/modals/TaskModal';
import StatusMsg from '../../components/ui/StatusMsg';
import { BoardViewToggle } from '../../components/ui/board-menu';
import {
  BULK_READINGS_IMPORT_SAMPLE,
  parseBulkHistoricalReadingsText,
  formatReadingTimestamp,
  billingMeterReadingsService,
} from '../../services/billing/billingMeterReadingsService';
import './BillingDirectory.css';

const ENTRY_TYPE_OPTIONS = [
  { value: 'admin_backfill', label: 'Admin backfill' },
  { value: 'baseline', label: 'Baseline (opening)' },
];

const STATUS_OPTIONS = [
  { value: 'approved', label: 'Approved' },
  { value: 'pending_approval', label: 'Pending approval' },
];

/**
 * MeterReadingsBulkImportModal (Master Admin Only)
 *
 * Allows Master Admin to bulk-import historical readings for one or multiple meters
 * from Excel/Google Sheets paste or CSV upload, and undo any imported batch cleanly.
 * Uses canonical systemSheets.css primitives, single primary CTA, inline segmented
 * chips for 2-choice options, and adaptive mobile card lists.
 */
const MeterReadingsBulkImportModal = ({
  isOpen,
  onClose,
  meters = [],
  partners = [],
  userId = null,
  initialTab = 'import',
  onImported,
  onUndone,
}) => {
  const { isMobile } = useLayoutShell();
  const [activeTab, setActiveTab] = useState(initialTab);
  const [rawText, setRawText] = useState('');
  const [entryType, setEntryType] = useState('admin_backfill');
  const [status, setStatus] = useState('approved');
  const [batchLabel, setBatchLabel] = useState('');

  const [existingApprovedKeys, setExistingApprovedKeys] = useState(() => new Set());
  const [batches, setBatches] = useState([]);
  const [loadingBatches, setLoadingBatches] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [undoingBatchId, setUndoingBatchId] = useState(null);
  const [confirmUndoId, setConfirmUndoId] = useState(null);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const fileInputRef = useRef(null);

  const modalTabs = useMemo(
    () => [
      { value: 'import', label: 'Import' },
      {
        value: 'batches',
        label: batches.length > 0 ? `Recent batches (${batches.length})` : 'Recent batches',
      },
    ],
    [batches.length]
  );

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    setError('');
    setInfoMsg('');
    setConfirmUndoId(null);

    let cancelled = false;
    const loadContext = async () => {
      setLoadingBatches(true);
      try {
        const [keys, recent] = await Promise.all([
          billingMeterReadingsService.listExistingApprovedKeys(),
          billingMeterReadingsService.listRecentImportBatches(),
        ]);
        if (!cancelled) {
          setExistingApprovedKeys(keys);
          setBatches(recent);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Unable to load import context');
      } finally {
        if (!cancelled) setLoadingBatches(false);
      }
    };
    loadContext();

    return () => {
      cancelled = true;
    };
  }, [isOpen, initialTab]);

  const parsed = useMemo(
    () =>
      parseBulkHistoricalReadingsText(rawText, {
        meters,
        partners,
        existingApprovedKeys,
        entryType,
        status,
      }),
    [rawText, meters, partners, existingApprovedKeys, entryType, status]
  );

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setRawText(String(reader.result || ''));
      if (!batchLabel.trim()) {
        setBatchLabel(file.name.replace(/\.(csv|tsv|txt)$/i, ''));
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleImport = async () => {
    if (submitting || parsed.validRows.length === 0) return;
    setError('');
    setInfoMsg('');
    setSubmitting(true);
    try {
      const result = await billingMeterReadingsService.bulkImportHistoricalReadings({
        validRows: parsed.validRows,
        entryType,
        status,
        batchLabel,
        submittedBy: userId,
      });
      setRawText('');
      setBatchLabel('');
      onImported?.(result);
      onClose();
    } catch (err) {
      setError(err.message || 'Bulk historical readings import failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUndoBatch = async (batch) => {
    if (undoingBatchId) return;
    setError('');
    setInfoMsg('');
    setUndoingBatchId(batch.batchId);
    try {
      const result = await billingMeterReadingsService.undoImportBatch(batch.batchId);
      setConfirmUndoId(null);
      setBatches((prev) => prev.filter((b) => b.batchId !== batch.batchId));
      const updatedKeys = await billingMeterReadingsService.listExistingApprovedKeys();
      setExistingApprovedKeys(updatedKeys);
      setInfoMsg(
        `Undid "${batch.batchLabel}" — removed ${result.deletedCount} reading${result.deletedCount === 1 ? '' : 's'}.`
      );
      onUndone?.({ ...result, batchLabel: batch.batchLabel });
    } catch (err) {
      setError(err.message || 'Unable to undo import batch');
    } finally {
      setUndoingBatchId(null);
    }
  };

  return (
    <TaskModal
      isOpen={Boolean(isOpen)}
      onClose={onClose}
      title="Bulk historical readings"
      ariaLabel="Bulk historical readings"
      className="large-modal"
    >
      <div className="vertical-task-form billing-form-reset">
        <div className="modal-content-area billing-modal-body">
          <div className="u-flex-between u-flex-wrap-gap-8">
            <BoardViewToggle
              options={modalTabs}
              value={activeTab}
              onChange={(val) => {
                setActiveTab(val);
                setError('');
                setInfoMsg('');
                setConfirmUndoId(null);
              }}
              ariaLabel="Bulk historical import sections"
            />
          </div>

          {error && (
            <div role="alert">
              <StatusMsg msg={{ type: 'error', text: error }} />
            </div>
          )}

          {infoMsg && (
            <div role="status">
              <StatusMsg msg={{ type: 'success', text: infoMsg }} />
            </div>
          )}

          {activeTab === 'import' ? (
            <>
              {/* Focal point 1: single-border reading rows input with quiet secondary upload/sample actions */}
              <div className="sys-chip sys-chip--editable">
                <div className="u-flex-between u-flex-wrap-gap-8">
                  <label htmlFor="bulk-readings-textarea" className="sys-field-label">
                    Reading rows
                  </label>
                  <div className="u-flex-center-gap-8">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv,.tsv,.txt"
                      className="billing-hidden-file-input"
                      onChange={handleFileUpload}
                      aria-label="Upload CSV file"
                    />
                    <button
                      type="button"
                      className="sys-btn-ghost sys-btn-ghost--sm"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Upload CSV
                    </button>
                    <button
                      type="button"
                      className="sys-inline-action"
                      onClick={() => setRawText(BULK_READINGS_IMPORT_SAMPLE)}
                    >
                      Load sample
                    </button>
                  </div>
                </div>
                <textarea
                  id="bulk-readings-textarea"
                  className="sys-chip-textarea"
                  rows={5}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder="Paste from Excel / Sheets or upload CSV…"
                />
                <span className="sys-field-sub">
                  Columns: meter_code, reading_date, reading_value, partner_code, notes · YYYY-MM-DD or DD/MM/YYYY
                </span>
              </div>

              {/* Focal point 2: import settings on unified 12px flat-list rail */}
              <div className="sys-flat-list">
                <div className={`sys-flat-row sys-flat-row--first${isMobile ? ' sys-flat-row--stack' : ''}`}>
                  <span className="sys-field-label" id="bulk-reading-entry-type-label">
                    Entry type
                  </span>
                  <div className="sys-seg-group" role="group" aria-labelledby="bulk-reading-entry-type-label">
                    {ENTRY_TYPE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`sys-seg-btn${entryType === opt.value ? ' is-active' : ''}`}
                        aria-pressed={entryType === opt.value}
                        onClick={() => setEntryType(opt.value)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className={`sys-flat-row${isMobile ? ' sys-flat-row--stack' : ''}`}>
                  <span className="sys-field-label" id="bulk-reading-status-label">
                    Import status
                  </span>
                  <div className="sys-seg-group" role="group" aria-labelledby="bulk-reading-status-label">
                    {STATUS_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`sys-seg-btn${status === opt.value ? ' is-active' : ''}`}
                        aria-pressed={status === opt.value}
                        onClick={() => setStatus(opt.value)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="sys-flat-row sys-flat-row--stack">
                  <label htmlFor="bulk-reading-batch-label" className="sys-field-label">
                    Batch label (optional)
                  </label>
                  <div className="sys-chip sys-chip--editable">
                    <input
                      id="bulk-reading-batch-label"
                      type="text"
                      enterKeyHint="done"
                      className="sys-chip-input"
                      value={batchLabel}
                      onChange={(e) => setBatchLabel(e.target.value)}
                      placeholder="e.g. Nov 2026 Excel backfill"
                    />
                  </div>
                </div>
              </div>

              {parsed.rows.length > 0 && (
                <div className="billing-bulk-preview-wrap">
                  <div className="u-flex-wrap-gap-8">
                    <span className="badge-base badge-success">
                      {parsed.validRows.length} Valid ({parsed.uniqueMeterCount} meter
                      {parsed.uniqueMeterCount === 1 ? '' : 's'})
                    </span>
                    {parsed.errorCount > 0 && (
                      <span className="badge-base badge-danger">
                        {parsed.errorCount} Skipped
                      </span>
                    )}
                  </div>

                  {isMobile ? (
                    <div className="sys-flat-list" aria-label="Parsed readings preview">
                      {parsed.rows.map((row, idx) => (
                        <div
                          key={row.lineNumber}
                          className={`sys-flat-row sys-flat-row--stack${idx === 0 ? ' sys-flat-row--first' : ''}${
                            !row.valid ? ' is-error-row' : ''
                          }`}
                        >
                          <div className="sys-flat-row__head">
                            <span className="sys-field-value">
                              {row.data.meter_code || '—'}{' '}
                              <span className="sys-field-sub">{row.data.reading_date || '—'}</span>
                            </span>
                            <span className="sys-field-value">
                              {row.data.reading_value !== null ? row.data.reading_value : '—'}
                            </span>
                          </div>
                          <div className="sys-flat-row__head">
                            <span className="sys-field-sub">
                              {row.valid
                                ? [
                                    row.data.partner_name || 'Default partner',
                                    row.data.preview_units !== null
                                      ? `${row.data.preview_units} ${row.data.unit}`
                                      : null,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')
                                : `Line ${row.lineNumber}`}
                            </span>
                            {!row.valid ? (
                              <span className="billing-bulk-error-text">{row.errors.join('; ')}</span>
                            ) : row.warnings.length > 0 ? (
                              <span className="billing-bulk-warn-text">{row.warnings.join('; ')}</span>
                            ) : (
                              <span className="billing-bulk-valid-text">Ready</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="billing-bulk-preview-table-wrap">
                      <table className="billing-dir-table billing-dir-table--compact">
                        <thead>
                          <tr>
                            <th>#</th>
                            <th>Meter</th>
                            <th>Date</th>
                            <th>Reading</th>
                            <th>Units</th>
                            <th>Partner</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {parsed.rows.map((row) => (
                            <tr key={row.lineNumber} className={!row.valid ? 'is-error-row' : ''}>
                              <td className="billing-dir-mono">{row.lineNumber}</td>
                              <td className="sys-field-value">{row.data.meter_code || '—'}</td>
                              <td className="billing-dir-mono">{row.data.reading_date || '—'}</td>
                              <td className="sys-field-value">
                                {row.data.reading_value !== null ? row.data.reading_value : '—'}
                              </td>
                              <td className="billing-dir-mono">
                                {row.data.preview_units !== null
                                  ? `${row.data.preview_units} ${row.data.unit}`
                                  : '—'}
                              </td>
                              <td>{row.data.partner_name || '—'}</td>
                              <td>
                                {!row.valid ? (
                                  <span className="billing-bulk-error-text">
                                    {row.errors.join('; ')}
                                  </span>
                                ) : row.warnings.length > 0 ? (
                                  <span className="billing-bulk-warn-text">
                                    {row.warnings.join('; ')}
                                  </span>
                                ) : (
                                  <span className="billing-bulk-valid-text">Ready</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : loadingBatches ? (
            <p className="billing-dir-empty">Loading recent import batches...</p>
          ) : batches.length === 0 ? (
            <p className="billing-dir-empty">
              No bulk historical import batches found. Imported batches appear here for 1-click undo.
            </p>
          ) : isMobile ? (
            <div className="sys-flat-list" aria-label="Recent import batches">
              {batches.map((b, idx) => {
                const isConfirming = confirmUndoId === b.batchId;
                const isUndoing = undoingBatchId === b.batchId;
                const dateRange =
                  b.minDate && b.maxDate
                    ? b.minDate === b.maxDate
                      ? b.minDate
                      : `${b.minDate} → ${b.maxDate}`
                    : '—';
                return (
                  <div
                    key={b.batchId}
                    className={`sys-flat-row sys-flat-row--stack${idx === 0 ? ' sys-flat-row--first' : ''}`}
                  >
                    <div className="sys-flat-row__text">
                      <span className="sys-field-value">{b.batchLabel}</span>
                      <span className="sys-field-sub">
                        {b.rowCount} rows · {b.meterCount} meter{b.meterCount === 1 ? '' : 's'} ·{' '}
                        {formatReadingTimestamp(b.importedAt)}
                      </span>
                      <span className="sys-field-sub">{dateRange}</span>
                    </div>
                    <div className="u-flex-wrap-gap-8">
                      {isConfirming ? (
                        <>
                          <button
                            type="button"
                            className="sys-btn-danger"
                            disabled={isUndoing}
                            onClick={() => handleUndoBatch(b)}
                          >
                            {isUndoing ? 'Undoing...' : `Confirm delete (${b.rowCount})`}
                          </button>
                          <button
                            type="button"
                            className="sys-btn-ghost"
                            disabled={isUndoing}
                            onClick={() => setConfirmUndoId(null)}
                          >
                            Keep
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="sys-btn-ghost sys-btn-ghost--danger"
                          disabled={Boolean(undoingBatchId)}
                          onClick={() => setConfirmUndoId(b.batchId)}
                        >
                          Undo batch
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="billing-dir-table-wrap">
              <table className="billing-dir-table billing-dir-table--compact">
                <thead>
                  <tr>
                    <th>Batch</th>
                    <th>Imported</th>
                    <th>Scope</th>
                    <th>Date range</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.map((b) => {
                    const isConfirming = confirmUndoId === b.batchId;
                    const isUndoing = undoingBatchId === b.batchId;
                    return (
                      <tr key={b.batchId}>
                        <td className="sys-field-value">{b.batchLabel}</td>
                        <td className="billing-dir-mono">{formatReadingTimestamp(b.importedAt)}</td>
                        <td className="billing-dir-mono">
                          {b.rowCount} rows · {b.meterCount} meter{b.meterCount === 1 ? '' : 's'}
                        </td>
                        <td className="billing-dir-mono">
                          {b.minDate && b.maxDate
                            ? b.minDate === b.maxDate
                              ? b.minDate
                              : `${b.minDate} → ${b.maxDate}`
                            : '—'}
                        </td>
                        <td>
                          {isConfirming ? (
                            <div className="u-flex-wrap-gap-8">
                              <button
                                type="button"
                                className="sys-btn-danger billing-dir-row-btn"
                                disabled={isUndoing}
                                onClick={() => handleUndoBatch(b)}
                              >
                                {isUndoing ? 'Undoing...' : `Confirm delete (${b.rowCount})`}
                              </button>
                              <button
                                type="button"
                                className="sys-btn-ghost billing-dir-row-btn"
                                disabled={isUndoing}
                                onClick={() => setConfirmUndoId(null)}
                              >
                                Keep
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="sys-btn-ghost sys-btn-ghost--danger billing-dir-row-btn"
                              disabled={Boolean(undoingBatchId)}
                              onClick={() => setConfirmUndoId(b.batchId)}
                            >
                              Undo batch
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {activeTab === 'import' && (
          <div className="sys-modal-footer">
            <button
              type="button"
              className="sys-btn-ghost sys-footer-cancel"
              onClick={onClose}
              disabled={submitting || Boolean(undoingBatchId)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="halo-button"
              disabled={submitting || parsed.validRows.length === 0}
              onClick={handleImport}
            >
              {submitting
                ? 'Importing...'
                : `Import ${parsed.validRows.length} reading${parsed.validRows.length === 1 ? '' : 's'}`}
            </button>
          </div>
        )}
      </div>
    </TaskModal>
  );
};

export default MeterReadingsBulkImportModal;
