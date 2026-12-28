/**
 * OTARestartModal.jsx
 *
 * Unified app-update confirmation modal supporting two modes:
 *  - mode="ota" (default): Shown after an OTA bundle finishes downloading so
 *    the user can restart immediately or apply on next launch.
 *  - mode="apk": Shown on native Android when the installed APK binary is older
 *    than MIN_NATIVE_APK_VERSION and requires installing the latest signed APK.
 *
 * Skill compliance:
 * - UI Design System: squircle radius, halo-button, CSS variables only (via ConfirmDialog)
 * - Safe Code Modification (§1D): component union — shares ConfirmDialog + version chips
 * - Runtime Stability: all props safely accessed
 * - Hybrid Mobile: caller is responsible for platform guard
 */

import React, { useState } from 'react';
import ConfirmDialog from '../ui/ConfirmDialog';
import { IconRefresh } from '../ui/Icons';
import './OTARestartModal.css';

const OTARestartModal = ({
  mode = 'ota',
  currentVersion,
  newVersion,
  onRestartNow,
  onRestartLater,
  onDownloadApk,
  onDismiss,
}) => {
  const isApkMode = mode === 'apk';
  // Prevent double-taps from triggering duplicate reloads or browser downloads
  const [isWorking, setIsWorking] = useState(false);

  const handleConfirm = async () => {
    if (isWorking) return;
    setIsWorking(true);
    try {
      if (isApkMode) {
        await (onDownloadApk || onRestartNow)?.();
        setIsWorking(false);
      } else {
        onRestartNow?.();
      }
    } catch {
      setIsWorking(false);
    }
  };

  const handleClose = () => {
    (isApkMode ? (onDismiss || onRestartLater) : onRestartLater)?.();
  };

  const title = isApkMode ? 'APK Update Required' : 'Update Ready';
  const message = isApkMode
    ? 'This release includes new Android capabilities (such as direct photo sharing to WhatsApp) that require installing the latest APK. Tap below to download, then tap Update.'
    : 'The new version has been downloaded and is ready to install. Restart now to activate it, or continue and it will apply automatically on next launch.';
  const confirmLabel = isApkMode
    ? (isWorking ? 'Opening Download…' : 'Download APK')
    : (isWorking ? 'Restarting…' : 'Restart Now');
  const cancelLabel = isApkMode ? 'Later' : 'Restart Later';

  return (
    <ConfirmDialog
      isOpen
      onClose={handleClose}
      onConfirm={handleConfirm}
      icon={<IconRefresh size={24} />}
      title={title}
      message={message}
      confirmLabel={confirmLabel}
      cancelLabel={cancelLabel}
      loading={isWorking}
    >
      <div className="ota-modal__version-row">
        {currentVersion && (
          <span className="ota-modal__version-chip ota-modal__version-chip--old">
            {isApkMode ? `APK v${currentVersion}` : `v${currentVersion}`}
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
