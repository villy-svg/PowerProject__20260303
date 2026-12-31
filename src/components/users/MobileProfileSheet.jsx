import React from 'react';
import { APP_VERSION } from '../../constants/appVersion';
import BottomSheet from '../ui/BottomSheet';
import {
  IconBell,
  IconX,
  IconArrowLeft,
  IconChevronRightSingle,
  IconIdCard,
  IconRefresh,
  IconSettings,
  IconLogOut,
  IconPeople,
  IconSearch,
} from '../ui/Icons';
import './MobileProfileSheet.css';

/**
 * MobileProfileSheet — Portaled thumb-zone bottom sheet for the phone profile menu.
 * Owns only presentation; portal, Esc, back-button, and swipe-to-dismiss live in BottomSheet.
 */
const MobileProfileSheet = ({
  user,
  displayName,
  initials,
  roleLabel,
  employeeRoleLabel,
  isBankUpdatePending,
  realUser,
  impersonatedUser,
  menuView,
  setMenuView,
  searchQuery,
  setSearchQuery,
  filteredImpersonationUsers,
  showUpdateButton,
  updateAvailable,
  isChecking,
  isApplying,
  manualCheckStatus,
  updateButtonLabel,
  notificationAction = null,
  versionLabel,
  onClose,
  onOpenBankModal,
  onOpenIdCard,
  onUpdateClick,
  onConfigClick,
  onHardRefresh,
  onLogout,
  onImpersonate,
}) => {
  const updateToneClass = updateAvailable
    ? 'mps-row--warning'
    : isChecking
      ? 'mps-row--checking'
      : manualCheckStatus === 'up_to_date'
        ? 'mps-row--success'
        : manualCheckStatus === 'error'
          ? 'mps-row--danger'
          : '';

  return (
    <BottomSheet
      isOpen
      onClose={onClose}
      ariaLabel="Account menu"
      overlayClassName="mps-overlay"
      className="mps-sheet"
      handleZoneClassName="mps-handle-zone"
    >

        {menuView === 'main' ? (
          <div className="mps-scroll">
            {/* Profile Hero */}
            <div className="mps-hero">
              <div className="mps-avatar" aria-hidden="true">{initials || 'U'}</div>
              <div className="mps-identity">
                <span className="mps-name">{displayName}</span>
                {user?.email && <span className="mps-email">{user.email}</span>}
                <div className="mps-badges">
                  <span className="mps-badge mps-badge--role">{roleLabel}</span>
                  {employeeRoleLabel && (
                    <span className="mps-badge mps-badge--dept">{employeeRoleLabel}</span>
                  )}
                </div>
              </div>
              <button
                type="button"
                className="mps-close-btn"
                onClick={onClose}
                aria-label="Close profile menu"
              >
                <IconX size={18} />
              </button>
            </div>

            {/* Bank Details Card */}
            <section className="mps-card" aria-label="Bank Details">
              <div className="mps-card-head">
                <div className="mps-card-title-row">
                  <span className="mps-section-label">Bank Details</span>
                  {isBankUpdatePending && (
                    <span className="ui-badge warning">⏳ Pending</span>
                  )}
                </div>
                {(user?.employeeId || user?.bankDetails) && (
                  <button
                    type="button"
                    className="mps-inline-action"
                    onClick={onOpenBankModal}
                    disabled={isBankUpdatePending}
                  >
                    Update
                  </button>
                )}
              </div>

              {user?.bankDetails ? (
                <>
                  <div className="mps-bank-grid">
                    <span className="mps-bank-label">A/C Name</span>
                    <span className="mps-bank-value">{user.bankDetails.accountName || 'N/A'}</span>
                    <span className="mps-bank-label">A/C No</span>
                    <span className="mps-bank-value">{user.bankDetails.accountNumber || 'N/A'}</span>
                    <span className="mps-bank-label">IFSC</span>
                    <span className="mps-bank-value">{user.bankDetails.ifscCode || 'N/A'}</span>
                    <span className="mps-bank-label">PAN</span>
                    <span className="mps-bank-value">{user.bankDetails.panNumber || 'N/A'}</span>
                  </div>
                  {isBankUpdatePending && (
                    <div className="mps-pending-note">⏳ Submitted for Approval</div>
                  )}
                </>
              ) : (
                <p className="mps-empty-note">No linked bank account.</p>
              )}
            </section>

            {/* Primary & Admin Actions */}
            <div className="mps-group">
              <button type="button" className="mps-row" onClick={onOpenIdCard}>
                <span className="mps-row-icon mps-row-icon--brand">
                  <IconIdCard size={18} />
                </span>
                <span className="mps-row-label">View ID</span>
                <IconChevronRightSingle size={16} className="mps-row-chevron" />
              </button>

              {realUser?.roleId === 'master_admin' && (
                impersonatedUser ? (
                  <button
                    type="button"
                    className="mps-row mps-row--danger"
                    onClick={() => {
                      onImpersonate(null);
                      onClose();
                    }}
                  >
                    <span className="mps-row-icon">
                      <IconPeople size={18} />
                    </span>
                    <span className="mps-row-label">Stop Simulating {impersonatedUser.name}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="mps-row"
                    onClick={() => setMenuView('impersonate')}
                  >
                    <span className="mps-row-icon">
                      <IconPeople size={18} />
                    </span>
                    <span className="mps-row-label">Simulate User</span>
                    <IconChevronRightSingle size={16} className="mps-row-chevron" />
                  </button>
                )
              )}
            </div>

            {/* App & System */}
            <div className="mps-group">
              {notificationAction && (
                <button
                  type="button"
                  className={`mps-row ${notificationAction.tone === 'success' ? 'mps-row--success' : notificationAction.tone === 'danger' ? 'mps-row--danger' : notificationAction.tone === 'checking' ? 'mps-row--checking' : ''}`}
                  disabled={Boolean(notificationAction.disabled)}
                  onClick={() => notificationAction.onClick?.()}
                >
                  <span className="mps-row-icon">
                    <IconBell size={17} />
                  </span>
                  <span className="mps-row-label">{notificationAction.label}</span>
                </button>
              )}

              {showUpdateButton && (
                <button
                  type="button"
                  className={`mps-row ${updateToneClass}`}
                  disabled={Boolean(isChecking || isApplying)}
                  onClick={onUpdateClick}
                >
                  <span className="mps-row-icon">
                    {updateAvailable ? (
                      <span className="update-dot" />
                    ) : (
                      <IconRefresh
                        size={17}
                        className={isChecking ? 'update-icon--spinning' : ''}
                      />
                    )}
                  </span>
                  <span className="mps-row-label">{updateButtonLabel}</span>
                </button>
              )}

              <button
                type="button"
                className="mps-row"
                onClick={() => {
                  onConfigClick();
                  onClose();
                }}
              >
                <span className="mps-row-icon">
                  <IconSettings size={18} />
                </span>
                <span className="mps-row-label">Configuration</span>
                <IconChevronRightSingle size={16} className="mps-row-chevron" />
              </button>

              <button type="button" className="mps-row" onClick={onHardRefresh}>
                <span className="mps-row-icon">
                  <IconRefresh size={17} />
                </span>
                <span className="mps-row-label">Hard Refresh</span>
              </button>
            </div>

            {/* Separated Destructive Logout + Version */}
            <button
              type="button"
              className="mps-logout-btn"
              onClick={() => {
                onLogout();
                onClose();
              }}
            >
              <IconLogOut size={17} />
              <span>Log Out</span>
            </button>

            <div className="mps-version">{versionLabel || `v${APP_VERSION}`}</div>
          </div>
        ) : (
          /* Impersonate Sub-View */
          <div className="mps-subview">
            <div className="mps-subview-head">
              <button
                type="button"
                className="mps-back-btn"
                onClick={() => setMenuView('main')}
              >
                <IconArrowLeft size={18} />
                <span>Back</span>
              </button>
              <span className="mps-subview-title">Simulate User</span>
              <button
                type="button"
                className="mps-close-btn"
                onClick={onClose}
                aria-label="Close profile menu"
              >
                <IconX size={18} />
              </button>
            </div>

            <div className="mps-search-wrap">
              <IconSearch size={16} className="mps-search-icon" />
              <input
                type="search"
                className="mps-search-input"
                placeholder="Search users..."
                enterKeyHint="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div className="mps-user-list">
              {filteredImpersonationUsers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className="mps-user-row"
                  onClick={() => {
                    onImpersonate(u.id);
                    onClose();
                  }}
                >
                  <span className="mps-user-row-name">{u.name}</span>
                  <span className="mps-user-row-role">{u.role_id}</span>
                </button>
              ))}
              {filteredImpersonationUsers.length === 0 && (
                <div className="mps-empty-search">No users found</div>
              )}
            </div>
          </div>
        )}
    </BottomSheet>
  );
};

export default MobileProfileSheet;
