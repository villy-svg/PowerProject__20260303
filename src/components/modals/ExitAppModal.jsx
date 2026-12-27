/**
 * ExitAppModal.jsx
 *
 * Native-only confirmation modal that appears when the user presses the
 * hardware back button on the Dashboard (the root screen).
 * On web, this component renders nothing — the platform guard is internal.
 *
 * Usage: Rendered inside MobileLayout.jsx. Reads showExitModal from context.
 *
 * Skill compliance:
 * - hybrid-mobile-deployment §4 Platform Guards
 * - ui-design-system §5 Modals, §12 Apple-Inspired Premium Design
 */
import React from 'react';
import { Capacitor } from '@capacitor/core';
import { useAppNavigation } from '../../app/contexts/AppNavigationContext';
import ConfirmDialog from '../ui/ConfirmDialog';
import { IconLogOut } from '../ui/Icons';

const ExitAppModal = () => {
  const { showExitModal, setShowExitModal } = useAppNavigation();

  // This modal only makes sense on a native platform
  if (!Capacitor.isNativePlatform()) return null;

  const handleExit = async () => {
    try {
      const { App } = await import('@capacitor/app');
      App.exitApp();
    } catch (err) {
      console.error('[ExitAppModal] Failed to call App.exitApp():', err);
    }
  };

  return (
    <ConfirmDialog
      isOpen={showExitModal}
      onClose={() => setShowExitModal(false)}
      onConfirm={handleExit}
      variant="sheet"
      confirmTone="danger"
      icon={<IconLogOut size={22} />}
      title="Exit PowerProject?"
      message="Are you sure you want to close the app?"
      cancelLabel="Stay"
      confirmLabel="Exit App"
    />
  );
};

export default ExitAppModal;
