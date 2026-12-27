/**
 * OTARestartModal.jsx
 *
 * Modal shown after the OTA bundle has been fully downloaded and applied.
 * The user can restart the app immediately to activate the new version,
 * or dismiss and let it apply on the next natural restart.
 *
 * Props:
 *  - currentVersion  {string}   — Installed version e.g. "2.3.2"
 *  - newVersion      {string}   — Downloaded version e.g. "2.3.5"
 *  - onRestartNow    {function} — Calls CapacitorUpdater.reload()
 *  - onRestartLater  {function} — Dismisses the modal
 *
 * Skill compliance:
 * - UI Design System: squircle radius, halo-button, CSS variables only
 * - Runtime Stability: all props safely accessed
 * - Hybrid Mobile: caller is responsible for platform guard
 */

import React, { useState } from 'react';
import ConfirmDialog from '../ui/ConfirmDialog';
import { IconRefresh } from '../ui/Icons';
import './OTARestartModal.css';

const OTARestartModal = ({ currentVersion, newVersion, onRestartNow, onRestartLater }) => {
  // Prevent double-taps from triggering two reloads at once
  const [isRestarting, setIsRestarting] = useState(false);

  const handleRestartNow = () => {
    if (isRestarting) return;
    setIsRestarting(true);
    onRestartNow?.();
  };

  return (
    <ConfirmDialog
      isOpen
      onClose={onRestartLater}
      onConfirm={handleRestartNow}
      icon={<IconRefresh size={24} />}
      title="Update Ready"
      message="The new version has been downloaded and is ready to install. Restart now to activate it, or continue and it will apply automatically on next launch."
      confirmLabel={isRestarting ? 'Restarting…' : 'Restart Now'}
      cancelLabel="Restart Later"
      loading={isRestarting}
    >
      <div className="ota-modal__version-row">
        {currentVersion && (
          <span className="ota-modal__version-chip ota-modal__version-chip--old">
            v{currentVersion}
          </span>
        )}
        <span className="ota-modal__arrow" aria-hidden="true">→</span>
        {newVersion && (
          <span className="ota-modal__version-chip ota-modal__version-chip--new">
            v{newVersion}
          </span>
        )}
      </div>
    </ConfirmDialog>
  );
};

export default OTARestartModal;
