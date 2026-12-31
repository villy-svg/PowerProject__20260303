import React, { useState, useRef, useEffect } from 'react';
import { usePushNotifications } from '../../hooks/usePushNotifications';
import { usePushNotificationContext } from '../../app/contexts/PushNotificationContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import BottomSheet from './BottomSheet';
import { IconBell, IconX } from './Icons';
import './NotificationBell.css';

const formatTimeAgo = (dateString) => {
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now - date;
  const diffMins = Math.floor(diffMs / 60000);

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;

  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;

  return date.toLocaleDateString();
};

const NotificationBell = ({ user, compact = false }) => {
  const { isMobile } = useIsMobile();
  const pushCtx = usePushNotificationContext();

  // Always call hook unconditionally (Rules of Hooks); when PushNotificationProvider
  // is present above us, disable fallback fetches so zero duplicate queries run.
  const fallbackState = usePushNotifications({
    user,
    enableNativeRegistration: false,
    enableInAppFeed: !pushCtx,
  });

  const {
    notifications = [],
    unreadCount = 0,
    markAsRead,
    markAllAsRead,
    pushCapable = false,
    iosNeedsInstall = false,
    permissionStatus = 'unsupported',
    isSubscribed = false,
    isSubscribing = false,
    pushError = null,
    enableNotifications,
  } = pushCtx || fallbackState;

  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

  // Desktop click-outside dismissal (mobile BottomSheet manages its own backdrop/Escape/back)
  useEffect(() => {
    if (!isOpen || isMobile) return undefined;
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, isMobile]);

  const handleNotificationClick = async (notification) => {
    if (!notification.read && typeof markAsRead === 'function') {
      await markAsRead(notification.id);
    }
    setIsOpen(false);
  };

  const showEnableBanner = pushCapable && (permissionStatus === 'prompt' || (permissionStatus === 'granted' && !isSubscribed));
  const showDeniedHint = pushCapable && permissionStatus === 'denied';

  const panelContent = (
    <>
      <div className="notification-header">
        <h3>Notifications</h3>
        <div className="notification-header-actions">
          {unreadCount > 0 && (
            <button type="button" className="mark-all-btn" onClick={markAllAsRead}>
              Mark all read
            </button>
          )}
          {isMobile && (
            <button
              type="button"
              className="notification-sheet-close"
              onClick={() => setIsOpen(false)}
              aria-label="Close notifications"
            >
              <IconX size={16} />
            </button>
          )}
        </div>
      </div>

      {showEnableBanner && typeof enableNotifications === 'function' && (
        <div className="notification-optin-bar">
          <span className="notification-optin-text">Get alerts in your device tray</span>
          <button
            type="button"
            className="notification-optin-btn"
            onClick={enableNotifications}
            disabled={isSubscribing}
          >
            {isSubscribing ? 'Enabling…' : 'Enable'}
          </button>
        </div>
      )}

      {showDeniedHint && (
        <div className="notification-status-note">
          Tray alerts are blocked in browser or device settings.
        </div>
      )}

      {iosNeedsInstall && (
        <div className="notification-status-note">
          Tap Share → Add to Home Screen in Safari to get iPhone tray alerts.
        </div>
      )}

      {pushError && (
        <div className="notification-status-note notification-status-note--error" role="alert">
          {pushError}
        </div>
      )}

      <ul className="notification-list">
        {notifications.length === 0 ? (
          <li className="notification-empty">No notifications yet</li>
        ) : (
          notifications.map((notif) => (
            <li
              key={notif.id}
              className={`notification-item ${!notif.read ? 'unread' : ''}`}
              onClick={() => handleNotificationClick(notif)}
            >
              <p className="notification-title">{notif.title}</p>
              <p className="notification-body">{notif.body}</p>
              <span className="notification-time">{formatTimeAgo(notif.created_at)}</span>
            </li>
          ))
        )}
      </ul>
    </>
  );

  return (
    <div
      className={`notification-bell-container ${compact ? 'notification-bell-container--compact' : ''}`}
      ref={dropdownRef}
    >
      <button
        type="button"
        className={`bell-button ${isOpen ? 'active' : ''}`}
        onClick={() => setIsOpen(!isOpen)}
        aria-label="Notifications"
        aria-expanded={isOpen}
      >
        <IconBell size={compact ? 16 : 20} />
        {unreadCount > 0 && (
          <span className="bell-badge">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen && isMobile && (
        <BottomSheet
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          ariaLabel="Notifications"
          className="notification-mobile-sheet"
        >
          {panelContent}
        </BottomSheet>
      )}

      {isOpen && !isMobile && (
        <div className="notification-dropdown">
          {panelContent}
        </div>
      )}
    </div>
  );
};

export default NotificationBell;
