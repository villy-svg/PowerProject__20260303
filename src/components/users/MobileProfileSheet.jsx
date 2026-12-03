import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { APP_VERSION } from '../../constants/appVersion';
import {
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

const SWIPE_DISMISS_PX = 72;

/**
 * MobileProfileSheet — Portaled thumb-zone bottom sheet for the phone profile menu.
 * Owns only presentation and swipe/Esc dismissal; all state & side effects live in UserProfile.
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
  onClose,
  onOpenBankModal,
  onOpenIdCard,
  onUpdateClick,
  onConfigClick,
  onHardRefresh,
  onLogout,
  onImpersonate,
}) => {
  const sheetRef = useRef(null);
  const dragStartY = useRef(null);
  const dragDeltaY = useRef(0);

  // Esc key dismissal for accessibility / external keyboards
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleTouchStart = (e) => {
    if (!e.touches?.[0]) return;
    dragStartY.current = e.touches[0].clientY;
    dragDeltaY.current = 0;
    sheetRef.current?.classList.add('mps-sheet--dragging');
  };

  const handleTouchMove = (e) => {
    if (dragStartY.current === null || !e.touches?.[0]) return;
    const delta = Math.max(0, e.touches[0].clientY - dragStartY.current);
    dragDeltaY.current = delta;
    if (sheetRef.current) {
      sheetRef.current.style.transform = `translate3d(0, ${delta}px, 0)`;
    }
  };

  const handleTouchEnd = () => {
    if (dragStartY.current === null) return;
    const shouldDismiss = dragDeltaY.current >= SWIPE_DISMISS_PX;
    dragStartY.current = null;
    dragDeltaY.current = 0;
    if (sheetRef.current) {
      sheetRef.current.classList.remove('mps-sheet--dragging');
      sheetRef.current.style.transform = '';
    }
    if (shouldDismiss) onClose();
  };

  const updateToneClass = updateAvailable
    ? 'mps-row--warning'
    : isChecking
      ? 'mps-row--checking'
      : manualCheckStatus === 'up_to_date'
        ? 'mps-row--success'
        : manualCheckStatus === 'error'
          ? 'mps-row--danger'
          : '';

  const sheet = (
    <div
      className="mps-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Account menu"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="mps-sheet" ref={sheetRef}>
        <div
          className="mps-handle-zone"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
        >
          <span className="mps-handle" aria-hidden="true" />
        </div>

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

            <div className="mps-version">v{APP_VERSION}</div>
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
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(sheet, document.body) : null;
};

export default MobileProfileSheet;
