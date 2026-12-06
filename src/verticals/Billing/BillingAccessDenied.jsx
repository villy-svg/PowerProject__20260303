import React from 'react';
import './MeterReadingsBoard.css';

/**
 * BillingAccessDenied
 *
 * Shared access-restricted empty state for Billing vertical views
 * (Accounts Overview, Meter Readings, and Partner Management).
 */
const BillingAccessDenied = ({ message }) => (
  <div className="meter-readings-board meter-readings-board--denied">
    <div className="meter-readings-empty-card">
      <h2>Access Restricted</h2>
      <p>{message}</p>
    </div>
  </div>
);

export default BillingAccessDenied;
