import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { QRCodeSVG } from 'qrcode.react';
import powerLogo from '../../assets/powerpod-logo.png';
import {
  buildFallbackIdCard,
  buildIdCardQrPayload,
  fetchUserIdCardDetails,
  formatIdCardDate,
  getUserInitials,
} from '../../services/employees/employeeIdCardService';
import {
  uploadEmployeeProfilePhoto,
  removeUploadedProfilePhoto,
  hasPendingPhotoUpdateRequest,
} from '../../services/employees/profilePhotoService';
import { createPhotoUpdateRequest } from '../../services/employees/employeeRequestService';
import ProfilePhotoPicker from './ProfilePhotoPicker';
import './UserIdCardModal.css';

/**
 * Resolve semantic status tone class for the ID card status pill.
 * Uses the unified 4-color status palette from the UI Design System.
 * @param {string} status
 * @returns {string}
 */
const getStatusToneClass = (status) => {
  const normalized = String(status || '').trim().toLowerCase();
  if (normalized === 'inactive' || normalized === 'terminated') return 'id-card-status--danger';
  if (normalized === 'on hold' || normalized === 'pending') return 'id-card-status--warning';
  return 'id-card-status--success';
};

/**
 * UserIdCardModal
 * Displays a digital PowerPod Employee / User ID Card in a centered modal overlay.
 * Fetches full employee metadata on-demand via employeeIdCardService.
 *
 * @param {Object}   props
 * @param {Object}   props.user          - Effective user object from AuthContext.
 * @param {Function} props.onClose       - Callback to close the modal.
 * @param {Object}   [props.initialData] - Optional pre-resolved card data (useful for previews/tests).
 */
const UserIdCardModal = ({ user, onClose, initialData = null, onPhotoRequestSubmitted }) => {
  const fallbackCard = useMemo(() => buildFallbackIdCard(user), [user]);
  const [cardData, setCardData] = useState(() => initialData || fallbackCard);
  const [isLoading, setIsLoading] = useState(() => !initialData && Boolean(user?.employeeId));
  const [error, setError] = useState('');
  const [isPhotoPending, setIsPhotoPending] = useState(false);
  const [showPhotoUploader, setShowPhotoUploader] = useState(false);

  const loadCardDetails = useCallback(async (isCancelled = () => false) => {
    if (!user?.employeeId) {
      if (!isCancelled()) {
        setCardData(fallbackCard);
        setIsLoading(false);
        setError('');
      }
      return;
    }

    setIsLoading(true);
    setError('');
    try {
      const [details, pendingPhoto] = await Promise.all([
        fetchUserIdCardDetails(user),
        hasPendingPhotoUpdateRequest(user.employeeId),
      ]);
      if (!isCancelled()) {
        setCardData(details);
        setIsPhotoPending(pendingPhoto);
      }
    } catch (err) {
      console.error('[UserIdCardModal] Failed to load ID card details:', err);
      if (!isCancelled()) {
        setCardData(fallbackCard);
        setError('Could not load full employee details. Showing basic profile info.');
      }
    } finally {
      if (!isCancelled()) setIsLoading(false);
    }
  }, [user, fallbackCard]);

  useEffect(() => {
    if (initialData) {
      setCardData(initialData);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    loadCardDetails(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [initialData, loadCardDetails]);

  // Close modal on Escape key press
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && typeof onClose === 'function') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleBackdropClick = (event) => {
    if (event.target === event.currentTarget && typeof onClose === 'function') {
      onClose();
    }
  };

  const handleSubmitPhotoApproval = useCallback(async (file) => {
    if (!cardData.employeeId) {
      throw new Error('No linked employee record found for this account.');
    }
    const { url, storagePath } = await uploadEmployeeProfilePhoto(cardData.employeeId, file);
    try {
      const res = await createPhotoUpdateRequest(cardData.employeeId, url);
      if (res?.status === 'duplicate' && storagePath) {
        await removeUploadedProfilePhoto(storagePath);
      }
      setIsPhotoPending(true);
      setShowPhotoUploader(false);
      if (typeof onPhotoRequestSubmitted === 'function') {
        onPhotoRequestSubmitted();
      }
      return res;
    } catch (err) {
      if (storagePath) {
        await removeUploadedProfilePhoto(storagePath);
      }
      throw err;
    }
  }, [cardData.employeeId, onPhotoRequestSubmitted]);

  const initials = getUserInitials(cardData.fullName);
  const formattedJoinDate = formatIdCardDate(cardData.hireDate);
  const qrPayload = useMemo(() => buildIdCardQrPayload(cardData), [cardData]);
  const statusToneClass = getStatusToneClass(cardData.status);

  const hubDisplay = cardData.hubName
    ? (cardData.hubCity ? `${cardData.hubName} (${cardData.hubCity})` : cardData.hubName)
    : (cardData.hubCode === 'ALL' ? 'All Hubs' : (cardData.hubCode || 'Not Assigned'));

  const modalNode = (
    <div
      className="id-card-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="user-id-card-title"
      onClick={handleBackdropClick}
    >
      <div className="id-card-shell">
        {/* Physical lanyard punch-slot motif */}
        <div className="id-card-lanyard-slot" aria-hidden="true" />

        {/* Top Brand & Status Strip */}
        <div className="id-card-header">
          <div className="id-card-brand">
            <img src={powerLogo} alt="PowerPod" className="id-card-brand-logo" />
            <div className="id-card-brand-text">
              <span className="id-card-brand-name">PowerPod</span>
              <span className="id-card-brand-tag">DIGITAL ID</span>
            </div>
          </div>

          <div className="id-card-header-actions">
            <span className={`id-card-status ${statusToneClass}`}>
              <span className="id-card-status-dot" aria-hidden="true" />
              {cardData.status || 'Active'}
            </span>
            <button
              type="button"
              className="id-card-close-btn"
              onClick={onClose}
              aria-label="Close ID Card"
            >
              ×
            </button>
          </div>
        </div>

        {/* Identity Hero */}
        <div className="id-card-hero">
          <div className="id-card-avatar">
            {cardData.avatarUrl ? (
              <img
                src={cardData.avatarUrl}
                alt={`${cardData.fullName} profile`}
                className="id-card-avatar-img"
              />
            ) : (
              <span aria-hidden="true">{initials}</span>
            )}
          </div>
          <h2 id="user-id-card-title" className="id-card-name">
            {cardData.fullName}
          </h2>
          <p className="id-card-role-subtitle">{cardData.roleName}</p>

          {(cardData.departmentCode || cardData.hubCode || cardData.roleCode || !cardData.avatarUrl) && (
            <div className="id-card-badges">
              {Boolean(cardData.departmentCode) && (
                <span className="dept-badge">{cardData.departmentCode}</span>
              )}
              {Boolean(cardData.hubCode) && (
                <span className="hub-badge">{cardData.hubCode}</span>
              )}
              {Boolean(cardData.roleCode) && (
                <span className="role-badge">{cardData.roleCode}</span>
              )}
              {!cardData.avatarUrl && (
                <span className="badge-base badge-warning u-text-xs" title="Profile picture not uploaded">
                  PRO NA
                </span>
              )}
            </div>
          )}

          {/* Self-service Maker-Checker profile photo trigger for linked employees */}
          {Boolean(cardData.employeeId) && (
            <div className="id-card-photo-action-row">
              {isPhotoPending ? (
                <span className="ui-badge warning">⏳ Photo Pending Approval</span>
              ) : (
                <button
                  type="button"
                  className="id-card-photo-toggle-btn"
                  onClick={() => setShowPhotoUploader((prev) => !prev)}
                >
                  {showPhotoUploader
                    ? 'Hide Photo Upload'
                    : cardData.avatarUrl
                      ? 'Change Picture'
                      : 'Upload Picture'}
                </button>
              )}
            </div>
          )}
        </div>

        {showPhotoUploader && Boolean(cardData.employeeId) && (
          <ProfilePhotoPicker
            currentAvatarUrl={cardData.avatarUrl}
            initials={initials}
            mode="approval"
            isPendingApproval={isPhotoPending}
            onSubmitApproval={handleSubmitPhotoApproval}
            compact
          />
        )}

        {/* Loading or Error Banner */}
        {isLoading && (
          <div className="id-card-feedback id-card-feedback--loading" role="status">
            Loading employee credentials…
          </div>
        )}

        {Boolean(error) && (
          <div className="id-card-feedback id-card-feedback--error" role="alert">
            <span>{error}</span>
            <button
              type="button"
              className="id-card-retry-btn"
              onClick={() => loadCardDetails()}
            >
              Retry
            </button>
          </div>
        )}

        {/* Primary Identifiers Strip */}
        <div className="id-card-identifiers">
          <div className="id-card-id-box">
            <span className="id-card-field-label">BADGE ID</span>
            <span className="id-card-id-value">
              {cardData.badgeId || '—'}
            </span>
          </div>
          <div className="id-card-id-box">
            <span className="id-card-field-label">EMP CODE</span>
            <span className="id-card-id-value">
              {cardData.empCode || '—'}
            </span>
          </div>
        </div>

        {/* Metadata Details Grid */}
        <div className="id-card-details-grid">
          {Boolean(cardData.departmentName) && (
            <div className="id-card-detail-item">
              <span className="id-card-field-label">DEPARTMENT</span>
              <span className="id-card-field-value">{cardData.departmentName}</span>
            </div>
          )}

          <div className="id-card-detail-item">
            <span className="id-card-field-label">HUB</span>
            <span className="id-card-field-value">{hubDisplay}</span>
          </div>

          {Boolean(formattedJoinDate) && (
            <div className="id-card-detail-item">
              <span className="id-card-field-label">JOINED</span>
              <span className="id-card-field-value id-card-field-value--mono">
                {formattedJoinDate}
              </span>
            </div>
          )}

          {Boolean(cardData.phone) && (
            <div className="id-card-detail-item">
              <span className="id-card-field-label">PHONE</span>
              <span className="id-card-field-value id-card-field-value--mono">
                {cardData.phone}
              </span>
            </div>
          )}

          {Boolean(cardData.email) && (
            <div className="id-card-detail-item id-card-detail-item--full">
              <span className="id-card-field-label">EMAIL</span>
              <span className="id-card-field-value id-card-field-value--email">
                {cardData.email}
              </span>
            </div>
          )}
        </div>

        {/* Scannable QR Verification Footer */}
        <div className="id-card-qr-section">
          <div className="id-card-qr-meta">
            <span className="id-card-qr-title">VERIFIED DIGITAL ID</span>
            <span className="id-card-qr-caption">
              {cardData.hasEmployeeRecord
                ? 'Scan to verify employee details'
                : 'App profile — no linked employee record'}
            </span>
          </div>
          <div className="id-card-qr-frame" aria-label="Employee ID QR Code">
            <QRCodeSVG
              value={qrPayload}
              size={68}
              level="M"
              bgColor="transparent"
              fgColor="currentColor"
            />
          </div>
        </div>

        {/* Footer Action */}
        <div className="id-card-footer">
          <button type="button" className="halo-button id-card-done-btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );

  // Use portal in browser DOM; fall back to direct node in non-DOM SSR/test environments
  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
};

export default UserIdCardModal;
