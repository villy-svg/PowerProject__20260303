import React, { useEffect, useState } from 'react';
import BottomSheet from './BottomSheet';
import FloatingToast from './FloatingToast';
import { IconBell, IconX } from './Icons';
import { useIsMobile } from '../../hooks/useIsMobile';
import { usePushNotificationContext } from '../../app/contexts/PushNotificationContext';
import './NotificationPermissionModal.css';

const PROMPT_DELAY_MS = 2500;

/**
 * NotificationPermissionModal
 *
 * Non-blocking soft-prompt pop-up that explains push notifications and triggers
 * the OS/browser permission dialog directly from a user tap (required for iOS
 * Safari Add-to-Home-Screen and Chrome).
 *
 * - Mobile (<1024px): portaled BottomSheet (thumb-zone)
 * - Desktop (>=1024px): centered canonical .sys-modal-card--sm
 * - iOS Safari (non-standalone): concise 2-step "Add to Home Screen" tip
 * - Never collides with onboarding tutorials or OTA restart/APK modals (`blocked` prop)
 */
export const NotificationPermissionModal = ({
  isOpen,
  iosNeedsInstall = false,
  isSubscribing = false,
  pushError = null,
  onEnable,
  onDismiss,
}) => {
  const { isMobile } = useIsMobile();

  useEffect(() => {
    if (!isOpen || isMobile) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && typeof onDismiss === 'function') {
        onDismiss();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isMobile, onDismiss]);

  if (!isOpen) return null;

  const title = iosNeedsInstall ? 'Get iPhone notifications' : 'Enable notifications';

  const content = (
    <div className="push-prompt-content">
      <div className="sys-modal-header push-prompt-header">
        <div className="push-prompt-title-row">
          <span className="push-prompt-icon" aria-hidden="true">
            <IconBell size={18} />
          </span>
          <h3 className="sys-modal-title">{title}</h3>
        </div>
        <button
          type="button"
          className="sys-modal-close-btn push-prompt-close-btn"
          onClick={onDismiss}
          aria-label="Close"
        >
          <IconX size={16} />
        </button>
      </div>

      <div className="push-prompt-body">
        {iosNeedsInstall ? (
          <>
            <p className="push-prompt-copy">
              Add PowerProject to your iPhone Home Screen to receive alerts in your notification tray.
            </p>
            <ol className="push-prompt-steps">
              <li>Tap <strong>Share</strong> at the bottom of Safari.</li>
              <li>Tap <strong>Add to Home Screen</strong>, then open PowerProject to turn on alerts.</li>
            </ol>
          </>
        ) : (
          <p className="push-prompt-copy">
            Receive alerts in your device notification tray when tasks are assigned, updated, or attendance needs review.
          </p>
        )}

        {pushError && (
          <p className="push-prompt-error" role="alert">
            {pushError}
          </p>
        )}
      </div>

      <div className="sys-modal-footer sys-modal-footer--equal push-prompt-footer">
        {iosNeedsInstall ? (
          <button
            type="button"
            className="push-prompt-btn push-prompt-btn--primary"
            onClick={onDismiss}
          >
            Got it
          </button>
        ) : (
          <>
            <button
              type="button"
              className="push-prompt-btn push-prompt-btn--secondary"
              onClick={onDismiss}
              disabled={isSubscribing}
            >
              Not now
            </button>
            <button
              type="button"
              className="push-prompt-btn push-prompt-btn--primary"
              onClick={onEnable}
              disabled={isSubscribing}
            >
              {isSubscribing ? 'Enabling…' : 'Enable notifications'}
            </button>
          </>
        )}
      </div>
    </div>
  );

  if (isMobile) {
    return (
      <BottomSheet
        isOpen={isOpen}
        onClose={onDismiss}
        ariaLabel={title}
        className="push-prompt-sheet"
      >
        {content}
      </BottomSheet>
    );
  }

  return (
    <div
      className="sys-modal-overlay push-prompt-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget && typeof onDismiss === 'function') {
          onDismiss();
        }
      }}
    >
      <div className="sys-modal-card sys-modal-card--sm push-prompt-card">
        {content}
      </div>
    </div>
  );
};

/**
 * PushNotificationOverlays
 *
 * Connected wrapper mounted inside PushNotificationProvider in AppShell so
 * AppShell itself never re-renders on notification/toast updates.
 */
export const PushNotificationOverlays = ({ blocked = false, delayMs = PROMPT_DELAY_MS }) => {
  const pushCtx = usePushNotificationContext();
  const [delayElapsed, setDelayElapsed] = useState(false);

  const shouldOfferPrompt = Boolean(pushCtx?.shouldOfferPrompt);
  const canSchedulePrompt = shouldOfferPrompt && !blocked && delayMs > 0;

  useEffect(() => {
    if (!canSchedulePrompt) return undefined;
    const timer = setTimeout(() => setDelayElapsed(true), delayMs);
    return () => {
      clearTimeout(timer);
      setDelayElapsed(false);
    };
  }, [canSchedulePrompt, delayMs]);

  if (!pushCtx) return null;

  const showPrompt = shouldOfferPrompt && !blocked && (delayMs <= 0 || delayElapsed);

  return (
    <>
      <NotificationPermissionModal
        isOpen={showPrompt}
        iosNeedsInstall={pushCtx.iosNeedsInstall}
        isSubscribing={pushCtx.isSubscribing}
        pushError={pushCtx.pushError}
        onEnable={pushCtx.enableNotifications}
        onDismiss={pushCtx.dismissPrompt}
      />

      {pushCtx.foregroundToast && (
        <FloatingToast
          icon={<IconBell size={16} />}
          title={pushCtx.foregroundToast.title}
          subtitle={pushCtx.foregroundToast.body}
          tone="info"
          autoDismissMs={5000}
          onDismiss={pushCtx.dismissForegroundToast}
          dismissAriaLabel="Dismiss push alert"
          className="push-foreground-toast"
        />
      )}
    </>
  );
};

export default NotificationPermissionModal;
