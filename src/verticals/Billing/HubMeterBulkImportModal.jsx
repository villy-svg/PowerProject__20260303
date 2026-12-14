import React, { useState, useMemo, useEffect } from 'react';
import TaskModal from '../../components/modals/TaskModal';
import BaseDropdown from '../../components/ui/BaseDropdown';
import StatusMsg from '../../components/ui/StatusMsg';
import {
  BULK_IMPORT_SAMPLE,
  BULK_IMPORT_MULTI_HUB_SAMPLE,
  normalizeMeterCode,
  parseBulkMetersText,
  billingMeterService,
} from '../../services/billing/billingMeterService';

/**
 * HubMeterBulkImportModal
 *
 * Paste/CSV modal for onboarding meters by Hub, by Partner (across Hubs),
 * or from a combined multi-hub sheet.
 */
const HubMeterBulkImportModal = ({
  isOpen,
  onClose,
  hub = null,
  hubs = [],
  existingMeters = [],
  allKnownSerials = [],
  partners = [],
  userId = null,
  onImported,
}) => {
  const [rawText, setRawText] = useState('');
  const [selectedHubId, setSelectedHubId] = useState(hub?.id || '');
  const [selectedPartnerId, setSelectedPartnerId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setSelectedHubId(hub?.id || '');
    setSelectedPartnerId('');
    setError('');
  }, [isOpen, hub?.id]);

  const hubByCodeMap = useMemo(() => {
    const map = new Map();
    hubs.forEach((h) => {
      if (h.hub_code) map.set(normalizeMeterCode(h.hub_code), h);
      if (h.name) map.set(normalizeMeterCode(h.name), h);
    });
    return map;
  }, [hubs]);

  const partnerByCodeMap = useMemo(() => {
    const map = new Map();
    partners.forEach((p) => {
      if (p.is_active && p.partner_code) {
        map.set(normalizeMeterCode(p.partner_code), p);
      }
    });
    return map;
  }, [partners]);

  const hubOptions = useMemo(
    () => [
      { value: '', label: 'From Paste (hub_code column)' },
      ...hubs.map((h) => ({ value: h.id, label: h.hub_code || h.name })),
    ],
    [hubs]
  );

  const partnerOptions = useMemo(
    () => [
      { value: '', label: 'From Paste / None' },
      ...partners
        .filter((p) => p.is_active)
        .map((p) => ({ value: p.id, label: `${p.partner_name} (${p.partner_code})` })),
    ],
    [partners]
  );

  const defaultHub = useMemo(
    () => hubs.find((h) => h.id === selectedHubId) || (selectedHubId && hub?.id === selectedHubId ? hub : null),
    [hubs, selectedHubId, hub]
  );

  const defaultPartner = useMemo(
    () => partners.find((p) => p.id === selectedPartnerId) || null,
    [partners, selectedPartnerId]
  );

  const existingActiveHubCodeKeys = useMemo(
    () =>
      existingMeters
        .filter((m) => m.status === 'active' && m.hub_id && m.meter_code)
        .map((m) => `${m.hub_id}::${normalizeMeterCode(m.meter_code)}`),
    [existingMeters]
  );

  const parsed = useMemo(
    () =>
      parseBulkMetersText(rawText, {
        existingActiveHubCodeKeys,
        existingSerials: allKnownSerials,
        hubByCodeMap,
        defaultHub,
        partnerByCodeMap,
        defaultPartner,
      }),
    [rawText, existingActiveHubCodeKeys, allKnownSerials, hubByCodeMap, defaultHub, partnerByCodeMap, defaultPartner]
  );

  const sampleText = defaultHub ? BULK_IMPORT_SAMPLE : BULK_IMPORT_MULTI_HUB_SAMPLE;

  const handleImport = async () => {
    if (submitting || parsed.validRows.length === 0) return;
    setError('');
    setSubmitting(true);
    try {
      const startDisplayOrder = existingMeters.reduce(
        (max, m) => Math.max(max, Number(m.display_order || 0) + 1),
        0
      );
      const inserted = await billingMeterService.bulkImportMeters({
        hubId: defaultHub?.id || null,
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
      isOpen={Boolean(isOpen)}
      onClose={onClose}
      title={defaultHub ? `Bulk Import Meters — ${defaultHub.hub_code || defaultHub.name}` : 'Bulk Import Meters'}
      className="large-modal"
    >
      <div className="vertical-task-form hub-meter-clean-form" role="dialog" aria-label="Bulk Import Meters">
        <div className="modal-content-area billing-modal-body">
          <div className="form-row-grid">
            <div className="form-group">
              <label htmlFor="bulk-import-hub">Default Hub</label>
              <div className="form-input-container">
                <BaseDropdown
                  id="bulk-import-hub"
                  value={selectedHubId}
                  onChange={(val) => setSelectedHubId(val || '')}
                  options={hubOptions}
                  mode="single"
                  searchable={true}
                  sheetTitle="Default Hub"
                  placeholder="From Paste (hub_code column)"
                />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="bulk-import-partner">Default Partner</label>
              <div className="form-input-container">
                <BaseDropdown
                  id="bulk-import-partner"
                  value={selectedPartnerId}
                  onChange={(val) => setSelectedPartnerId(val || '')}
                  options={partnerOptions}
                  mode="single"
                  searchable={true}
                  sheetTitle="Default Partner"
                  placeholder="From Paste / None"
                />
              </div>
            </div>
          </div>

          <p className="billing-bulk-hint">
            Paste rows from Excel / Google Sheets (tab or comma separated). Columns:{' '}
            <code>
              {defaultHub
                ? 'meter_code, serial_number, meter_label, meter_group, default_partner_code, unit, multiplier, mapped_machines (optional, | separated)'
                : 'hub_code, meter_code, serial_number, meter_label, meter_group, default_partner_code, unit, multiplier, mapped_machines (optional, | separated)'}
            </code>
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
                onClick={() => setRawText(sampleText)}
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
                placeholder={sampleText}
              />
            </div>
          </div>

          {parsed.rows.length > 0 && (
            <div className="billing-bulk-preview-wrap">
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

              <div className="billing-bulk-preview-table-wrap">
                <table className="billing-dir-table billing-dir-table--compact">
                  <thead>
                    <tr>
                      <th>#</th>
                      {parsed.hasHubColumn && <th>Hub</th>}
                      <th>Code</th>
                      <th>Label</th>
                      <th>Zone</th>
                      <th>Serial</th>
                      <th>Partner</th>
                      <th>Machines</th>
                      <th>Validation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsed.rows.map((row) => (
                      <tr key={row.lineNumber} className={!row.valid ? 'is-error-row' : ''}>
                        <td>{row.lineNumber}</td>
                        {parsed.hasHubColumn && (
                          <td><span className="badge-base">{row.hubDisplay || '—'}</span></td>
                        )}
                        <td><span className="badge-base">{row.data.meter_code || '—'}</span></td>
                        <td>{row.data.meter_label || '—'}</td>
                        <td>{row.data.meter_group || '—'}</td>
                        <td>{row.data.serial_number || '—'}</td>
                        <td>{row.partnerDisplay || '—'}</td>
                        <td>
                          {row.data.mapped_machines?.length > 0
                            ? row.data.mapped_machines.join(', ')
                            : '—'}
                        </td>
                        <td>
                          {row.valid ? (
                            <span className="billing-bulk-valid-text">Ready</span>
                          ) : (
                            <span className="billing-bulk-error-text">{row.errors.join('; ')}</span>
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
            onClick={handleImport}
            disabled={submitting || parsed.validRows.length === 0}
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
