import React, { useState, useMemo } from 'react';
import TaskModal from '../../components/modals/TaskModal';
import StatusMsg from '../../components/ui/StatusMsg';
import {
  BULK_IMPORT_SAMPLE,
  parseBulkMetersText,
  billingMeterService,
} from '../../services/billing/billingMeterService';

/**
 * HubMeterBulkImportModal
 *
 * Fast paste/CSV modal for onboarding 20–30 meters for a hub in under 60 seconds.
 * Accepts Excel/Google Sheets TSV or CSV text, validates every row before insert,
 * and preserves pasted order as physical walking order (display_order).
 */
const HubMeterBulkImportModal = ({
  isOpen,
  onClose,
  hub,
  existingMeters = [],
  allKnownSerials = [],
  partners = [],
  userId = null,
  onImported,
}) => {
  const [rawText, setRawText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const partnerByCodeMap = useMemo(() => {
    const map = new Map();
    partners.forEach((p) => {
      if (p.is_active && p.partner_code) {
        map.set(String(p.partner_code).trim().toUpperCase(), p);
      }
    });
    return map;
  }, [partners]);

  const existingActiveCodes = useMemo(
    () => existingMeters.filter((m) => m.status === 'active').map((m) => m.meter_code),
    [existingMeters]
  );

  const parsed = useMemo(
    () =>
      parseBulkMetersText(rawText, {
        existingActiveCodes,
        existingSerials: allKnownSerials,
        partnerByCodeMap,
      }),
    [rawText, existingActiveCodes, allKnownSerials, partnerByCodeMap]
  );

  const handleImport = async () => {
    if (submitting || parsed.validRows.length === 0 || !hub) return;
    setError('');
    setSubmitting(true);
    try {
      const startDisplayOrder = existingMeters.reduce(
        (max, m) => Math.max(max, Number(m.display_order || 0) + 1),
        0
      );
      const inserted = await billingMeterService.bulkImportMeters({
        hubId: hub.id,
        validRows: parsed.validRows,
        startDisplayOrder,
        createdBy: userId,
      });
      setRawText('');
      onImported?.(inserted);
      onClose();
    } catch (err) {
      setError(err.message || 'Bulk meter import failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <TaskModal
      isOpen={Boolean(isOpen && hub)}
      onClose={onClose}
      title={hub ? `Bulk Import Meters — ${hub.name}` : 'Bulk Import Meters'}
      className="large-modal"
    >
      <div className="vertical-task-form" role="dialog" aria-label="Bulk Import Meters">
        <div className="modal-content-area hub-meter-modal-body">
        <p className="hub-meter-modal-hint">
          Paste rows directly from Excel / Google Sheets (tab or comma separated) in physical walking order.
          Columns: <code>meter_code, serial_number, meter_label, meter_group, default_partner_code, unit, multiplier</code>.
        </p>

        {error && (
          <div role="alert">
            <StatusMsg msg={{ type: 'error', text: error }} />
          </div>
        )}

        <div className="form-group">
          <div className="u-flex-between">
            <label htmlFor="hub-meter-bulk-textarea">Paste Meter Rows</label>
            <button
              type="button"
              className="halo-button billing-dir-row-btn"
              onClick={() => setRawText(BULK_IMPORT_SAMPLE)}
            >
              Load Sample
            </button>
          </div>
          <div className="form-input-container">
            <textarea
              id="hub-meter-bulk-textarea"
              rows={6}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={BULK_IMPORT_SAMPLE}
            />
          </div>
        </div>

        {parsed.rows.length > 0 && (
          <div className="hub-meter-preview-wrap">
            <div className="u-flex-wrap-gap-8">
              <span className="badge-base badge-success">
                {parsed.validRows.length} Valid
              </span>
              {parsed.errorCount > 0 && (
                <span className="badge-base badge-danger">
                  {parsed.errorCount} With Errors (Skipped)
                </span>
              )}
            </div>

            <div className="hub-meter-preview-table-wrap">
              <table className="billing-dir-table hub-meters-table--compact">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Code</th>
                    <th>Label</th>
                    <th>Zone</th>
                    <th>Serial</th>
                    <th>Partner</th>
                    <th>Validation</th>
                  </tr>
                </thead>
                <tbody>
                  {parsed.rows.map((row) => (
                    <tr key={row.lineNumber} className={!row.valid ? 'is-error-row' : ''}>
                      <td>{row.lineNumber}</td>
                      <td><span className="badge-base">{row.data.meter_code || '—'}</span></td>
                      <td>{row.data.meter_label || '—'}</td>
                      <td>{row.data.meter_group || '—'}</td>
                      <td>{row.data.serial_number || '—'}</td>
                      <td>{row.partnerDisplay || '—'}</td>
                      <td>
                        {row.valid ? (
                          <span className="hub-meter-valid-text">Ready</span>
                        ) : (
                          <span className="hub-meter-error-text">{row.errors.join('; ')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <div className="modal-footer">
        <button type="button" className="halo-button" onClick={onClose} disabled={submitting}>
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
            : `Import ${parsed.validRows.length} Meter${parsed.validRows.length === 1 ? '' : 's'}`}
        </button>
      </div>
      </div>
    </TaskModal>
  );
};

export default HubMeterBulkImportModal;
