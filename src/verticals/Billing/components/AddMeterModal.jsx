import React, { useMemo } from 'react';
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
 * Unified Add Meter modal (Desktop 2-col / Phone 1-col via TaskModal) for HubMetersSetup.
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
      title="Add Meter"
      onSubmit={onSubmit}
      saving={saving}
      submitLabel="+ Add Meter"
      savingLabel="Adding..."
      status={modalError ? { type: 'error', text: modalError } : undefined}
      modalClassName="hub-meter-clean-form billing-form-reset"
    >

          <div className="form-row-grid">
            <div className="form-group">
              <label htmlFor="meter-hub-placement">Hub / Placement</label>
              <div className="form-input-container">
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
                  sheetTitle="Hub / Placement"
                  placeholder="Select Hub or Spare Pool..."
                />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="meter-partner-select">Default Partner</label>
              <div className="form-input-container">
                <BaseDropdown
                  id="meter-partner-select"
                  value={meterForm.default_tentative_partner_id}
                  onChange={(val) =>
                    setMeterForm((prev) => ({ ...prev, default_tentative_partner_id: val || '' }))
                  }
                  options={partnerOptions}
                  mode="single"
                  searchable={true}
                  sheetTitle="Default Partner"
                  placeholder="None"
                />
              </div>
            </div>
          </div>

          <div className="form-row-grid">
            <div className="form-group">
              <label htmlFor="meter-code-input">Meter Code *</label>
              <div className="form-input-container">
                <input
                  id="meter-code-input"
                  type="text"
                  value={meterForm.meter_code}
                  onChange={(e) =>
                    setMeterForm((prev) => ({ ...prev, meter_code: normalizeMeterCode(e.target.value) }))
                  }
                  placeholder="e.g. MTR01"
                  required
                />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="meter-label-input">Meter Label *</label>
              <div className="form-input-container">
                <input
                  id="meter-label-input"
                  type="text"
                  value={meterForm.meter_label}
                  onChange={(e) => setMeterForm((prev) => ({ ...prev, meter_label: e.target.value }))}
                  placeholder="e.g. Bay 01 Charger"
                  required
                />
              </div>
            </div>
          </div>

          <div className="form-row-grid">
            <div className="form-group">
              <label htmlFor="meter-group-input">Zone / Group</label>
              <div className="form-input-container">
                <input
                  id="meter-group-input"
                  type="text"
                  value={meterForm.meter_group}
                  onChange={(e) => setMeterForm((prev) => ({ ...prev, meter_group: e.target.value }))}
                  placeholder="e.g. Zone A"
                />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="meter-serial-input">Serial #</label>
              <div className="form-input-container">
                <input
                  id="meter-serial-input"
                  type="text"
                  value={meterForm.serial_number}
                  onChange={(e) => setMeterForm((prev) => ({ ...prev, serial_number: e.target.value }))}
                  placeholder="Optional"
                />
              </div>
            </div>
          </div>

          <div className="form-row-grid">
            <div className="form-group">
              <label htmlFor="meter-unit-select">Unit</label>
              <div className="form-input-container">
                <BaseDropdown
                  id="meter-unit-select"
                  value={meterForm.unit}
                  onChange={(val) => setMeterForm((prev) => ({ ...prev, unit: val || 'kWh' }))}
                  options={METER_UNITS}
                  mode="single"
                  searchable={false}
                  sheetTitle="Meter Unit"
                />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="meter-mult-input">Multiplier</label>
              <div className="form-input-container">
                <input
                  id="meter-mult-input"
                  type="number"
                  step="any"
                  min="0.0001"
                  inputMode="decimal"
                  value={meterForm.multiplier}
                  onChange={(e) => setMeterForm((prev) => ({ ...prev, multiplier: e.target.value }))}
                  required
                />
              </div>
            </div>
          </div>

          {!isSparePlacement && parentMeterOptions.length > 1 && (
            <div className="form-group">
              <label htmlFor="meter-parent-select">Master Meter (Optional — if this is a sub-meter)</label>
              <div className="form-input-container">
                <BaseDropdown
                  id="meter-parent-select"
                  value={meterForm.parent_meter_id || ''}
                  onChange={(val) =>
                    setMeterForm((prev) => ({ ...prev, parent_meter_id: val || '' }))
                  }
                  options={parentMeterOptions}
                  mode="single"
                  searchable={true}
                  sheetTitle="Master Meter"
                  placeholder="None (Counted in totals)"
                />
              </div>
              <span className="billing-dir-muted">
                Sub-meters are still tracked &amp; approved, but excluded from Approved Units totals so the Master Meter is not double-counted.
              </span>
            </div>
          )}

          <div className="form-group">
            <label htmlFor="meter-machines-input">Mapped Machines (comma or | separated)</label>
            <div className="form-input-container">
              <input
                id="meter-machines-input"
                type="text"
                value={meterForm.mapped_machines_text}
                onChange={(e) =>
                  setMeterForm((prev) => ({ ...prev, mapped_machines_text: e.target.value }))
                }
                placeholder="e.g. CHG-01, CHG-02, SWAP-03"
              />
            </div>
            <MappedMachinesBadges machines={addPreviewMachines} />
          </div>
    </FormModalShell>
  );
};

export default AddMeterModal;
