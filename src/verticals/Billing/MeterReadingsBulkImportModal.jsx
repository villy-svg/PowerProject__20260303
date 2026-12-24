import React, { useState, useMemo, useEffect, useRef } from 'react';
import TaskModal from '../../components/modals/TaskModal';
import BaseDropdown from '../../components/ui/BaseDropdown';
import StatusMsg from '../../components/ui/StatusMsg';
import { BoardViewToggle } from '../../components/ui/board-menu';
import {
  BULK_READINGS_IMPORT_SAMPLE,
  parseBulkHistoricalReadingsText,
  formatReadingTimestamp,
  billingMeterReadingsService,
} from '../../services/billing/billingMeterReadingsService';
import './BillingDirectory.css';

const MODAL_TABS = [
  { value: 'import', label: 'Import Readings' },
  { value: 'batches', label: 'Recent Batches & Undo' },
];

const ENTRY_TYPE_OPTIONS = [
  { value: 'admin_backfill', label: 'Admin Backfill' },
  { value: 'baseline', label: 'Baseline (Opening)' },
];

const STATUS_OPTIONS = [
  { value: 'approved', label: 'Approved (Direct)' },
  { value: 'pending_approval', label: 'Pending Approval' },
];

/**
 * MeterReadingsBulkImportModal (Master Admin Only)
 *
 * Allows Master Admin to bulk-import historical readings for one or multiple meters
 * from Excel/Google Sheets paste or CSV upload, and undo any imported batch cleanly.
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
      title="Bulk Historical Readings"
      className="large-modal"
    >
      <div className="vertical-task-form">
        <div className="modal-content-area billing-modal-body">
          <div className="u-flex-between u-flex-wrap-gap-8">
            <BoardViewToggle
              options={MODAL_TABS}
              value={activeTab}
              onChange={(val) => {
                setActiveTab(val);
                setError('');
                setInfoMsg('');
                setConfirmUndoId(null);
              }}
              ariaLabel="Bulk historical import sections"
            />
            {batches.length > 0 && (
              <span className="badge-base">
                {batches.length} Undoable Batch{batches.length === 1 ? '' : 'es'}
              </span>
            )}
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
              <p className="billing-bulk-hint">
                Paste rows from Excel / Google Sheets (tab or comma separated) or upload a CSV for one or multiple meters across any dates.
                Columns: <code>meter_code, reading_date, reading_value, partner_code, notes</code>.
                Dates accept <code>YYYY-MM-DD</code> or <code>DD/MM/YYYY</code>. Leave <code>partner_code</code> blank to use the meter&apos;s default partner.
              </p>

              <div className="meter-bulk-options-grid">
                <div className="form-group">
                  <label htmlFor="bulk-reading-entry-type">Entry Type</label>
                  <div className="form-input-container">
                    <BaseDropdown
                      id="bulk-reading-entry-type"
                      value={entryType}
                      options={ENTRY_TYPE_OPTIONS}
                      onChange={setEntryType}
                      placeholder="Entry type"
                    />
                  </div>
                </div>
                <div className="form-group">
                  <label htmlFor="bulk-reading-status">Import Status</label>
                  <div className="form-input-container">
                    <BaseDropdown
                      id="bulk-reading-status"
                      value={status}
                      options={STATUS_OPTIONS}
                      onChange={setStatus}
                      placeholder="Status"
                    />
                  </div>
                </div>
                <div className="form-group">
                  <label htmlFor="bulk-reading-batch-label">Batch Label (for Undo)</label>
                  <div className="form-input-container">
                    <input
                      id="bulk-reading-batch-label"
                      type="text"
                      value={batchLabel}
                      onChange={(e) => setBatchLabel(e.target.value)}
                      placeholder="e.g. Nov 2026 Excel backfill"
                    />
                  </div>
                </div>
              </div>

              <div className="form-group">
                <div className="u-flex-between u-flex-wrap-gap-8">
                  <label htmlFor="bulk-readings-textarea">Paste Historical Reading Rows</label>
                  <div className="u-flex-wrap-gap-8">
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
                      className="halo-button billing-dir-row-btn"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Upload CSV
                    </button>
                    <button
                      type="button"
                      className="billing-ghost-btn billing-dir-row-btn"
                      onClick={() => setRawText(BULK_READINGS_IMPORT_SAMPLE)}
                    >
                      Load Sample
                    </button>
                  </div>
                </div>
                <div className="form-input-container">
                  <textarea
                    id="bulk-readings-textarea"
                    rows={6}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    placeholder={BULK_READINGS_IMPORT_SAMPLE}
                  />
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
                        {parsed.errorCount} With Errors (Skipped)
                      </span>
                    )}
                  </div>

                  <div className="billing-bulk-preview-table-wrap">
                    <table className="billing-dir-table billing-dir-table--compact">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Meter</th>
                          <th>Date</th>
                          <th>Reading</th>
                          <th>Preview Units</th>
                          <th>Partner</th>
                          <th>Validation</th>
                        </tr>
                      </thead>
                      <tbody>
                        {parsed.rows.map((row) => (
                          <tr key={row.lineNumber} className={!row.valid ? 'is-error-row' : ''}>
                            <td>{row.lineNumber}</td>
                            <td>
                              <span className="badge-base">{row.data.meter_code || '—'}</span>
                            </td>
                            <td className="billing-dir-mono">{row.data.reading_date || '—'}</td>
                            <td className="billing-dir-mono">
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
                </div>
              )}
            </>
          ) : loadingBatches ? (
            <p className="billing-dir-empty">Loading recent import batches...</p>
          ) : batches.length === 0 ? (
            <p className="billing-dir-empty">
              No bulk historical import batches found. Once you import readings, each batch appears here for 1-click Undo.
            </p>
          ) : (
            <div className="billing-dir-table-wrap">
              <table className="billing-dir-table billing-dir-table--compact">
                <thead>
                  <tr>
                    <th>Batch Label</th>
                    <th>Imported At</th>
                    <th>Rows / Meters</th>
                    <th>Date Range</th>
                    <th>Undo</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.map((b) => {
                    const isConfirming = confirmUndoId === b.batchId;
                    const isUndoing = undoingBatchId === b.batchId;
                    return (
                      <tr key={b.batchId}>
                        <td>{b.batchLabel}</td>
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
                                className="halo-button billing-dir-row-btn billing-dir-danger-btn"
                                disabled={isUndoing}
                                onClick={() => handleUndoBatch(b)}
                              >
                                {isUndoing ? 'Undoing...' : `Confirm Delete (${b.rowCount})`}
                              </button>
                              <button
                                type="button"
                                className="billing-ghost-btn billing-dir-row-btn"
                                disabled={isUndoing}
                                onClick={() => setConfirmUndoId(null)}
                              >
                                Keep
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="billing-ghost-btn billing-ghost-btn--danger billing-dir-row-btn"
                              disabled={Boolean(undoingBatchId)}
                              onClick={() => setConfirmUndoId(b.batchId)}
                            >
                              Undo Batch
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

        <div className="modal-footer">
          <button
            type="button"
            className="billing-ghost-btn"
            onClick={onClose}
            disabled={submitting || Boolean(undoingBatchId)}
          >
            {activeTab === 'batches' ? 'Close' : 'Cancel'}
          </button>
          {activeTab === 'import' && (
            <button
              type="button"
              className="halo-button"
              disabled={submitting || parsed.validRows.length === 0}
              onClick={handleImport}
            >
              {submitting
                ? 'Importing...'
                : `Import ${parsed.validRows.length} Reading${parsed.validRows.length === 1 ? '' : 's'}`}
            </button>
          )}
        </div>
      </div>
    </TaskModal>
  );
};

export default MeterReadingsBulkImportModal;
