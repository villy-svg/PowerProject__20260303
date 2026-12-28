import React from 'react';
import { formatMeterNumber } from '../../../services/billing/billingMeterReadingsService';
import BillingAccordionCard from '../BillingAccordionCard';
import ReadingsTableView from './ReadingsTableView';

/**
 * By Hub accordion list displaying active meters and their latest period reading per hub.
 */
const HubReadingsAccordion = ({
  hubGroups = [],
  meterById = null,
  expandedIds = {},
  isMobile = false,
  onToggleExpand,
  onSelectMeter,
}) => {
  if (hubGroups.length === 0) {
    return (
      <p className="billing-dir-empty">
        No active hub meters found yet. Add meters in Hub Meters Setup to populate this command center.
      </p>
    );
  }

  return (
    <div className="billing-dir-accordion-list">
      {hubGroups.map((group) => (
        <BillingAccordionCard
          key={group.hubId}
          badge={group.hubCode || 'HUB'}
          title={group.hubName}
          rightText={`${formatMeterNumber(group.approvedUnits)} kWh`}
          isOpen={Boolean(expandedIds[group.hubId])}
          onToggle={() => onToggleExpand(group.hubId)}
          bodyClassName="billing-dir-table-wrap"
          meta={
            <>
              <span>{group.capturedCount}/{group.totalMeters} captured</span>
              {group.pendingCount > 0 && (
                <span className="meter-nav-meta--warn">· {group.pendingCount} pending</span>
              )}
            </>
          }
        >
          <ReadingsTableView
            mode="hub_meters"
            items={group.meters}
            meterById={meterById}
            isMobile={isMobile}
            onSelectMeter={onSelectMeter}
          />
        </BillingAccordionCard>
      ))}
    </div>
  );
};

export default HubReadingsAccordion;
