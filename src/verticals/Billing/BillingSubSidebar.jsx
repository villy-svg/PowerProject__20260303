import React from 'react';
import { BILLING_NAV_ITEMS } from '../../constants/verticalFeatures';
import VerticalSubSidebar from '../../components/layout/VerticalSubSidebar';

/** Vertical-specific sidebar navigation for Billing. */
const BillingSubSidebar = (props) => (
  <VerticalSubSidebar
    {...props}
    items={BILLING_NAV_ITEMS}
    ariaLabel="Billing navigation"
  />
);

export default BillingSubSidebar;
