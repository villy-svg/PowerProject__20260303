import React from 'react';
import { getMappedMachines } from '../../../services/billing/billingMeterService';

/**
 * Renders neutral metadata badges for a meter's mapped chargers/machines.
 * Accepts either a pre-normalized `machines` array or a `meter` object.
 * Set `inline={true}` when embedding directly inside an existing flex strip.
 */
const MappedMachinesBadges = ({ meter = null, machines = null, inline = false }) => {
  const list = Array.isArray(machines) ? machines : getMappedMachines(meter);
  if (list.length === 0) return null;

  const badges = list.map((machine) => (
    <span key={machine} className="badge-base">
      {machine}
    </span>
  ));

  return inline ? <>{badges}</> : <div className="u-flex-wrap-gap-8">{badges}</div>;
};

export default MappedMachinesBadges;
