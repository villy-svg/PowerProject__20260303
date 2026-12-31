/**
 * PushNotificationContext.jsx
 *
 * Single application-wide push notification provider mounted in AppShell with `realUser`
 * (never `impersonatedUser`) so:
 *   - Native FCM & Web Push listeners register exactly once.
 *   - Foreground pushes update both the FloatingToast and NotificationBell in sync.
 *   - UserProfile / MobileProfileSheet, NotificationBell, and NotificationPermissionModal
 *     all share live permission status and enable/disable actions.
 *   - AuthContext.handleLogout cleans up the active device token/subscription before signOut().
 */

import React, { createContext, useContext, useEffect } from 'react';
import { usePushNotifications } from '../../hooks/usePushNotifications';
import { pushNotificationService } from '../../services/core/pushNotificationService';

const PushNotificationContext = createContext(null);

export function PushNotificationProvider({ user, onNotificationTap, children }) {
  const pushState = usePushNotifications({
    user,
    onNotificationTap,
    enableNativeRegistration: true,
    enableInAppFeed: true,
  }) || null;

  const logoutHandler = pushState?.onLogout;

  // Wire pre-signOut token cleanup into pushNotificationService without circular imports
  useEffect(() => {
    if (typeof logoutHandler !== 'function') return undefined;
    return pushNotificationService.registerPushLogoutHandler(logoutHandler);
  }, [logoutHandler]);

  return (
    <PushNotificationContext.Provider value={pushState}>
      {children}
    </PushNotificationContext.Provider>
  );
}

/**
 * Returns the shared PushNotificationContext value, or null when rendered outside
 * the provider (e.g., isolated unit tests).
 */
// eslint-disable-next-line react-refresh/only-export-components
export function usePushNotificationContext() {
  return useContext(PushNotificationContext);
}
