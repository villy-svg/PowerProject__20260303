import React from 'react';
import { IconEye, IconClock, IconCheck } from '../../../components/ui/Icons';
import {
  formatMeterNumber,
  getEffectiveReadingValue,
  getEffectivePartner,
  getParentMeterId,
  hasAnomalies,
  isEditedByChecker,
} from '../../../services/billing/billingMeterReadingsService';
import { isSelfSubmission } from '../../../services/billing/billingMeterApprovalService';
import ReadingStatusBadge from './ReadingStatusBadge';

const SUB_METER_TOOLTIP =
  'Sub-meter: excluded from Approved Units totals to avoid double-counting its Master Meter';

const renderSubMeterBadge = (parentId, parentMeter) =>
  parentId ? (
    <span className="badge-base" title={SUB_METER_TOOLTIP}>
      Sub of {parentMeter?.meter_code || 'Master'}
    </span>
  ) : null;

const isRowReviewable = (reading, canReview) =>
  Boolean(
    canReview &&
      reading &&
      (reading.status === 'pending_approval' ||
        (reading.status === 'approved' && hasAnomalies(reading)))
  );

/**
 * Unified mobile card list and desktop table view for MeterReadingsNavigator.
 * Supports both:
 * - mode="readings"   (All Readings ledger, By Partner, By Month — with optional bulk approve)
 * - mode="hub_meters" (By Hub accordion rows — { meter, latestReading } pairs)
 */
const ReadingsTableView = ({
  mode = 'readings',
  rows = [],
  items = [],
  meterById = null,
  showPartner = true,
  isMobile = false,
  canReview = false,
  isMasterAdmin = false,
  userId = null,
  selectedPendingIds = null,
  bulkApproving = false,
  bulkAllowSelfOverride = false,
  isRowBulkApprovable,
  onToggleSelectRow,
  onToggleSelectAllInRows,
  onClearSelectedRows,
  onBulkApprove,
  onToggleBulkAllowSelfOverride,
  onSelectMeter,
  onReviewReading,
}) => {
  const isHubMode = mode === 'hub_meters';
  const entries = isHubMode
    ? items.map(({ meter, latestReading, periodApprovedUnits = null, isUnclosedMidMonth = false, periodToDate = null }) => ({
        key: meter.id,
        meter,
        reading: latestReading || null,
        periodApprovedUnits,
        isUnclosedMidMonth,
        periodToDate,
        hub: meter.hub || null,
        partner: getEffectivePartner(latestReading) || meter.default_partner || null,
        meterTarget: meter,
      }))
    : rows.map((r) => ({
        key: r.meter_id ? `${r.meter_id}:${r.id}` : r.id,
        meter: r.meter || null,
        reading: r,
        periodApprovedUnits: r.periodApprovedUnits ?? null,
        isUnclosedMidMonth: false,
        periodToDate: null,
        hub: r.hub || null,
        partner: getEffectivePartner(r),
        meterTarget: r.meter ? { ...r.meter, hub: r.hub } : null,
      }));

  // Resolve display values using period rollup metadata when present (opening -> latest & summed units)
  const getDisplaySummary = (reading, periodApprovedUnits, meter) => {
    const displayUnits = periodApprovedUnits ?? reading?.periodApprovedUnits ?? reading?.units_consumed;
    const displayPrev =
      reading?.periodOpeningReading !== undefined ? reading.periodOpeningReading : reading?.previous_reading;
    const displayVal =
      reading?.periodLatestReading !== undefined ? reading.periodLatestReading : getEffectiveReadingValue(reading);
    const displayDate = reading?.periodLatestDate || reading?.reading_date;
    const unitsText =
      displayUnits != null ? `${formatMeterNumber(displayUnits)} ${meter?.unit || 'kWh'}` : '—';
    return { displayPrev, displayVal, displayDate, unitsText };
  };

  if (isMobile) {
    return (
      <div className="billing-mobile-list">
        {entries.map(({ key, meter, reading, periodApprovedUnits, isUnclosedMidMonth, periodToDate, hub, partner, meterTarget }) => {
          const { displayPrev, displayVal, displayDate, unitsText } = getDisplaySummary(reading, periodApprovedUnits, meter);
          const parentId = getParentMeterId(meter);
          const parentMeter = parentId ? meterById?.get(parentId) : null;
          const showHubAnomaly = isHubMode && (isUnclosedMidMonth || hasAnomalies(reading));
          const hubAnomalyTitle = isUnclosedMidMonth
            ? `Last captured on ${displayDate} — no closing reading on ${periodToDate}`
            : 'Reading has active anomaly flags';
          const canReviewRow = !isHubMode && isRowReviewable(reading, canReview);
          const canOpenHistory = Boolean(meterTarget);

          return (
            <button
              key={key}
              type="button"
              disabled={!isHubMode && !canReviewRow && !canOpenHistory}
              className={`billing-mobile-card billing-mobile-card--interactive ${
                !isHubMode && reading?.status === 'superseded' ? 'is-muted' : ''
              }`.trim()}
              onClick={() => {
                if (canReviewRow) {
                  onReviewReading?.(reading.actionableReading || reading);
                } else if (canOpenHistory) {
                  onSelectMeter?.(meterTarget);
                }
              }}
            >
              <div className="billing-mobile-card__top">
                <div className="meter-nav-reading-card__id">
                  {!isHubMode && (
                    <span className="badge-base">{hub?.hub_code || hub?.name || '—'}</span>
                  )}
                  <strong className="meter-nav-code">{meter?.meter_code || '—'}</strong>
                  {renderSubMeterBadge(parentId, parentMeter)}
                  {meter?.meter_label && (
                    <span className="meter-nav-reading-card__label">{meter.meter_label}</span>
                  )}
                </div>
                <span
                  className={`meter-nav-units ${parentId ? 'meter-nav-usage-val--sub' : ''}`.trim()}
                  title={parentId ? 'Excluded from Approved Units totals (counted via Master Meter)' : undefined}
                >
                  {unitsText}
                </span>
              </div>

              <div className="billing-mobile-card__meta">
                {showPartner && <span>{partner?.partner_name || 'No partner'}</span>}
                {isHubMode ? (
                  reading && (
                    <>
                      <span>·</span>
                      <span className="billing-dir-mono">{displayDate}</span>
                      <span>·</span>
                      <span className="billing-dir-mono">
                        {displayPrev ?? '—'} → {displayVal ?? '—'}
                      </span>
                    </>
                  )
                ) : (
                  <>
                    {showPartner && <span>·</span>}
                    <span className="billing-dir-mono">{displayDate}</span>
                  </>
                )}
              </div>

              <div className="billing-mobile-card__bottom">
                {isHubMode ? (
                  <>
                    <div className="meter-nav-reading-card__badges">
                      <ReadingStatusBadge status={reading?.status} fallbackLabel="Missing" />
                      {showHubAnomaly && (
                        <span className="badge-base badge-danger" title={hubAnomalyTitle}>
                          Anomaly
                        </span>
                      )}
                    </div>
                    {reading && (
                      <span className={`badge-base ${reading.shared_to_whatsapp_at ? 'badge-success' : ''}`}>
                        {reading.shared_to_whatsapp_at ? 'Shared' : 'Not Shared'}
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <span className="billing-dir-mono">
                      {displayPrev ?? '—'} → {displayVal ?? '—'}
                    </span>
                    <div className="meter-nav-reading-card__badges">
                      <ReadingStatusBadge status={reading?.status} />
                      {hasAnomalies(reading) && <span className="badge-base badge-danger">Anomaly</span>}
                      {isEditedByChecker(reading) && <span className="badge-base badge-info">Edited</span>}
                    </div>
                  </>
                )}
              </div>
            </button>
          );
        })}
      </div>
    );
  }

  const approvableRows =
    !isHubMode && canReview && isRowBulkApprovable ? rows.filter(isRowBulkApprovable) : [];
  const showBulkSelect = approvableRows.length > 0;
  const selectedInViewRows =
    showBulkSelect && selectedPendingIds
      ? approvableRows.filter((r) => selectedPendingIds.has(r.id))
      : [];
  const selectedInViewCount = selectedInViewRows.length;
  const allSelectedInView = showBulkSelect && selectedInViewCount === approvableRows.length;
  const hasSelfInView = selectedInViewRows.some((r) => isSelfSubmission(r, userId));

  return (
    <>
      {selectedInViewCount > 0 && (
        <div className="meter-nav-bulk-bar" role="region" aria-label="Bulk approve selected readings">
          <span className="meter-nav-bulk-count">
            <strong>{selectedInViewCount}</strong> selected
          </span>
          <div className="meter-nav-bulk-actions">
            {hasSelfInView && isMasterAdmin && (
              <label className="meter-nav-bulk-override">
                <input
                  type="checkbox"
                  checked={bulkAllowSelfOverride}
                  onChange={(e) => onToggleBulkAllowSelfOverride?.(e.target.checked)}
                  disabled={bulkApproving}
                />
                <span>Override self-approval</span>
              </label>
            )}
            <button
              type="button"
              className="halo-button billing-dir-row-btn"
              onClick={() => onBulkApprove?.(selectedInViewRows)}
              disabled={bulkApproving || (hasSelfInView && !bulkAllowSelfOverride)}
            >
              <IconCheck size={13} />
              {bulkApproving ? 'Approving...' : `Approve ${selectedInViewCount}`}
            </button>
            <button
              type="button"
              className="billing-dir-text-btn billing-dir-text-btn--danger"
              onClick={() => onClearSelectedRows?.(selectedInViewRows)}
              disabled={bulkApproving}
            >
              Clear
            </button>
          </div>
        </div>
      )}

      <table className="billing-dir-table meter-nav-table">
        <thead>
          <tr>
            {showBulkSelect && (
              <th className="meter-nav-col-check">
                <input
                  type="checkbox"
                  checked={allSelectedInView}
                  onChange={() => onToggleSelectAllInRows?.(rows)}
                  aria-label="Select all pending readings"
                />
              </th>
            )}
            <th>Meter</th>
            {showPartner && <th>Partner</th>}
            <th>Usage</th>
            <th>Status</th>
            <th className="meter-nav-col-action" aria-label="Action" />
          </tr>
        </thead>
        <tbody>
          {entries.map(({ key, meter, reading, periodApprovedUnits, isUnclosedMidMonth, periodToDate, hub, partner, meterTarget }) => {
            const { displayPrev, displayVal, displayDate, unitsText } = getDisplaySummary(reading, periodApprovedUnits, meter);
            const parentId = getParentMeterId(meter);
            const parentMeter = parentId ? meterById?.get(parentId) : null;
            const showHubAnomaly = isHubMode && (isUnclosedMidMonth || hasAnomalies(reading));
            const hubAnomalyTitle = isUnclosedMidMonth
              ? `Last captured on ${displayDate} — no closing reading on ${periodToDate}`
              : 'Reading has active anomaly flags';
            const canSelectRow = showBulkSelect && isRowBulkApprovable(reading);

            return (
              <tr
                key={key}
                className={!isHubMode && reading?.status === 'superseded' ? 'is-muted' : ''}
              >
                {showBulkSelect && (
                  <td className="meter-nav-col-check">
                    {canSelectRow ? (
                      <input
                        type="checkbox"
                        checked={Boolean(selectedPendingIds?.has(reading.id))}
                        onChange={() => onToggleSelectRow?.(reading.id)}
                        aria-label={`Select ${meter?.meter_code || 'reading'} for bulk approval`}
                      />
                    ) : null}
                  </td>
                )}
                <td>
                  <div className="meter-nav-cell-stack">
                    {isHubMode ? (
                      <>
                        <div className="u-flex-wrap-gap-8 u-items-center">
                          <span className="meter-nav-code">{meter?.meter_code}</span>
                          {renderSubMeterBadge(parentId, parentMeter)}
                        </div>
                        {(meter?.meter_label || displayDate) && (
                          <span className="meter-nav-cell-sub">
                            {meter?.meter_label && <span>{meter.meter_label}</span>}
                            {meter?.meter_label && displayDate && (
                              <span aria-hidden="true">·</span>
                            )}
                            {displayDate && (
                              <span className="billing-dir-mono" title="Last captured date">
                                Last: {displayDate}
                              </span>
                            )}
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        {meter ? (
                          <div className="u-flex-wrap-gap-8 u-items-center">
                            <button
                              type="button"
                              className="meter-nav-meter-link"
                              onClick={() => onSelectMeter?.(meterTarget)}
                              title="View meter reading history"
                            >
                              <span className="meter-nav-code">{meter.meter_code}</span>
                              {meter.meter_label && (
                                <span className="meter-nav-sub-inline">{meter.meter_label}</span>
                              )}
                            </button>
                            {renderSubMeterBadge(parentId, parentMeter)}
                          </div>
                        ) : (
                          <span>—</span>
                        )}
                        <span className="meter-nav-cell-sub">
                          <span>{hub?.hub_code || hub?.name || '—'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="billing-dir-mono">{displayDate}</span>
                        </span>
                      </>
                    )}
                  </div>
                </td>
                {showPartner && (
                  <td className="meter-nav-partner-cell">{partner?.partner_name || '—'}</td>
                )}
                <td>
                  <div className="meter-nav-cell-stack">
                    <span
                      className={`meter-nav-usage-val ${parentId ? 'meter-nav-usage-val--sub' : ''}`.trim()}
                      title={parentId ? 'Excluded from Approved Units totals (counted via Master Meter)' : undefined}
                    >
                      {unitsText}
                    </span>
                    {(!isHubMode || reading) && (
                      <span className="meter-nav-cell-sub billing-dir-mono">
                        {displayPrev ?? '—'} → {displayVal ?? '—'}
                      </span>
                    )}
                  </div>
                </td>
                <td>
                  {isHubMode ? (
                    <div className="meter-nav-cell-stack">
                      <div className="meter-nav-status-inline">
                        <ReadingStatusBadge
                          status={reading?.status}
                          fallbackLabel="Missing"
                          variant="dot"
                        />
                        {showHubAnomaly && (
                          <span
                            className="meter-nav-status-flag meter-nav-status-flag--danger"
                            title={hubAnomalyTitle}
                          >
                            anomaly
                          </span>
                        )}
                      </div>
                      {reading && (
                        <span className="meter-nav-cell-sub">
                          {reading.shared_to_whatsapp_at ? 'Shared on WhatsApp' : 'Not shared'}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="meter-nav-status-inline">
                      <ReadingStatusBadge status={reading?.status} variant="dot" />
                      {hasAnomalies(reading) && (
                        <span className="meter-nav-status-flag meter-nav-status-flag--danger">
                          anomaly
                        </span>
                      )}
                      {isEditedByChecker(reading) && (
                        <span className="meter-nav-status-flag">edited</span>
                      )}
                    </div>
                  )}
                </td>
                <td className="meter-nav-col-action">
                  {!isHubMode && isRowReviewable(reading, canReview) ? (
                    <button
                      type="button"
                      className="sys-icon-btn sys-icon-btn--borderless sys-icon-btn--accent"
                      onClick={() => onReviewReading?.(reading.actionableReading || reading)}
                      aria-label="Review"
                      title={reading.status === 'approved' ? 'Review anomaly' : 'Review reading'}
                    >
                      <IconEye size={15} strokeWidth={1.8} />
                    </button>
                  ) : meterTarget ? (
                    <button
                      type="button"
                      className="sys-icon-btn sys-icon-btn--borderless"
                      onClick={() => onSelectMeter?.(meterTarget)}
                      aria-label="History"
                      title="View meter history"
                    >
                      <IconClock size={15} strokeWidth={1.7} />
                    </button>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
};

export default ReadingsTableView;
