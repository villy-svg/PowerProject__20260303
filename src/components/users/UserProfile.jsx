// @prod-critical
import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { Capacitor } from '@capacitor/core';
import { APP_VERSION } from '../../constants/appVersion';
import { otaUpdateService } from '../../services/core/otaUpdateService';
import BankChangeRequestModal from './BankChangeRequestModal';
import UserIdCardModal from './UserIdCardModal';
import MobileProfileSheet from './MobileProfileSheet';
import { useOTAContext } from '../../app/contexts/OTAContext';
import { usePushNotificationContext } from '../../app/contexts/PushNotificationContext';
import { useBackButtonClose } from '../../app/contexts/AppNavigationContext';
import { useTaskBoard } from '../../app/contexts/TaskBoardContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { supabase } from '../../services/core/supabaseClient';
import {
  IconBell,
  IconIdCard,
  IconRefresh,
  IconArrowLeft,
  IconChevronRightSingle,
  IconUser,
} from '../ui/Icons';
import './UserProfile.css';

const UserProfile = ({
  user,
  onConfigClick,
  onLogout,
  realUser,
  impersonatedUser,
  impersonationUsers,
  onImpersonate,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [menuView, setMenuView] = useState('main'); // 'main' | 'impersonate'
  const [searchQuery, setSearchQuery] = useState('');
  const [showBankHint, setShowBankHint] = useState(false);
  const [showBankChangeModal, setShowBankChangeModal] = useState(false);
  const [showIdCardModal, setShowIdCardModal] = useState(false);
  const [isBankUpdatePending, setIsBankUpdatePending] = useState(false);
  const dropdownRef = useRef(null);

  const {
    updateAvailable,
    updateVersion,
    downloadComplete,
    isChecking,
    isApplying,
    manualCheckStatus,
    nativeApkVersion,
    apkUpdateRequired,
    apkTargetVersion,
    isOpeningApkDownload,
    checkForUpdate,
    downloadApkUpdate,
  } = useOTAContext() || {};

  const { isMobile } = useIsMobile();
  const { fetchTasks } = useTaskBoard() || {};
  const pushCtx = usePushNotificationContext();

  // Persistent notification opt-in / status row (available on Android APK, PWA, iOS A2HS & Desktop)
  const notificationAction = useMemo(() => {
    if (!pushCtx || (!pushCtx.pushCapable && !pushCtx.iosNeedsInstall)) return null;
    if (pushCtx.iosNeedsInstall) {
      return {
        label: 'iPhone Alerts: Add to Home Screen',
        tone: 'muted',
        disabled: true,
        onClick: null,
      };
    }
    if (pushCtx.isSubscribing) {
      return {
        label: 'Updating Notifications…',
        tone: 'checking',
        disabled: true,
        onClick: null,
      };
    }
    if (pushCtx.permissionStatus === 'denied') {
      return {
        label: 'Notifications Blocked (Settings)',
        tone: 'danger',
        disabled: true,
        onClick: null,
      };
    }
    if (pushCtx.permissionStatus === 'granted' && pushCtx.isSubscribed) {
      return {
        label: 'Notifications: On',
        tone: 'success',
        disabled: false,
        onClick: () => pushCtx.disableNotifications?.(),
      };
    }
    return {
      label: 'Enable Notifications',
      tone: 'idle',
      disabled: false,
      onClick: () => pushCtx.enableNotifications?.(),
    };
  }, [pushCtx]);

  // Always show "Update App" for phone/mobile users (native APK + mobile viewport in browser/dev) or if an update was detected
  const showUpdateButton = Boolean(Capacitor.isNativePlatform() || isMobile || updateAvailable || apkUpdateRequired);
  const hasActionableUpdate = Boolean(apkUpdateRequired || updateAvailable);

  const getUpdateButtonClass = () => {
    if (hasActionableUpdate) return 'dropdown-item update-item';
    if (isChecking) return 'dropdown-item update-item--checking';
    if (manualCheckStatus === 'up_to_date') return 'dropdown-item update-item--up-to-date';
    if (manualCheckStatus === 'error') return 'dropdown-item update-item--error';
    return 'dropdown-item update-item--idle';
  };

  const getUpdateButtonLabel = () => {
    if (apkUpdateRequired) {
      if (isOpeningApkDownload) return 'Opening APK Download…';
      return apkTargetVersion ? `Install APK Update (v${apkTargetVersion})` : 'Install APK Update';
    }
    if (downloadComplete) {
      return updateVersion ? `Restart to Update (v${updateVersion})` : 'Restart to Update';
    }
    if (isApplying) {
      return updateVersion ? `Downloading Update (v${updateVersion})…` : 'Downloading Update…';
    }
    if (updateAvailable) {
      return updateVersion ? `Update App Available (v${updateVersion})` : 'Update App Available';
    }
    if (isChecking) {
      return 'Checking for Updates…';
    }
    if (manualCheckStatus === 'up_to_date') {
      return `✓ App is Up to Date (v${APP_VERSION})`;
    }
    if (manualCheckStatus === 'error') {
      return 'Update Check Failed — Tap to Retry';
    }
    return 'Update App';
  };

  // Show both OTA web version and installed APK binary version whenever they differ
  const versionLabel =
    nativeApkVersion && nativeApkVersion !== APP_VERSION
      ? `v${APP_VERSION} · APK v${nativeApkVersion}`
      : `v${APP_VERSION}`;

  const closeMenuTimerRef = useRef(null);

  const closeMenu = useCallback(() => {
    setIsOpen(false);
    if (closeMenuTimerRef.current) clearTimeout(closeMenuTimerRef.current);
    closeMenuTimerRef.current = setTimeout(() => {
      setMenuView('main');
      setSearchQuery('');
    }, 200);
  }, []);

  useEffect(() => () => {
    if (closeMenuTimerRef.current) clearTimeout(closeMenuTimerRef.current);
  }, []);

  const closeIdCardModal = useCallback(() => {
    setShowIdCardModal(false);
  }, []);

  useBackButtonClose(isOpen, closeMenu);
  // Close the digital ID card modal on Android/mobile hardware back press
  useBackButtonClose(showIdCardModal, closeIdCardModal);

  // Desktop-only click-outside dismissal (mobile sheet handles its own backdrop light-dismiss)
  useEffect(() => {
    if (!isOpen || isMobile) return;
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        closeMenu();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, isMobile, closeMenu]);

  useEffect(() => {
    // Only query pending bank task when menu is open and the bank request modal is closed
    if (!user?.employeeId || !isOpen || showBankChangeModal) return;
    let cancelled = false;

    const checkPendingBankTask = async () => {
      try {
        const { data, error } = await supabase
          .from('tasks')
          .select('id')
          .not('stage_id', 'in', '(COMPLETED,DEPRIORITIZED)')
          .ilike('description', '%BANK_UPDATE%')
          .ilike('description', `%${user.employeeId}%`)
          .limit(1);

        if (error) throw error;
        if (!cancelled) {
          setIsBankUpdatePending(Array.isArray(data) && data.length > 0);
        }
      } catch (err) {
        if (!cancelled) {
          console.error("Error checking pending bank task:", err);
        }
      }
    };

    checkPendingBankTask();
    return () => { cancelled = true; };
  }, [user?.employeeId, showBankChangeModal, isOpen]);

  useEffect(() => {
    if (window.innerWidth <= 768) {
      setShowBankHint(true);
    }
  }, []);

  const displayName = user?.name || "Guest User";
  const initials = displayName
    .split(' ')
    .filter(Boolean)
    .map(n => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  const roleLabel = user?.roleId ? user.roleId.replace(/_/g, ' ').toUpperCase() : 'GUEST';
  const employeeRoleLabel = [
    user?.department,
    user?.employeeRole ? user.employeeRole.replace(/_/g, ' ').toUpperCase() : null,
  ].filter(Boolean).join(' • ');

  const handleToggleClick = () => {
    if (!isOpen) {
      setIsOpen(true);
      if (showBankHint) setShowBankHint(false);
    } else {
      closeMenu();
    }
  };

  const handleOpenIdCard = useCallback(() => {
    closeMenu();
    setShowIdCardModal(true);
  }, [closeMenu]);

  const handleUpdateClick = useCallback(() => {
    // If installed APK binary is below MIN_NATIVE_APK_VERSION → open signed APK download
    if (apkUpdateRequired) {
      if (!isOpeningApkDownload && typeof downloadApkUpdate === 'function') {
        closeMenu();
        downloadApkUpdate();
      }
      return;
    }
    // If bundle already downloaded → close menu and restart immediately into new version
    if (downloadComplete) {
      closeMenu();
      otaUpdateService.restartNow();
    } else if (!isChecking && !isApplying && typeof checkForUpdate === 'function') {
      // Force an immediate check (bypasses 1-hour throttle); keep menu open for inline status
      checkForUpdate({ force: true });
    }
  }, [apkUpdateRequired, isOpeningApkDownload, downloadApkUpdate, downloadComplete, isChecking, isApplying, checkForUpdate, closeMenu]);

  const handleHardRefresh = useCallback(async () => {
    closeMenu();
    // Clear cached app/profile/roster/query data while preserving Supabase auth session (sb-*-auth-token)
    try {
      localStorage.removeItem('power_project_user');
      localStorage.removeItem('power_project_react_query_cache');
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const key = localStorage.key(i);
        if (key && key.startsWith('power_project_cache_')) {
          localStorage.removeItem(key);
        }
      }
    } catch (e) { console.error(e); }
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.getRegistrations) {
      try {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((reg) => reg.unregister()));
      } catch (e) { console.error(e); }
    }
    if ('caches' in window) {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map(key => caches.delete(key)));
      } catch (e) { console.error(e); }
    }
    window.location.reload(true);
  }, [closeMenu]);

  const filteredImpersonationUsers = useMemo(() => {
    if (!impersonationUsers) return [];
    // Exclude inactive accounts (is_active === false) from the user simulation list
    const activeUsers = impersonationUsers.filter(u => u && u.is_active !== false);
    if (!searchQuery) return activeUsers;
    const q = searchQuery.toLowerCase();
    return activeUsers.filter(u =>
      (u.name || '').toLowerCase().includes(q) ||
      (u.role_id || '').toLowerCase().includes(q)
    );
  }, [impersonationUsers, searchQuery]);

  return (
    <div className="user-profile-container" ref={dropdownRef}>
      <button className="user-profile-toggle" onClick={handleToggleClick}>
        <div className="user-info-text">
          <span className="user-name">{displayName}</span>
          <span className="user-role">{user?.role}</span>
        </div>
        <div className={`user-avatar ${showBankHint ? 'bank-hint-glow' : ''}`}>
          <IconUser size={16} strokeWidth={2.5} />
        </div>
      </button>

      {showBankHint && !isOpen && (
        <div className="bank-details-hint-dialog" onClick={() => setShowBankHint(false)}>
          <div className="hint-pointer"></div>
          <span className="hint-text-en">Your Bank Details Here</span>
          <span className="hint-text-kn">ಬ್ಯಾಂಕ್ ವಿವರಗಳು ಇಲ್ಲಿ</span>
        </div>
      )}

      {isOpen && isMobile && (
        <MobileProfileSheet
          user={user}
          displayName={displayName}
          initials={initials}
          roleLabel={roleLabel}
          employeeRoleLabel={employeeRoleLabel}
          isBankUpdatePending={isBankUpdatePending}
          realUser={realUser}
          impersonatedUser={impersonatedUser}
          menuView={menuView}
          setMenuView={setMenuView}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          filteredImpersonationUsers={filteredImpersonationUsers}
          showUpdateButton={showUpdateButton}
          updateAvailable={hasActionableUpdate}
          isChecking={isChecking}
          isApplying={isApplying || isOpeningApkDownload}
          manualCheckStatus={manualCheckStatus}
          updateButtonLabel={getUpdateButtonLabel()}
          notificationAction={notificationAction}
          versionLabel={versionLabel}
          onClose={closeMenu}
          onOpenBankModal={() => setShowBankChangeModal(true)}
          onOpenIdCard={handleOpenIdCard}
          onUpdateClick={handleUpdateClick}
          onConfigClick={onConfigClick}
          onHardRefresh={handleHardRefresh}
          onLogout={onLogout}
          onImpersonate={onImpersonate}
        />
      )}

      {isOpen && !isMobile && (
        <div className="user-dropdown-menu">
          {menuView === 'main' ? (
            <>
              <div className="dropdown-user-info">
                <div className="dropdown-user-details">
                  <span className="dropdown-user-name">{displayName}</span>
                  <span className="dropdown-user-role">{roleLabel}</span>
                  {employeeRoleLabel && (
                    <span className="dropdown-user-employee-role">{employeeRoleLabel}</span>
                  )}
                </div>
              </div>

              <div className="dropdown-divider" />

              <div className="dropdown-section">
                <div className="dropdown-section-header">
                  <div className="bank-section-title-row">
                    <span>Bank Details</span>
                    {isBankUpdatePending && (
                      <span className="ui-badge warning">
                        ⏳ Pending
                      </span>
                    )}
                  </div>
                  {(user?.employeeId || user?.bankDetails) && (
                    <button
                      className="dropdown-action-btn"
                      onClick={() => setShowBankChangeModal(true)}
                      disabled={isBankUpdatePending}
                    >
                      Update
                    </button>
                  )}
                </div>
                <div className="dropdown-static-content">
                  {user?.bankDetails ? (
                    <>
                      <div className="bank-info-grid">
                        <span className="bank-label">A/C Name</span>
                        <span className="bank-value">{user.bankDetails.accountName || 'N/A'}</span>
                        <span className="bank-label">A/C No</span>
                        <span className="bank-value">{user.bankDetails.accountNumber || 'N/A'}</span>
                        <span className="bank-label">IFSC</span>
                        <span className="bank-value">{user.bankDetails.ifscCode || 'N/A'}</span>
                        <span className="bank-label">PAN</span>
                        <span className="bank-value">{user.bankDetails.panNumber || 'N/A'}</span>
                      </div>
                      {/* Show inline pending status below account details — confirms submission to the user */}
                      {isBankUpdatePending && (
                        <div className="bank-pending-status">⏳ Submitted for Approval</div>
                      )}
                    </>
                  ) : (
                    <span className="text-muted">No linked bank account.</span>
                  )}
                </div>
              </div>

              {realUser?.roleId === 'master_admin' && (
                <>
                  <div className="dropdown-divider" />
                  <div className="dropdown-section">
                    <div className="dropdown-section-header">Admin Tools</div>
                    {impersonatedUser ? (
                      <button
                        className="dropdown-item destructive"
                        onClick={() => { onImpersonate(null); closeMenu(); }}
                      >
                        Stop Simulating {impersonatedUser.name}
                      </button>
                    ) : (
                      <button
                        className="dropdown-item nav-item"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMenuView('impersonate');
                        }}
                      >
                        <span>Simulate User</span>
                        <IconChevronRightSingle size={16} className="chevron-right" />
                      </button>
                    )}
                  </div>
                </>
              )}

              <div className="dropdown-divider" />

              {/* Digital Employee / User ID Card trigger — accessible to all users */}
              <button
                type="button"
                className="dropdown-item view-id-item"
                onClick={handleOpenIdCard}
              >
                <IconIdCard size={15} className="view-id-icon" />
                <span>View ID</span>
              </button>

              {notificationAction && (
                <button
                  type="button"
                  className={`dropdown-item ${notificationAction.tone === 'success' ? 'update-item--up-to-date' : notificationAction.tone === 'danger' ? 'update-item--error' : 'update-item--idle'}`}
                  disabled={notificationAction.disabled}
                  onClick={() => notificationAction.onClick?.()}
                >
                  <IconBell size={14} className="view-id-icon" />
                  <span>{notificationAction.label}</span>
                </button>
              )}

              {showUpdateButton && (
                <button
                  className={getUpdateButtonClass()}
                  disabled={Boolean(isChecking || isApplying || isOpeningApkDownload)}
                  onClick={handleUpdateClick}
                >
                  {hasActionableUpdate ? (
                    <span className="update-dot" />
                  ) : (
                    <IconRefresh
                      size={14}
                      className={`update-icon ${isChecking ? 'update-icon--spinning' : ''}`}
                    />
                  )}
                  <span>{getUpdateButtonLabel()}</span>
                </button>
              )}

              <button className="dropdown-item" onClick={() => { onConfigClick(); closeMenu(); }}>
                Configuration
              </button>

              <button className="dropdown-item" onClick={handleHardRefresh}>
                Hard Refresh
              </button>

              <button className="dropdown-item" onClick={() => { onLogout(); closeMenu(); }}>
                Log Out
              </button>

              {/* App version — shown at the bottom so support can verify which build a user is running */}
              <div className="dropdown-version">{versionLabel}</div>
            </>
          ) : (
            <>
              <div className="dropdown-header-nav">
                <button className="back-btn" onClick={() => setMenuView('main')}>
                  <IconArrowLeft size={16} />
                  Back
                </button>
                <span className="title">Simulate User</span>
              </div>
              <div className="dropdown-search-box">
                <input
                  type="text"
                  placeholder="Search users..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="dropdown-scroll-list">
                {filteredImpersonationUsers.map(u => (
                  <button
                    key={u.id}
                    className="dropdown-item user-select-item"
                    onClick={() => { onImpersonate(u.id); closeMenu(); }}
                  >
                    <div className="user-select-info">
                      <span className="user-name">{u.name}</span>
                      <span className="user-role-sub">{u.role_id}</span>
                    </div>
                  </button>
                ))}
                {filteredImpersonationUsers.length === 0 && (
                  <div className="empty-search">No users found</div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {showIdCardModal && (
        <UserIdCardModal
          user={user}
          onClose={closeIdCardModal}
          onPhotoRequestSubmitted={() => { if (fetchTasks) fetchTasks(false); }}
        />
      )}

      {showBankChangeModal && (
        <BankChangeRequestModal 
          user={user}
          isBankUpdatePending={isBankUpdatePending}
          onClose={() => setShowBankChangeModal(false)}
          onSuccess={() => {
            // Success confirmation is shown inside the modal — just close it here.
            // No alert(), no auto-close of dropdown — user can see "Submitted for Approval" in bank section.
            setShowBankChangeModal(false);
            if (fetchTasks) fetchTasks(false);
          }}
        />
      )}
    </div>
  );
};

export default UserProfile;
