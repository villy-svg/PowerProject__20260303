import React, { useId } from 'react';
import ReactDOM from 'react-dom';
import { useBackButtonClose } from '../../app/contexts/AppNavigationContext';
import './TaskModal.css';

/**
 * TaskModal
 * A generic modal for task creation/editing.
 * Rendered via a React Portal at document.body to prevent nested event conflicts.
 */
const TaskModal = ({ isOpen, onClose, title, ariaLabel = '', hideHeader = false, children, className = '' }) => {
  const titleId = useId();
  const canClose = typeof onClose === 'function';

  // Guard back-button & overlay dismissal when parent locks closing (e.g., mid-upload)
  useBackButtonClose(isOpen, () => {
    if (canClose) onClose();
  });

  if (!isOpen) return null;

  return ReactDOM.createPortal(
    <div
      className={`task-modal-overlay ${className}`}
      onClick={(e) => {
        if (e.target === e.currentTarget && canClose) onClose();
      }}
    >
      <div
        className="task-modal-content"
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel || (hideHeader ? title : undefined) || undefined}
        aria-labelledby={ariaLabel || hideHeader ? undefined : titleId}
        onClick={(e) => e.stopPropagation()}
      >
        {!hideHeader && (
          <header className="task-modal-header">
            <h2 id={titleId}>{title}</h2>
            <button 
              id="close-task-modal"
              type="button"
              className="close-modal-btn" 
              onClick={() => canClose && onClose()}
              disabled={!canClose}
              aria-label="Close Modal"
            >
              &times;
            </button>
          </header>
        )}
        <div className="task-modal-body">
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default TaskModal;
