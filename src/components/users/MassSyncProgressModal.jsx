// @prod-critical
import React from 'react';
import ModalShell from '../ui/ModalShell';
import './MassSyncProgressModal.css';

/**
 * MassSyncProgressModal
 * Displays real-time progress of sequential permission syncing.
 */
const MassSyncProgressModal = ({ status, onClose }) => (
  <ModalShell
    isOpen
    onClose={onClose}
    title="Mass Sync Progress"
    closeDisabled={!status.isComplete}
    overlayClassName="mass-sync-modal__overlay"
    cardClassName="mass-sync-modal__content"
    bodyClassName="modal-content-area mass-sync-modal__body"
    footer={
      status.isComplete ? (
        <button type="button" className="halo-button" onClick={onClose}>Close</button>
      ) : null
    }
  >
    {!status.isComplete && (
      <div className="status-message mass-sync-modal__in-progress-notice">
        Syncing in progress... Please do not close this window.
      </div>
    )}
    {status.isComplete && (
      <div className="status-message success">Sync process complete.</div>
    )}

    <ul className="mass-sync-modal__result-list">
      {status.results?.map((res, i) => (
        <li key={i} className="mass-sync-modal__result-item">
          <span className={`mass-sync-modal__result-icon mass-sync-modal__result-icon--${res.status}`}>
            {res.status === 'success' ? '✅' : '❌'}
          </span>
          <div className="mass-sync-modal__result-body">
            <span className="mass-sync-modal__result-name">{res.name}</span>
            <span className={`mass-sync-modal__result-msg mass-sync-modal__result-msg--${res.status}`}>
              {res.message}
            </span>
          </div>
        </li>
      ))}
      {!status.isComplete && (
        <li className="mass-sync-modal__processing-row">
          <span className="sys-spinner sys-spinner--xs mass-sync-modal__spinner" />
          <span>Processing next user...</span>
        </li>
      )}
    </ul>
  </ModalShell>
);

export default MassSyncProgressModal;
