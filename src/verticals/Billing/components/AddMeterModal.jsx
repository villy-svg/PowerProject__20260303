import React, { useMemo } from 'react';
import { useLayoutShell } from '../../../app/shells/useLayoutShell';
import FormModalShell from '../../../components/ui/FormModalShell';
import BaseDropdown from '../../../components/ui/BaseDropdown';
import {
  METER_UNITS,
  normalizeMeterCode,
  normalizeMappedMachines,
  buildParentMeterOptions,
} from '../../../services/billing/billingMeterService';
import MappedMachinesBadges from './MappedMachinesBadges';

/**
 * Unified Add Meter modal for HubMetersSetup.
 * Composes canonical systemSheets.css single-border primitives, inline 3-choice Unit chips,
 * and Sentence-case labels on one unified 12px alignment rail.
 */
const AddMeterModal = ({
  isOpen = false,
  onClose,
  meterForm,
  setMeterForm,
  placementOptions = [],
  partnerOptions = [],
  meters = [],
  modalError = '',
  saving = false,
  onSubmit,
}) => {
  const { isMobile } = useLayoutShell();

  const addPreviewMachines = useMemo(
    () => normalizeMappedMachines(meterForm?.mapped_machines_text || ''),
    [meterForm?.mapped_machines_text]
  );

  const isSparePlacement = !meterForm?.hub_id || meterForm.hub_id === '__spare__';
  const parentMeterOptions = useMemo(
    () => buildParentMeterOptions(meters, { hubId: meterForm?.hub_id }),
    [meters, meterForm?.hub_id]
  );

  return (
    <FormModalShell
      isOpen={isOpen}
      onClose={onClose}
      title="Add meter"
      onSubmit={onSubmit}
      saving={saving}
      submitLabel="Add meter"
      savingLabel="Adding..."
      status={modalError ? { type: 'error', text: modalError } : undefined}
      modalClassName="billing-form-reset"
    >
      {/* Primary identity & placement chips */}
      <div className="sys-chip-grid">
        <div className="sys-chip sys-chip--editable">
          <label htmlFor="meter-code-input" className="sys-field-label">
            Meter code *
          </label>
          <input
            id="meter-code-input"
            type="text"
            enterKeyHint="next"
            className="sys-chip-input"
            value={meterForm.meter_code}
            onChange={(e) =>
              setMeterForm((prev) => ({ ...prev, meter_code: normalizeMeterCode(e.target.value) }))
            }
            placeholder="e.g. MTR01"
            required
          />
        </div>

        <div className="sys-chip sys-chip--editable">
          <label htmlFor="meter-label-input" className="sys-field-label">
            Meter label *
          </label>
          <input
            id="meter-label-input"
            type="text"
            enterKeyHint="next"
            className="sys-chip-input"
            value={meterForm.meter_label}
            onChange={(e) => setMeterForm((prev) => ({ ...prev, meter_label: e.target.value }))}
            placeholder="e.g. Bay 01 charger"
            required
          />
        </div>

        <div className="sys-chip sys-chip--editable">
          <label htmlFor="meter-hub-placement" className="sys-field-label">
            Hub / placement
          </label>
          <BaseDropdown
            id="meter-hub-placement"
            value={meterForm.hub_id}
            onChange={(val) =>
              setMeterForm((prev) => ({
                ...prev,
                hub_id: val || '__spare__',
                parent_meter_id: '',
              }))
            }
            options={placementOptions}
            mode="single"
            searchable={true}
            sheetTitle="Hub / placement"
            placeholder="Select hub or spare pool"
          />
        </div>

        <div className="sys-chip sys-chip--editable">
          <label htmlFor="meter-partner-select" className="sys-field-label">
            Default partner
          </label>
          <BaseDropdown
            id="meter-partner-select"
            value={meterForm.default_tentative_partner_id}
            onChange={(val) =>
              setMeterForm((prev) => ({ ...prev, default_tentative_partner_id: val || '' }))
            }
            options={partnerOptions}
            mode="single"
            searchable={true}
            sheetTitle="Default partner"
            placeholder="None"
          />
        </div>
      </div>

      {/* Secondary details on unified 12px hairline rail */}
      <div className="sys-flat-list">
        <div className={`sys-flat-row sys-flat-row--first${isMobile ? ' sys-flat-row--stack' : ''}`}>
          <span className="sys-field-label" id="meter-unit-label">
            Unit
          </span>
          <div className="sys-seg-group" role="group" aria-labelledby="meter-unit-label">
            {METER_UNITS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`sys-seg-btn${(meterForm.unit || 'kWh') === opt.value ? ' is-active' : ''}`}
                aria-pressed={(meterForm.unit || 'kWh') === opt.value}
                onClick={() => setMeterForm((prev) => ({ ...prev, unit: opt.value }))}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="sys-flat-row sys-flat-row--stack">
          <div className="sys-chip-grid">
            <div className="sys-chip sys-chip--editable">
              <label htmlFor="meter-mult-input" className="sys-field-label">
                Multiplier
              </label>
              <input
                id="meter-mult-input"
                type="number"
                step="any"
                min="0.0001"
                inputMode="decimal"
                enterKeyHint="next"
                className="sys-chip-input"
                value={meterForm.multiplier}
                onChange={(e) => setMeterForm((prev) => ({ ...prev, multiplier: e.target.value }))}
                required
              />
            </div>

            <div className="sys-chip sys-chip--editable">
              <label htmlFor="meter-serial-input" className="sys-field-label">
                Serial number
              </label>
              <input
                id="meter-serial-input"
                type="text"
                enterKeyHint="next"
                className="sys-chip-input"
                value={meterForm.serial_number}
                onChange={(e) => setMeterForm((prev) => ({ ...prev, serial_number: e.target.value }))}
                placeholder="Optional"
              />
            </div>
          </div>
        </div>

        <div className="sys-flat-row sys-flat-row--stack">
          <div className="sys-chip sys-chip--editable">
            <label htmlFor="meter-group-input" className="sys-field-label">
              Zone / group
            </label>
            <input
              id="meter-group-input"
              type="text"
              enterKeyHint="next"
              className="sys-chip-input"
              value={meterForm.meter_group}
              onChange={(e) => setMeterForm((prev) => ({ ...prev, meter_group: e.target.value }))}
              placeholder="e.g. Zone A"
            />
          </div>
        </div>

        {!isSparePlacement && parentMeterOptions.length > 1 && (
          <div className="sys-flat-row sys-flat-row--stack">
            <div className="sys-flat-row__head">
              <label htmlFor="meter-parent-select" className="sys-field-label">
                Master meter (optional)
              </label>
              <div className="sys-flat-row__control">
                <BaseDropdown
                  id="meter-parent-select"
                  value={meterForm.parent_meter_id || ''}
                  onChange={(val) =>
                    setMeterForm((prev) => ({ ...prev, parent_meter_id: val || '' }))
                  }
                  options={parentMeterOptions}
                  mode="single"
                  searchable={true}
                  sheetTitle="Master meter"
                  placeholder="None"
                />
              </div>
            </div>
            <span className="sys-field-sub">
              Sub-meters are excluded from Approved Units totals to avoid double-counting.
            </span>
          </div>
        )}

        <div className="sys-flat-row sys-flat-row--stack">
          <div className="sys-chip sys-chip--editable">
            <label htmlFor="meter-machines-input" className="sys-field-label">
              Mapped machines
            </label>
            <input
              id="meter-machines-input"
              type="text"
              enterKeyHint="done"
              className="sys-chip-input"
              value={meterForm.mapped_machines_text}
              onChange={(e) =>
                setMeterForm((prev) => ({ ...prev, mapped_machines_text: e.target.value }))
              }
              placeholder="CHG-01, CHG-02, SWAP-03 (comma or |)"
            />
          </div>
          <MappedMachinesBadges machines={addPreviewMachines} />
        </div>
      </div>
    </FormModalShell>
  );
};

export default AddMeterModal;
