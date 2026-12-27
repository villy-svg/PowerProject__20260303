import React from 'react';
import StateCard from '../../components/ui/StateCard';

/**
 * BillingAccessDenied
 * Thin domain alias over global StateCard for Billing vertical views.
 */
const BillingAccessDenied = ({ message }) => (
  <StateCard variant="denied" card title="Access Restricted" message={message} />
);

export default BillingAccessDenied;
