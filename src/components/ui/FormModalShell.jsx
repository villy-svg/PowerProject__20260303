import React from 'react';
import ModalShell from './ModalShell';
import StatusMsg from './StatusMsg';

/**
 * FormModalShell
 *
 * Composable form-dialog wrapper over ModalShell.
 * Absorbs the common <form>, scrollable content area, inline <StatusMsg>,
 * and Cancel / Submit footer so form modals only define their domain fields.
 */
const FormModalShell = ({
  isOpen,
  onClose,
  title,
  subtitle,
  onSubmit,
  saving = false,
  submitLabel = 'Save',
  savingLabel = 'Saving...',
  cancelLabel = 'Cancel',
  submitDisabled = false,
  status = { type: '', text: '' },
  size = 'md',
  modalClassName = '',
  footerExtra = null,
  children,
}) => (
  <ModalShell
    isOpen={isOpen}
    onClose={onClose}
    title={title}
    subtitle={subtitle}
    size={size}
    closeDisabled={saving}
    cardClassName={`hub-modal ${modalClassName}`.trim()}
  >
    <form onSubmit={onSubmit} className="vertical-task-form master-modal-body">
      <div className="modal-content-area master-modal-scroll-area">
        {children}
        <StatusMsg type={status?.type} text={status?.text} />
      </div>

      <div className="sys-modal-footer">
        {footerExtra}
        <button
          type="button"
          className="sys-btn-ghost sys-footer-cancel"
          onClick={onClose}
          disabled={saving}
        >
          {cancelLabel}
        </button>
        <button
          type="submit"
          className="halo-button save-btn"
          disabled={saving || submitDisabled}
        >
          {saving ? savingLabel : submitLabel}
        </button>
      </div>
    </form>
  </ModalShell>
);

export default FormModalShell;
