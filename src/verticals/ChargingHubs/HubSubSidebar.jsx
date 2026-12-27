import React from 'react';
import { HUB_NAV_ITEMS } from '../../constants/verticalFeatures';
import VerticalSubSidebar from '../../components/layout/VerticalSubSidebar';

const HUB_ROOT_ALIASES = { hub_tasks: 'CHARGING_HUBS' };

/** Vertical-specific sidebar navigation for Charging Hubs. */
const HubSubSidebar = (props) => (
  <VerticalSubSidebar
    {...props}
    items={HUB_NAV_ITEMS}
    ariaLabel="Charging Hubs navigation"
    defaultRequireTruthy
    rootActiveAliases={HUB_ROOT_ALIASES}
  />
);

export default HubSubSidebar;
