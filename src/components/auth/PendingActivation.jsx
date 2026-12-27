// @prod-critical
import React from 'react';
import powerLogo from '../../assets/powerpod-logo.png';
import { IconLock } from '../ui/Icons';
import './PendingActivation.css';

const PendingActivation = ({ onLogout, onStopImpersonating }) => {
  return (
    <div className="pending-activation-container">
      <div className="pending-activation-card">
        <div className="pending-activation-header">
          <img src={powerLogo} alt="PowerProject Logo" className="logo-svg-large" />
          <h1 className="brand-title">PowerProject</h1>
        </div>

        <div className="activation-status-badge">
          <span className="badge-glow"></span>
          <span className="badge-text">Account Pending Activation</span>
        </div>

        <div className="pending-activation-content">
          <h2>Access Request Submitted</h2>
          <p>
            Your profile has been created successfully and is currently set to <strong>inactive</strong>.
          </p>
          <p className="instruction-text">
            For security, a Master Admin must verify and activate your account before you can access the workspace.
          </p>
          <div className="support-notice">
            <IconLock size={16} className="u-opacity-60" />
            <span>If you believe this is in error, please contact your operations manager.</span>
          </div>
        </div>

        {onStopImpersonating && (
          <button type="button" onClick={onStopImpersonating} className="halo-button logout-btn">
            Exit Impersonation
          </button>
        )}

        <button type="button" onClick={onLogout} className="halo-button logout-btn">
          Sign Out & Return
        </button>
      </div>
    </div>
  );
};

export default PendingActivation;
