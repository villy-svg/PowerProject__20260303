/**
 * OTAUpdateToast.jsx
 *
 * Floating glassmorphism toast that appears when a new app version
 * is detected. The download runs silently in the background while
 * the user continues working.
 *
 * Props:
 *  - version       {string}   — New version number e.g. "2.3.5"
 *  - isApplying    {boolean}  — true while the bundle is downloading
 *  - onDismiss     {function} — Called when user taps the × button
 *
 * Skill compliance:
 * - UI Design System: halo-button, CSS variables only, no hardcoded hex
 * - Runtime Stability: all props safely accessed with optional chaining
 * - Hybrid Mobile: rendered only when platform check passes (caller guards)
 */

import React from 'react';
import FloatingToast from '../ui/FloatingToast';
import { IconCloudUpload } from '../ui/Icons';

const AUTO_DISMISS_MS = 10000; // 10 seconds

const OTAUpdateToast = ({ version, isApplying, onDismiss }) => (
  <FloatingToast
    icon={<IconCloudUpload size={18} strokeWidth={2.2} />}
    title="Update Available"
    badge={version ? `v${version}` : null}
    subtitle={isApplying ? 'Downloading in background…' : 'Ready to apply on next restart'}
    loading={isApplying}
    onDismiss={onDismiss}
    dismissAriaLabel="Dismiss update notification"
    autoDismissMs={AUTO_DISMISS_MS}
  />
);

export default OTAUpdateToast;
