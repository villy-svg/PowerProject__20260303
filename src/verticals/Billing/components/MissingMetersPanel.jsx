import React from 'react';

/**
 * Missing / Uncaptured Meters drill-down panel for MeterReadingsNavigator.
 */
const MissingMetersPanel = ({
  missingMeters = [],
  activePeriodText = '',
  backLensLabel = '',
  isMobile = false,
  onBack,
  onSelectMeter,
}) => (
  <div className="meter-nav-missing-panel">
    <div className="u-flex-between u-mb-12">
      <span className="billing-dir-muted">
        Missing / Uncaptured Meters for {activePeriodText} ({missingMeters.length})
      </span>
      <button
        type="button"
        className="billing-ghost-btn billing-dir-row-btn"
        onClick={onBack}
      >
        Back to {backLensLabel}
      </button>
    </div>

    {missingMeters.length === 0 ? (
      <p className="billing-dir-empty">
        100% of active meters have been captured for {activePeriodText}.
      </p>
    ) : isMobile ? (
      <div className="billing-mobile-list">
        {missingMeters.map((m) => (
          <button
            key={m.id}
            type="button"
            className="billing-mobile-card billing-mobile-card--interactive"
            onClick={() => onSelectMeter(m)}
          >
            <div className="billing-mobile-card__top">
              <div className="meter-nav-reading-card__id">
                <span className="badge-base">{m.hub?.hub_code || m.hub?.name || '—'}</span>
                <strong className="meter-nav-code">{m.meter_code}</strong>
              </div>
              <span className="badge-base">Missing</span>
            </div>
            <div className="billing-mobile-card__meta">
              <span>{m.meter_label}{m.meter_group ? ` · ${m.meter_group}` : ''}</span>
              <span>·</span>
              <span>{m.default_partner?.partner_name || 'No partner'}</span>
            </div>
          </button>
        ))}
      </div>
    ) : (
      <div className="billing-dir-table-wrap">
        <table className="billing-dir-table">
          <thead>
            <tr>
              <th>Hub</th>
              <th>Meter Code</th>
              <th>Label &amp; Zone</th>
              <th>Default Partner</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {missingMeters.map((m) => (
              <tr key={m.id}>
                <td><span className="badge-base">{m.hub?.hub_code || m.hub?.name || '—'}</span></td>
                <td><span className="badge-base">{m.meter_code}</span></td>
                <td>{m.meter_label}{m.meter_group ? ` · ${m.meter_group}` : ''}</td>
                <td>{m.default_partner?.partner_name || '—'}</td>
                <td>
                  <button
                    type="button"
                    className="billing-ghost-btn billing-dir-row-btn"
                    onClick={() => onSelectMeter(m)}
                  >
                    History
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </div>
);

export default MissingMetersPanel;
