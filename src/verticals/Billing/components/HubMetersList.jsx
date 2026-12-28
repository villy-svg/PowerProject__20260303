import React from 'react';
import BaseDropdown from '../../../components/ui/BaseDropdown';
import { IconSettings, IconClock, IconCopy } from '../../../components/ui/Icons';
import { getParentMeterId } from '../../../services/billing/billingMeterService';
import MappedMachinesBadges from './MappedMachinesBadges';

/**
 * Responsive Hub Meters list: mobile card stack on small screens and sortable table on desktop.
 */
const HubMetersList = ({
  rows = [],
  meterById = null,
  showHub = false,
  isMobile = false,
  statusLens = 'active',
  sortConfig = { key: 'meter', dir: 'asc' },
  canCreateSetup = false,
  canUpdateSetup = false,
  inlinePartnerOptions = [],
  busyMeterId = null,
  onToggleSort,
  onInlinePartnerChange,
  onDuplicateMeter,
  onOpenLifecycle,
}) => {
  const renderSortHeader = (key, label, className = '') => {
    const isActive = sortConfig.key === key;
    return (
      <th
        className={className || undefined}
        aria-sort={isActive ? (sortConfig.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      >
        <button
          type="button"
          className={`hub-meter-sort-btn ${isActive ? 'is-active' : ''}`}
          onClick={() => onToggleSort(key)}
        >
          <span>{label}</span>
          <span className="hub-meter-sort-icon" aria-hidden="true">
            {isActive ? (sortConfig.dir === 'asc' ? '↑' : '↓') : '↕'}
          </span>
        </button>
      </th>
    );
  };

  if (isMobile) {
    return (
      <div className="billing-mobile-list">
        {rows.map((meter) => {
          const primaryId = meter.serial_number || meter.meter_code;
          const isReadOnlyMeter = !canUpdateSetup || meter.status === 'spoilt_retired';
          const parentId = getParentMeterId(meter);
          const parentMeter = parentId ? meterById?.get(parentId) : null;
          const subParts = [
            meter.serial_number && meter.meter_code !== meter.serial_number ? meter.meter_code : null,
            meter.meter_label,
            meter.meter_group,
          ].filter(Boolean);

          return (
            <article key={meter.id} className={`billing-mobile-card ${meter.status === 'spoilt_retired' ? 'is-muted' : ''}`}>
              <div className="u-flex-between">
                <div className="u-flex-wrap-gap-8 u-items-center">
                  {showHub && (meter.hub?.hub_code || meter.hub?.name) && (
                    <span className="badge-base">{meter.hub?.hub_code || meter.hub?.name}</span>
                  )}
                  <h4 className="hub-meter-mobile-label">{primaryId}</h4>
                </div>
                <div className="u-flex-wrap-gap-8 u-items-center">
                  <span
                    className={`badge-base ${
                      meter.status === 'spoilt_retired'
                        ? 'badge-danger'
                        : meter.status === 'spare'
                          ? 'badge-warning'
                          : 'badge-success'
                    }`}
                  >
                    {meter.status === 'spoilt_retired' ? 'Retired' : meter.status === 'spare' ? 'Spare' : 'Active'}
                  </span>
                  {canCreateSetup && (
                    <button
                      type="button"
                      className="sys-icon-btn sys-icon-btn--borderless"
                      aria-label={`Duplicate ${primaryId}`}
                      title="Duplicate meter"
                      onClick={() => onDuplicateMeter(meter)}
                    >
                      <IconCopy size={15} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="sys-icon-btn sys-icon-btn--borderless"
                    aria-label={isReadOnlyMeter ? `History ${primaryId}` : `Manage ${primaryId}`}
                    title={isReadOnlyMeter ? 'Assignment history' : 'Manage meter'}
                    onClick={() => onOpenLifecycle(isReadOnlyMeter ? 'history' : 'edit', meter)}
                  >
                    {isReadOnlyMeter ? <IconClock size={16} /> : <IconSettings size={16} />}
                  </button>
                </div>
              </div>

              {subParts.length > 0 && (
                <span className="billing-dir-muted">{subParts.join(' · ')}</span>
              )}

              <MappedMachinesBadges meter={meter} />

              {parentId && (
                <div className="u-flex-wrap-gap-8 u-items-center">
                  <span
                    className="badge-base"
                    title="Sub-meter: tracked individually, excluded from Approved Units totals to avoid double-counting its Master Meter"
                  >
                    Sub of {parentMeter?.meter_code || 'Master'}
                  </span>
                </div>
              )}

              <div className="billing-mobile-card__meta">
                <span>{meter.unit || 'kWh'} · ×{meter.multiplier ?? 1}</span>
                {meter.default_partner?.partner_code && (
                  <span className="badge-base">{meter.default_partner.partner_code}</span>
                )}
              </div>

              {meter.status === 'spoilt_retired' && meter.retired_reason && (
                <p className="hub-meter-retired-note">Retired: {meter.retired_reason}</p>
              )}
            </article>
          );
        })}
      </div>
    );
  }

  return (
    <div className="billing-dir-table-wrap">
      <table className="billing-dir-table hub-meters-table">
        <thead>
          <tr>
            {showHub && renderSortHeader('hub', 'Hub', 'hub-meter-col-hub')}
            {renderSortHeader('meter', 'Meter')}
            {renderSortHeader('partner', 'Partner', 'hub-meter-col-partner')}
            {renderSortHeader('unit', 'Unit', 'hub-meter-col-unit')}
            {statusLens === 'spoilt_retired' && renderSortHeader('retired_reason', 'Retired Reason')}
            <th className="hub-meter-col-actions">Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((meter, idx) => {
            const openUpward = rows.length > 2 && idx >= rows.length - 2;
            const primarySerial = meter.serial_number || meter.meter_code;
            const showDistinctCode =
              Boolean(meter.serial_number) && meter.meter_code !== meter.serial_number;
            const metaParts = [
              showDistinctCode ? meter.meter_code : null,
              meter.meter_label,
              meter.meter_group,
            ].filter(Boolean);

            const isReadOnlyMeter = !canUpdateSetup || meter.status === 'spoilt_retired';
            const parentId = getParentMeterId(meter);
            const parentMeter = parentId ? meterById?.get(parentId) : null;
            return (
              <tr key={meter.id} className={meter.status === 'spoilt_retired' ? 'is-muted' : ''}>
                {showHub && (
                  <td>
                    <span className="badge-base">
                      {meter.hub?.hub_code || meter.hub?.name || '—'}
                    </span>
                  </td>
                )}
                <td>
                  <div className="hub-meter-label-cell">
                    <div className="u-flex-wrap-gap-8 u-items-center">
                      <span className="hub-meter-name hub-meter-serial-primary">{primarySerial}</span>
                      {parentId && (
                        <span
                          className="badge-base"
                          title="Sub-meter: tracked individually, excluded from Approved Units totals to avoid double-counting its Master Meter"
                        >
                          Sub of {parentMeter?.meter_code || 'Master'}
                        </span>
                      )}
                    </div>
                    {metaParts.length > 0 && (
                      <span className="billing-dir-muted">{metaParts.join(' · ')}</span>
                    )}
                    <MappedMachinesBadges meter={meter} />
                  </div>
                </td>
                <td>
                  {isReadOnlyMeter ? (
                    <span className="badge-base">
                      {meter.default_partner?.partner_code || meter.default_partner?.partner_name || '—'}
                    </span>
                  ) : (
                    <div className="hub-meter-partner-inline">
                      <BaseDropdown
                        id={`meter-partner-${meter.id}`}
                        value={meter.default_tentative_partner_id || ''}
                        onChange={(val) => onInlinePartnerChange(meter, val)}
                        options={inlinePartnerOptions}
                        mode="single"
                        searchable={true}
                        disabled={busyMeterId === meter.id}
                        dropdownDirection={openUpward ? 'up' : 'down'}
                        sheetTitle={`Default Partner — ${meter.meter_code}`}
                        placeholder="None"
                      />
                    </div>
                  )}
                </td>
                <td className="billing-dir-mono">
                  {meter.unit || 'kWh'} · ×{meter.multiplier ?? 1}
                </td>
                {statusLens === 'spoilt_retired' && (
                  <td className="hub-meter-retired-cell">{meter.retired_reason || '—'}</td>
                )}
                <td className="hub-meter-actions-cell">
                  {canCreateSetup && (
                    <button
                      type="button"
                      className="sys-icon-btn sys-icon-btn--borderless"
                      aria-label={`Duplicate ${primarySerial}`}
                      title="Duplicate meter"
                      onClick={() => onDuplicateMeter(meter)}
                    >
                      <IconCopy size={15} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="sys-icon-btn sys-icon-btn--borderless"
                    aria-label={isReadOnlyMeter ? `History ${primarySerial}` : `Manage ${primarySerial}`}
                    title={isReadOnlyMeter ? 'Assignment history' : 'Manage meter'}
                    onClick={() => onOpenLifecycle(isReadOnlyMeter ? 'history' : 'edit', meter)}
                  >
                    {isReadOnlyMeter ? <IconClock size={16} /> : <IconSettings size={16} />}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

export default HubMetersList;
