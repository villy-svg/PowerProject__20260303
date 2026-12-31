import React, { useState, useMemo, useEffect } from 'react';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import TaskModal from '../../components/modals/TaskModal';
import BaseDropdown from '../../components/ui/BaseDropdown';
import StatusMsg from '../../components/ui/StatusMsg';
import { buildActivePartnerOptions } from './utils/billingFormatters';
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
 * or from a combined multi-hub sheet. Uses canonical systemSheets.css primitives,
 * Sentence-case labels, and adaptive mobile preview cards.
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
  const { isMobile } = useLayoutShell();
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
      { value: '', label: 'From paste (hub_code column)' },
      ...hubs.map((h) => ({ value: h.id, label: h.hub_code || h.name })),
    ],
    [hubs]
  );

  const partnerOptions = useMemo(
    () => buildActivePartnerOptions(partners, { includeNoneLabel: 'From paste / None' }),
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
      title={defaultHub ? `Bulk import meters — ${defaultHub.hub_code || defaultHub.name}` : 'Bulk import meters'}
      ariaLabel="Bulk import meters"
      className="large-modal"
    >
      <div className="vertical-task-form billing-form-reset">
        <div className="modal-content-area billing-modal-body">
          {error && (
            <div role="alert">
              <StatusMsg msg={{ type: 'error', text: error }} />
            </div>
          )}

          {/* Primary paste input chip with quiet inline sample action & 1-line column hint */}
          <div className="sys-chip sys-chip--editable">
            <div className="u-flex-between u-flex-wrap-gap-8">
              <label htmlFor="hub-meter-bulk-textarea" className="sys-field-label">
                Meter rows
              </label>
              <button
                type="button"
                className="sys-inline-action"
                onClick={() => setRawText(sampleText)}
              >
                Load sample
              </button>
            </div>
            <textarea
              id="hub-meter-bulk-textarea"
              className="sys-chip-textarea"
              rows={5}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="Paste rows from Excel / Google Sheets (tab or comma separated)…"
            />
            <span className="sys-field-sub">
              Columns:{' '}
              {defaultHub
                ? 'meter_code, serial_number, meter_label, meter_group, default_partner_code, unit, multiplier, mapped_machines'
                : 'hub_code, meter_code, serial_number, meter_label, meter_group, default_partner_code, unit, multiplier, mapped_machines'}
            </span>
          </div>

          {/* Default scope chips aligned on the same 12px rail */}
          <div className="sys-chip-grid">
            <div className="sys-chip sys-chip--editable">
              <label htmlFor="bulk-import-hub" className="sys-field-label">
                Default hub
              </label>
              <BaseDropdown
                id="bulk-import-hub"
                value={selectedHubId}
                onChange={(val) => setSelectedHubId(val || '')}
                options={hubOptions}
                mode="single"
                searchable={true}
                sheetTitle="Default hub"
                placeholder="From paste (hub_code)"
              />
            </div>

            <div className="sys-chip sys-chip--editable">
              <label htmlFor="bulk-import-partner" className="sys-field-label">
                Default partner
              </label>
              <BaseDropdown
                id="bulk-import-partner"
                value={selectedPartnerId}
                onChange={(val) => setSelectedPartnerId(val || '')}
                options={partnerOptions}
                mode="single"
                searchable={true}
                sheetTitle="Default partner"
                placeholder="From paste / None"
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
                    {parsed.errorCount} Skipped
                  </span>
                )}
              </div>

              {isMobile ? (
                <div className="sys-flat-list" aria-label="Parsed meters preview">
                  {parsed.rows.map((row, idx) => (
                    <div
                      key={row.lineNumber}
                      className={`sys-flat-row sys-flat-row--stack${idx === 0 ? ' sys-flat-row--first' : ''}${
                        !row.valid ? ' is-error-row' : ''
                      }`}
                    >
                      <div className="sys-flat-row__head">
                        <span className="sys-field-value">
                          {row.data.serial_number || row.data.meter_code || '—'}
                          {row.data.serial_number && row.data.meter_code && row.data.serial_number !== row.data.meter_code ? (
                            <span className="sys-field-sub"> · {row.data.meter_code}</span>
                          ) : null}
                        </span>
                        {parsed.hasHubColumn && row.hubDisplay && (
                          <span className="badge-base">{row.hubDisplay}</span>
                        )}
                      </div>
                      <div className="sys-flat-row__head">
                        <span className="sys-field-sub">
                          {[row.data.meter_label, row.partnerDisplay].filter(Boolean).join(' · ') || `Line ${row.lineNumber}`}
                        </span>
                        {row.valid ? (
                          <span className="billing-bulk-valid-text">Ready</span>
                        ) : (
                          <span className="billing-bulk-error-text">{row.errors.join('; ')}</span>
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
                        {parsed.hasHubColumn && <th>Hub</th>}
                        <th>Code</th>
                        <th>Label</th>
                        <th>Zone</th>
                        <th>Serial</th>
                        <th>Partner</th>
                        <th>Machines</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parsed.rows.map((row) => (
                        <tr key={row.lineNumber} className={!row.valid ? 'is-error-row' : ''}>
                          <td className="billing-dir-mono">{row.lineNumber}</td>
                          {parsed.hasHubColumn && (
                            <td><span className="badge-base">{row.hubDisplay || '—'}</span></td>
                          )}
                          <td className="sys-field-value">{row.data.meter_code || '—'}</td>
                          <td>{row.data.meter_label || '—'}</td>
                          <td>{row.data.meter_group || '—'}</td>
                          <td className="billing-dir-mono">{row.data.serial_number || '—'}</td>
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
              )}
            </div>
          )}
        </div>

        <div className="sys-modal-footer">
          <button type="button" className="sys-btn-ghost sys-footer-cancel" onClick={onClose} disabled={submitting}>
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
              : `Import ${parsed.validRows.length} meter${parsed.validRows.length === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </TaskModal>
  );
};

export default HubMeterBulkImportModal;
