import React, { useState, useRef, useEffect } from 'react';
import { validateProfilePhoto } from '../../utils/profilePhotoValidator';
import './ProfilePhotoPicker.css';

/**
 * ProfilePhotoPicker
 * Reusable circular profile picture picker with client-side face-centering & quality checks.
 * Used in both:
 *  - EmployeeForm Step 1 (direct save on new employee; Maker-Checker on existing employee)
 *  - UserIdCardModal ("View ID" self-service Maker-Checker upload)
 *
 * @param {Object}   props
 * @param {string}   [props.currentAvatarUrl]  - Existing saved photo URL
 * @param {string}   [props.initials='PP']     - Fallback initials when no photo exists
 * @param {'direct'|'approval'} [props.mode='approval'] - Direct selection vs Maker-Checker submission
 * @param {boolean}  [props.isPendingApproval] - True when a photo approval task is already open
 * @param {boolean}  [props.disabled]          - Disables picking/uploading (e.g. view-only mode)
 * @param {Function} [props.onDirectFileChange]- Called with (file | null) in 'direct' mode
 * @param {Function} [props.onSubmitApproval]  - Async (file) => Promise<void> in 'approval' mode
 * @param {boolean}  [props.compact=false]     - Compact layout for ID Card modal
 */
const ProfilePhotoPicker = ({
  currentAvatarUrl = '',
  initials = 'PP',
  mode = 'approval',
  isPendingApproval = false,
  disabled = false,
  onDirectFileChange,
  onSubmitApproval,
  compact = false,
}) => {
  const inputRef = useRef(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [isValidating, setIsValidating] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [validationState, setValidationState] = useState(null); // { valid, message, warning, error }
  const [submitFeedback, setSubmitFeedback] = useState(null); // { type: 'success'|'error', text }

  // Clean up object URLs on change or unmount
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const isMountedRef = useRef(true);
  const pickSeqRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const clearSelection = () => {
    setSelectedFile(null);
    setPreviewUrl('');
    setValidationState(null);
    if (mode === 'direct' && typeof onDirectFileChange === 'function') {
      onDirectFileChange(null);
    }
  };

  const handleFilePick = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const seq = ++pickSeqRef.current;
    setSubmitFeedback(null);
    setIsValidating(true);
    setValidationState(null);

    try {
      const result = await validateProfilePhoto(file);
      if (!isMountedRef.current || seq !== pickSeqRef.current) return;
      setValidationState(result);

      if (!result.valid) {
        setSelectedFile(null);
        setPreviewUrl('');
        if (mode === 'direct' && typeof onDirectFileChange === 'function') {
          onDirectFileChange(null);
        }
        return;
      }

      const nextPreview = URL.createObjectURL(file);
      if (!isMountedRef.current || seq !== pickSeqRef.current) {
        URL.revokeObjectURL(nextPreview);
        return;
      }
      setSelectedFile(file);
      setPreviewUrl(nextPreview);

      if (mode === 'direct' && typeof onDirectFileChange === 'function') {
        onDirectFileChange(file);
      }
    } catch (err) {
      if (!isMountedRef.current || seq !== pickSeqRef.current) return;
      setValidationState({
        valid: false,
        error: err?.message || 'Could not validate selected image.',
      });
    } finally {
      if (isMountedRef.current && seq === pickSeqRef.current) {
        setIsValidating(false);
      }
    }
  };

  const handleConfirmApproval = async () => {
    if (!selectedFile || !validationState?.valid || typeof onSubmitApproval !== 'function') return;
    setIsSubmitting(true);
    setSubmitFeedback(null);
    try {
      const res = await onSubmitApproval(selectedFile);
      if (!isMountedRef.current) return;
      clearSelection();
      if (res?.status === 'duplicate') {
        setSubmitFeedback({
          type: 'warning',
          text: 'A profile picture update request is already pending approval.',
        });
      } else {
        setSubmitFeedback({
          type: 'success',
          text: 'Submitted for approval! Your new picture will appear once approved.',
        });
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      console.error('[ProfilePhotoPicker] Submission failed:', err);
      setSubmitFeedback({
        type: 'error',
        text: err?.message || 'Failed to submit profile picture. Please try again.',
      });
    } finally {
      if (isMountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  const displaySrc = previewUrl || currentAvatarUrl;
  const isActionDisabled = disabled || isValidating || isSubmitting || (mode === 'approval' && isPendingApproval);

  return (
    <div className={`profile-photo-picker ${compact ? 'profile-photo-picker--compact' : ''}`}>
      <div className="profile-photo-picker__row">
        <div className={`profile-photo-picker__avatar ${previewUrl ? 'profile-photo-picker__avatar--preview' : ''}`}>
          {displaySrc ? (
            <img
              src={displaySrc}
              alt="Profile"
              className="profile-photo-picker__img"
            />
          ) : (
            <span className="profile-photo-picker__initials" aria-hidden="true">
              {initials}
            </span>
          )}
          {/* Face-centering guide ring shown while reviewing a newly picked picture */}
          {Boolean(previewUrl) && (
            <span className="profile-photo-picker__face-guide" aria-hidden="true" />
          )}
        </div>

        <div className="profile-photo-picker__controls">
          <div className="profile-photo-picker__heading-row">
            <span className="profile-photo-picker__label">Profile Picture</span>
            {!currentAvatarUrl && !previewUrl && (
              <span className="badge-base badge-warning u-text-xs">PRO NA</span>
            )}
            {isPendingApproval && (
              <span className="ui-badge warning">⏳ Pending Approval</span>
            )}
          </div>

          <p className="profile-photo-picker__hint">
            {mode === 'direct'
              ? 'Upload a clear, front-facing photo with the face centered.'
              : 'Changes require Maker-Checker approval. Keep your face centered.'}
          </p>

          {!disabled && (
            <div className="profile-photo-picker__btn-row">
              <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="profile-photo-picker__file-input"
                onChange={handleFilePick}
                disabled={isActionDisabled}
              />

              <button
                type="button"
                className="profile-photo-picker__pick-btn"
                onClick={() => inputRef.current?.click()}
                disabled={isActionDisabled}
              >
                {isValidating
                  ? 'Checking photo…'
                  : selectedFile
                    ? 'Choose Another'
                    : currentAvatarUrl
                      ? 'Change Picture'
                      : 'Upload Picture'}
              </button>

              {mode === 'approval' && selectedFile && validationState?.valid && (
                <button
                  type="button"
                  className="halo-button profile-photo-picker__submit-btn"
                  onClick={handleConfirmApproval}
                  disabled={isSubmitting}
                >
                  {isSubmitting ? 'Submitting…' : 'Submit for Approval'}
                </button>
              )}

              {selectedFile && !isSubmitting && (
                <button
                  type="button"
                  className="profile-photo-picker__cancel-btn"
                  onClick={clearSelection}
                >
                  Cancel
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Face-centering & quality validation feedback */}
      {validationState?.error && (
        <div className="profile-photo-picker__msg profile-photo-picker__msg--error" role="alert">
          {validationState.error}
        </div>
      )}
      {validationState?.valid && validationState?.message && (
        <div className="profile-photo-picker__msg profile-photo-picker__msg--success" role="status">
          ✓ {validationState.message}
        </div>
      )}
      {validationState?.valid && validationState?.warning && (
        <div className="profile-photo-picker__msg profile-photo-picker__msg--warning" role="status">
          {validationState.warning}
        </div>
      )}

      {/* Submission feedback */}
      {submitFeedback && (
        <div
          className={`profile-photo-picker__msg profile-photo-picker__msg--${submitFeedback.type}`}
          role={submitFeedback.type === 'error' ? 'alert' : 'status'}
        >
          {submitFeedback.text}
        </div>
      )}
    </div>
  );
};

export default ProfilePhotoPicker;
