import React, { useState, useRef, useCallback, useEffect, useId } from 'react';
import TaskModal from './TaskModal';
import { submitProofOfWork } from '../../services/tasks/submissionService';
import { useIsMobile } from '../../hooks/useIsMobile';
import {
  IconWarning,
  IconCamera,
  IconLock,
  IconFile,
  IconCheck,
  IconX,
  IconAlertCircle,
} from '../ui/Icons';
import './SubmissionModal.css';

/**
 * SubmissionModal
 * Proof of Work submission modal for Field Contributors.
 * Two actions: "Upload Only" (save proof, stay in stage) and "Submit for Review" (save + move to REVIEW).
 * Read-only when task is in REVIEW or COMPLETED (attachments locked).
 *
 * Props:
 * - isOpen (bool): Controls modal visibility
 * - onClose (fn): Callback to close the modal
 * - task (object): The task being submitted against ({ id, text, stageId })
 * - user (object): Current user ({ id })
 * - onSubmitSuccess (fn): Optional callback after successful submission
 */

const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25MB per file
const BATCH_LIMIT = 10;
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// Safe object URL helpers (guarded for non-DOM test environments)
const createPreviewUrl = (file) => {
  if (!file?.type?.startsWith('image/') || typeof URL?.createObjectURL !== 'function') {
    return null;
  }
  return URL.createObjectURL(file);
};

const revokePreviewUrl = (url) => {
  if (url && typeof URL?.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
};

const SubmissionModal = ({ isOpen, onClose, task, user, onSubmitSuccess }) => {
  const [comment, setComment] = useState('');
  // Store { id, file, previewUrl } so blob URLs are created once and revoked cleanly
  const [fileItems, setFileItems] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0, label: '' });
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef(null);
  const fileItemsRef = useRef(fileItems);
  fileItemsRef.current = fileItems;

  const { isMobile } = useIsMobile();
  const commentId = useId();

  // Task is locked if it's already in REVIEW or COMPLETED
  const isLocked = task?.stageId === 'REVIEW' || task?.stageId === 'COMPLETED';

  // Revoke any remaining preview object URLs on unmount to prevent memory leaks on mobile
  useEffect(() => {
    return () => {
      fileItemsRef.current.forEach((item) => revokePreviewUrl(item.previewUrl));
    };
  }, []);

  // Clear stale error on reopen, and reset draft comment/photos when switching to a different task
  useEffect(() => {
    setErrorMsg('');
  }, [isOpen]);

  useEffect(() => {
    fileItemsRef.current.forEach((item) => revokePreviewUrl(item.previewUrl));
    setComment('');
    setFileItems([]);
    setErrorMsg('');
  }, [task?.id]);

  // ─── File Handlers ──────────────────────────────────────────────────────
  const handleFiles = useCallback((newFiles) => {
    if (isLocked) return;
    const fileArray = Array.from(newFiles);

    // 1. MIME Type Check (Fail-Fast)
    const invalidFiles = fileArray.filter((f) => !ALLOWED_TYPES.includes(f.type));
    if (invalidFiles.length > 0) {
      setErrorMsg(`Only JPG, PNG, and WEBP images are allowed (invalid: ${invalidFiles.map((f) => f.name).join(', ')}).`);
      return;
    }

    // 2. Batch Limit Check
    if (fileItemsRef.current.length + fileArray.length > BATCH_LIMIT) {
      setErrorMsg(`You can upload up to ${BATCH_LIMIT} images per submission.`);
      return;
    }

    // 3. Individual Size Check (25MB)
    const oversizedFiles = fileArray.filter((f) => f.size > MAX_FILE_SIZE);
    if (oversizedFiles.length > 0) {
      setErrorMsg('One or more images exceed the 25MB limit. Please choose smaller files.');
      return;
    }

    setErrorMsg('');
    const nextItems = fileArray.map((file, idx) => ({
      id: `${file.name}-${file.size}-${file.lastModified}-${Date.now()}-${idx}`,
      file,
      previewUrl: createPreviewUrl(file),
    }));
    setFileItems((prev) => [...prev, ...nextItems]);
  }, [isLocked]);

  const removeFile = useCallback((index) => {
    if (isLocked) return;
    setErrorMsg('');
    setFileItems((prev) => {
      const target = prev[index];
      if (target) revokePreviewUrl(target.previewUrl);
      return prev.filter((_, i) => i !== index);
    });
  }, [isLocked]);

  const handleDragOver = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isLocked) setDragActive(true);
  }, [isLocked]);

  const handleDragLeave = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
  }, []);

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (!isLocked && e.dataTransfer.files?.length > 0) {
      handleFiles(e.dataTransfer.files);
    }
  }, [handleFiles, isLocked]);

  const handleFileInputChange = useCallback((e) => {
    if (e.target.files?.length > 0) {
      handleFiles(e.target.files);
      e.target.value = '';
    }
  }, [handleFiles]);

  // ─── Submit Handler ─────────────────────────────────────────────────────
  const handleSubmit = async (moveToReview = false) => {
    if (!comment.trim() && fileItems.length === 0) return;
    if (!task?.id || !user?.id) return;

    const rawFiles = fileItems.map((item) => item.file);
    setErrorMsg('');
    setSubmitting(true);
    const totalSteps = rawFiles.length + 1;

    try {
      setProgress({
        current: 0,
        total: totalSteps,
        label: rawFiles.length > 0 ? `Optimizing ${rawFiles.length} photo(s)...` : 'Saving...',
      });

      const result = await submitProofOfWork({
        taskId: task.id,
        userId: user.id,
        comment: comment.trim(),
        files: rawFiles,
        moveToReview,
        onProgress: (p) => setProgress(p),
      });

      setProgress({ current: totalSteps, total: totalSteps, label: 'Done!' });

      // Revoke previews and reset state cleanly
      fileItems.forEach((item) => revokePreviewUrl(item.previewUrl));
      setComment('');
      setFileItems([]);
      setSubmitting(false);
      setProgress({ current: 0, total: 0, label: '' });

      if (onSubmitSuccess) onSubmitSuccess(result, moveToReview);
      onClose?.();
    } catch (err) {
      console.error('Submission error:', err);
      setErrorMsg(`Submission failed: ${err?.message || 'Please try again.'}`);
      setSubmitting(false);
      setProgress({ current: 0, total: 0, label: '' });
    }
  };

  // ─── Helpers ────────────────────────────────────────────────────────────
  const formatFileSize = (bytes) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const canSubmit = (comment.trim().length > 0 || fileItems.length > 0) && !submitting && !isLocked;

  if (!isOpen) return null;

  return (
    <TaskModal
      isOpen={isOpen}
      onClose={submitting ? undefined : onClose}
      title={isLocked ? 'Proof of Work (Locked)' : 'Submit Proof of Work'}
      className="large-modal submission-modal"
    >
      <div className="master-modal-body">
        <div className="master-modal-scroll-area">
          {/* Task Context */}
          {task && (
            <div className="submission-task-context">
              <span className="submission-task-label">Task</span>
              <p className="submission-task-text">{task.text}</p>
            </div>
          )}

          {/* Rejection Feedback */}
          {task?.latestSubmission?.status === 'rejected' && (
            <div className="rejection-feedback-banner">
              <div className="rejection-feedback-header">
                <IconWarning size={14} className="u-text-brand-red" />
                <strong>Rework Required</strong>
              </div>
              <p className="rejection-feedback-body">{task.latestSubmission.rejection_reason}</p>
            </div>
          )}

          {/* Locked Notice */}
          {isLocked && (
            <div className="submission-locked-notice">
              <IconLock size={15} className="submission-inline-icon" />
              <span>
                This task is in <strong>{task.stageId === 'REVIEW' ? 'Review' : 'Completed'}</strong> — submissions are locked until a manager reviews existing proofs.
              </span>
            </div>
          )}

          {/* Inline Validation / Upload Error Banner */}
          {errorMsg && (
            <div className="submission-error-banner" role="alert">
              <IconAlertCircle size={15} className="submission-inline-icon" />
              <span className="submission-error-text">{errorMsg}</span>
              <button
                type="button"
                className="submission-error-dismiss"
                onClick={() => setErrorMsg('')}
                aria-label="Dismiss error"
              >
                <IconX size={14} />
              </button>
            </div>
          )}

          {/* Comment Section */}
          <div className="submission-field">
            <label htmlFor={commentId} className="submission-section-label">
              Comment
            </label>
            <textarea
              id={commentId}
              className="submission-comment-area"
              enterKeyHint="done"
              placeholder={
                isLocked
                  ? 'Submissions locked for this task.'
                  : 'Describe what was done, observations, or issues...'
              }
              value={comment}
              onChange={(e) => {
                setComment(e.target.value);
                if (errorMsg) setErrorMsg('');
              }}
              disabled={submitting || isLocked}
            />
          </div>

          {/* File Upload Zone */}
          {!isLocked && (
            <div className="submission-field">
              <div className="submission-section-header">
                <span className="submission-section-label">Photos</span>
                <span
                  className={`batch-counter ${
                    fileItems.length >= BATCH_LIMIT
                      ? 'counter-red'
                      : fileItems.length >= BATCH_LIMIT - 2
                        ? 'counter-amber'
                        : 'counter-mint'
                  }`}
                >
                  {fileItems.length} / {BATCH_LIMIT}
                </span>
              </div>
              <div
                className={`submission-upload-zone ${dragActive ? 'drag-active' : ''} ${
                  fileItems.length > 0 ? 'has-files' : ''
                } ${submitting ? 'is-submitting' : ''}`}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => !submitting && fileInputRef.current?.click()}
                role="button"
                tabIndex={submitting ? -1 : 0}
                onKeyDown={(e) => {
                  if (!submitting && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileInputChange}
                  className="hidden-input"
                  disabled={submitting}
                />
                <div className="upload-zone-icon" aria-hidden="true">
                  <IconCamera size={fileItems.length > 0 && isMobile ? 18 : 24} />
                </div>
                <div className="upload-zone-text">
                  {submitting ? (
                    <strong>Uploading photos...</strong>
                  ) : isMobile ? (
                    fileItems.length > 0 ? (
                      <strong>Add more photos</strong>
                    ) : (
                      <>
                        <strong>Tap to add photos</strong>
                        <span className="upload-zone-subtext">Auto-optimized to 300KB · Max 10</span>
                      </>
                    )
                  ) : (
                    <>
                      <span>
                        <strong>Click to browse</strong> or drag &amp; drop images here
                      </span>
                      <span className="upload-zone-subtext">
                        JPG, PNG, WEBP up to 25MB · Auto-optimized to 300KB (max 10)
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* File Preview Strip / Mobile Photo Grid */}
          {fileItems.length > 0 && (
            <div className="submission-file-list">
              {fileItems.map((item, index) => {
                const isUploaded = submitting && index < progress.current;
                const isCurrent = submitting && index === progress.current;

                return (
                  <div
                    className={`submission-file-chip ${item.previewUrl ? 'is-image-chip' : ''} ${
                      isUploaded ? 'is-done-chip' : ''
                    } ${isCurrent ? 'is-uploading-chip' : ''}`}
                    key={item.id}
                  >
                    {item.previewUrl ? (
                      <img
                        className="file-chip-thumbnail"
                        src={item.previewUrl}
                        alt={item.file.name}
                      />
                    ) : (
                      <div className="file-chip-icon" aria-hidden="true">
                        <IconFile size={16} />
                      </div>
                    )}
                    <span className="file-chip-name">{item.file.name}</span>
                    <span className="file-chip-size">{formatFileSize(item.file.size)}</span>
                    {isUploaded && (
                      <span className="success-checkmark" aria-label="Uploaded">
                        <IconCheck size={14} />
                      </span>
                    )}

                    {!isLocked && (
                      <button
                        type="button"
                        className="file-chip-remove"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeFile(index);
                        }}
                        disabled={submitting}
                        aria-label={`Remove ${item.file.name}`}
                        title="Remove file"
                      >
                        <IconX size={14} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Progress Indicator */}
          {submitting && progress.total > 0 && (
            <div className="submission-progress" role="status" aria-live="polite">
              <progress
                className="submission-progress-native"
                value={progress.current}
                max={progress.total}
                aria-label={progress.label}
              />
              <span className="submission-progress-text">{progress.label}</span>
            </div>
          )}
        </div>

        {/* Sticky Actions */}
        <div className="master-modal-footer">
          <div className="submission-actions-group">
            <button
              type="button"
              className={`submission-cancel-btn ${isLocked ? 'is-locked-close' : ''}`}
              onClick={onClose}
              disabled={submitting}
            >
              {isLocked ? 'Close' : 'Cancel'}
            </button>

            {!isLocked && (
              <>
                <button
                  type="button"
                  className="submission-secondary-btn"
                  onClick={() => handleSubmit(false)}
                  disabled={!canSubmit}
                  title="Save proof without moving task stage"
                >
                  {submitting ? 'Uploading...' : 'Upload Only'}
                </button>
                <button
                  type="button"
                  className="halo-button submission-primary-btn"
                  onClick={() => handleSubmit(true)}
                  disabled={!canSubmit}
                  title="Save proof and move task to Review"
                >
                  {submitting ? 'Submitting...' : 'Submit for Review'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </TaskModal>
  );
};

export default SubmissionModal;
