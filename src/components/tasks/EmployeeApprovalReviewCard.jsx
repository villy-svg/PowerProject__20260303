// @stable
import React from 'react';
import { REQUEST_TYPES } from '../../services/employees/employeeRequestService';
import { getStatusTransitionEffects } from '../../services/employees/employeeStatusService';
import { IconCheck, IconX } from '../ui/Icons';

/**
 * Shared Maker-Checker approve/reject action bar & resolved banner for employee approval cards.
 */
const ApprovalCardFooter = ({ canReview, isResolved, stageId, isBusy, approveLabel, onApprove, onReject }) => (
  <>
    {canReview && !isResolved && (
      /* @stable — Locked borderless compact ALL CAPS action row (.sys-action-bar in systemButtons.css); max 1 .halo-button primary CTA */
      <div className="employee-request-actions sys-action-bar">
        <button type="button" className="sys-btn-ghost sys-btn-ghost--danger" onClick={onReject} disabled={isBusy}>
          {isBusy ? 'Processing...' : <><IconX size={14} /> Reject</>}
        </button>
        <button type="button" className="halo-button" onClick={onApprove} disabled={isBusy}>
          {isBusy ? 'Processing...' : <><IconCheck size={14} /> {approveLabel}</>}
        </button>
      </div>
    )}
    {isResolved && (
      <div className="status-message u-mt-8">
        This request has been {stageId === 'COMPLETED' ? 'Approved' : 'Rejected'}.
      </div>
    )}
  </>
);

/**
 * EmployeeApprovalReviewCard
 *
 * Unified presentational review cards for structured employee Maker-Checker requests
 * (Bank Details Update, Profile Picture Update, Status Change / Deactivation).
 */
const EmployeeApprovalReviewCard = ({
  bankUpdatePayload,
  photoUpdatePayload,
  statusChangePayload,
  canReviewEmployeeReq,
  isTaskResolved,
  taskStageId,
  updating,
  onBankApproval,
  onPhotoUpdateApproval,
  onStatusChangeApproval,
}) => (
  <>
    {bankUpdatePayload && (
      <div className="bank-update-review-card employee-request-review-card">
        <h4 className="employee-request-review-title">🏦 Bank Details Update Request</h4>
        <p className="employee-request-review-subtitle">
          <strong>{bankUpdatePayload.employeeName}</strong> requested an update to their bank details.
        </p>

        <div className="employee-request-details-grid">
          <div className="employee-request-details-box">
            <div className="employee-request-details-header">Current Details</div>
            <div className="employee-request-details-list">
              <div><strong>A/C Name:</strong> {bankUpdatePayload.oldDetails?.accountName || 'N/A'}</div>
              <div><strong>A/C Number:</strong> {bankUpdatePayload.oldDetails?.accountNumber || 'N/A'}</div>
              <div><strong>IFSC:</strong> {bankUpdatePayload.oldDetails?.ifscCode || 'N/A'}</div>
              <div><strong>PAN:</strong> {bankUpdatePayload.oldDetails?.panNumber || 'N/A'}</div>
            </div>
          </div>
          <div className="employee-request-details-box employee-request-details-box--requested">
            <div className="employee-request-details-header employee-request-details-header--requested">Requested Details</div>
            <div className="employee-request-details-list">
              <div><strong>A/C Name:</strong> {bankUpdatePayload.newDetails?.accountName || 'N/A'}</div>
              <div><strong>A/C Number:</strong> {bankUpdatePayload.newDetails?.accountNumber || 'N/A'}</div>
              <div><strong>IFSC:</strong> {bankUpdatePayload.newDetails?.ifscCode || 'N/A'}</div>
              <div><strong>PAN:</strong> {bankUpdatePayload.newDetails?.panNumber || 'N/A'}</div>
            </div>
          </div>
        </div>

        <ApprovalCardFooter
          canReview={canReviewEmployeeReq}
          isResolved={isTaskResolved}
          stageId={taskStageId}
          isBusy={updating === 'bank_update'}
          approveLabel="Approve & Update Employee"
          onApprove={() => onBankApproval('approved')}
          onReject={() => onBankApproval('rejected')}
        />
      </div>
    )}

    {photoUpdatePayload && (
      <div className="bank-update-review-card employee-request-review-card">
        <h4 className="employee-request-review-title">Review Profile Picture</h4>
        <p className="employee-request-review-subtitle">
          <strong>{photoUpdatePayload.requestedByName || photoUpdatePayload.employeeName || 'User'}</strong> requested a profile picture update for{' '}
          <strong>{photoUpdatePayload.employeeName}</strong>.
        </p>

        <div className="employee-request-details-grid">
          <div className="employee-request-details-box">
            <div className="employee-request-details-header">Previous Picture</div>
            <div className="employee-photo-compare-frame">
              {photoUpdatePayload.oldAvatarUrl ? (
                <img
                  src={photoUpdatePayload.oldAvatarUrl}
                  alt={`${photoUpdatePayload.employeeName} previous`}
                  className="employee-photo-compare-img"
                />
              ) : (
                <span className="employee-photo-compare-empty">No previous picture</span>
              )}
            </div>
          </div>

          <div className="employee-request-details-box employee-request-details-box--requested">
            <div className="employee-request-details-header employee-request-details-header--requested">New Picture</div>
            <div className="employee-photo-compare-frame">
              {photoUpdatePayload.newAvatarUrl ? (
                <img
                  src={photoUpdatePayload.newAvatarUrl}
                  alt={`${photoUpdatePayload.employeeName} requested`}
                  className="employee-photo-compare-img"
                />
              ) : (
                <span className="employee-photo-compare-empty">Unavailable</span>
              )}
            </div>
          </div>
        </div>

        <ApprovalCardFooter
          canReview={canReviewEmployeeReq}
          isResolved={isTaskResolved}
          stageId={taskStageId}
          isBusy={updating === 'photo_update'}
          approveLabel="Approve"
          onApprove={() => onPhotoUpdateApproval('approved')}
          onReject={() => onPhotoUpdateApproval('rejected')}
        />
      </div>
    )}

    {statusChangePayload && (
      <div className="bank-update-review-card employee-request-review-card">
        <h4 className="employee-request-review-title">
          👤 {statusChangePayload.type === REQUEST_TYPES.DEACTIVATION
            ? 'Employee Deactivation Request'
            : 'Employee Status Change Request'}
        </h4>
        <p className="employee-request-review-subtitle">
          <strong>{statusChangePayload.requestedByName || 'An editor'}</strong> requested to change{' '}
          <strong>{statusChangePayload.employeeName}</strong>
          {statusChangePayload.fromStatus ? (
            <> from <strong>{statusChangePayload.fromStatus}</strong></>
          ) : null}{' '}
          to <strong>{statusChangePayload.targetStatus || 'Inactive'}</strong>.
        </p>
        {statusChangePayload.exitDate && (
          <p className="employee-request-review-subtitle">
            Date of Exit: <strong>{statusChangePayload.exitDate}</strong>
          </p>
        )}
        {statusChangePayload.rejoinDate && (
          <p className="employee-request-review-subtitle">
            Rejoining Date: <strong>{statusChangePayload.rejoinDate}</strong>
          </p>
        )}
        {statusChangePayload.reason && (
          <p className="employee-request-review-subtitle">
            Reason: <em>{statusChangePayload.reason}</em>
          </p>
        )}
        <ul className="employee-request-details-list employee-request-effects-list">
          {getStatusTransitionEffects(
            statusChangePayload.fromStatus || 'Active',
            statusChangePayload.targetStatus || 'Inactive'
          ).map((effect, idx) => (
            <li key={idx}>{effect}</li>
          ))}
        </ul>

        <ApprovalCardFooter
          canReview={canReviewEmployeeReq}
          isResolved={isTaskResolved}
          stageId={taskStageId}
          isBusy={updating === 'status_change'}
          approveLabel={`Approve & Mark ${statusChangePayload.targetStatus || 'Inactive'}`}
          onApprove={() => onStatusChangeApproval('approved')}
          onReject={() => onStatusChangeApproval('rejected')}
        />
      </div>
    )}
  </>
);

export default EmployeeApprovalReviewCard;
