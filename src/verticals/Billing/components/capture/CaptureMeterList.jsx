import React from 'react';
import { BoardViewToggle } from '../../../../components/ui/board-menu';
import { IconSearch, IconRefresh } from '../../../../components/ui/Icons';
import { getMappedMachines } from '../../../../services/billing/billingMeterService';
import { formatMeterNumber } from '../../../../services/billing/billingMeterReadingsService';

const FILTER_TABS = [
  { id: 'remaining', label: 'Remaining' },
  { id: 'captured', label: 'Captured' },
  { id: 'all', label: 'All' },
];

/**
 * Step 1: Select Meter Number from ONLY active meters in the confirmed hub.
 */
const CaptureMeterList = ({
  confirmedHub,
  readingDate = '',
  meters = [],
  filteredMeters = [],
  capturedByMeterId = new Map(),
  previousByMeterId = new Map(),
  remainingCount = 0,
  capturedCount = 0,
  listFilter = 'remaining',
  onListFilterChange,
  search = '',
  onSearchChange,
  loadingHub = false,
  onRefresh,
  onSelectMeter,
  onReShare,
  onStartUnlisted,
}) => (
  <section className="meter-capture-section" aria-label="Hub meter checklist">
    <div className="meter-capture-toolbar">
      <BoardViewToggle
        options={FILTER_TABS.map((tab) => {
          const count =
            tab.id === 'remaining'
              ? remainingCount
              : tab.id === 'captured'
                ? capturedCount
                : meters.length;
          return { value: tab.id, label: `${tab.label} (${count})` };
        })}
        value={listFilter}
        onChange={onListFilterChange}
        ariaLabel="Meter capture filter"
      />

      <div className="meter-capture-search-row">
        <div className="meter-capture-search">
          <IconSearch size={16} />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search meter number, asset key, or partner…"
            aria-label="Search hub meters"
          />
        </div>
        <button
          type="button"
          className="billing-ghost-btn billing-ghost-btn--icon"
          onClick={onRefresh}
          title="Refresh hub meters"
          aria-label="Refresh hub meters"
        >
          <IconRefresh size={16} />
        </button>
      </div>
    </div>

    {loadingHub ? (
      <div className="meter-capture-card billing-empty-state">
        Loading meters for {confirmedHub?.hub_code}…
      </div>
    ) : filteredMeters.length === 0 ? (
      <div className="meter-capture-card billing-empty-state">
        {meters.length === 0
          ? `No active meters are configured for ${confirmedHub?.name} yet.`
          : listFilter === 'remaining' && !search
            ? `All ${meters.length} meters at ${confirmedHub?.hub_code} are captured for ${readingDate}!`
            : 'No meters match your filter.'}
      </div>
    ) : (
      <div className="meter-capture-list">
        {filteredMeters.map((meter) => {
          const captured = capturedByMeterId.get(meter.id);
          const prev = previousByMeterId.get(meter.id);
          const primaryNumber = meter.serial_number || meter.meter_code;
          const machines = getMappedMachines(meter);
          const partnerCode = meter.default_partner?.partner_code || '';

          return (
            <div
              key={meter.id}
              className={`meter-capture-row ${captured ? 'is-captured' : ''}`}
            >
              <button
                type="button"
                className="meter-capture-row__main"
                onClick={() => onSelectMeter(meter)}
              >
                <div className="meter-capture-row__top">
                  <span className="meter-capture-meter-num">{primaryNumber}</span>
                  {partnerCode && (
                    <span className="meter-capture-code-badge">{partnerCode}</span>
                  )}
                  {captured && (
                    <span
                      className={`meter-capture-status-badge ${
                        captured.status === 'approved'
                          ? 'is-approved'
                          : captured.status === 'revision_requested'
                            ? 'is-revision'
                            : 'is-pending'
                      }`}
                    >
                      {captured.status === 'approved'
                        ? 'Approved'
                        : captured.status === 'revision_requested'
                          ? 'Revision Needed'
                          : 'Pending'}
                    </span>
                  )}
                </div>

                <div className="meter-capture-row__sub">
                  <span>
                    {meter.meter_code !== primaryNumber ? `Key ${meter.meter_code} · ` : ''}
                    {meter.meter_label}
                  </span>
                  {machines.length > 0 && (
                    <span className="meter-capture-machines">{machines.join(' | ')}</span>
                  )}
                </div>

                <div className="meter-capture-row__stats">
                  {captured ? (
                    <span>
                      {captured.status === 'revision_requested' ? 'Revision note: ' : 'Captured: '}
                      <strong>
                        {captured.status === 'revision_requested'
                          ? captured.rejection_reason || 'Please retake meter photo'
                          : captured.entry_type === 'unable_to_read'
                            ? 'Unable to read'
                            : `${formatMeterNumber(captured.approved_reading ?? captured.submitted_reading)} ${meter.unit || 'kWh'}`}
                      </strong>
                    </span>
                  ) : (
                    <span>
                      Prev:{' '}
                      <strong>
                        {prev ? `${formatMeterNumber(prev.value)} ${meter.unit || 'kWh'}` : 'First reading'}
                      </strong>
                    </span>
                  )}
                  {Number(meter.multiplier) !== 1 && (
                    <span>CT ×{meter.multiplier}</span>
                  )}
                </div>
              </button>

              {captured?.whatsapp_caption_snapshot && (
                <button
                  type="button"
                  className="billing-ghost-btn billing-ghost-btn--sm"
                  onClick={() => onReShare(captured.whatsapp_caption_snapshot, null, captured.id)}
                >
                  Re-Share
                </button>
              )}
            </div>
          );
        })}
      </div>
    )}

    <div className="meter-capture-footer-link">
      <button
        type="button"
        className="billing-ghost-btn"
        onClick={onStartUnlisted}
      >
        Meter not listed in {confirmedHub?.hub_code}? Flag Unlisted Meter
      </button>
    </div>
  </section>
);

export default CaptureMeterList;
