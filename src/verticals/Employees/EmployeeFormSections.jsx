import CustomSelect from '../../components/ui/CustomSelect';
import { statusCanBeManager } from '../../services/employees/employeeStatusService';
import ProfilePhotoPicker from '../../components/users/ProfilePhotoPicker';
import { getUserInitials } from '../../services/employees/employeeIdCardService';
import { isFutureDateIST } from './attendance/utils/attendanceDateUtils';

export const BasicDetailsSection = ({
  formData,
  onChange,
  isViewOnly = false,
  isExistingEmployee = false,
  currentAvatarUrl = '',
  isPhotoApprovalPending = false,
  onDirectAvatarFileChange,
  onSubmitPhotoApproval,
}) => (
  <div className="form-section">
    <h3 className="form-section-header">Basic Details</h3>
    <div className="u-mb-12">
      <ProfilePhotoPicker
        currentAvatarUrl={currentAvatarUrl}
        initials={getUserInitials(formData?.name)}
        mode={isExistingEmployee ? 'approval' : 'direct'}
        isPendingApproval={isPhotoApprovalPending}
        disabled={isViewOnly}
        onDirectFileChange={onDirectAvatarFileChange}
        onSubmitApproval={onSubmitPhotoApproval}
      />
    </div>
    <div className="form-grid">
      <div className="form-group">
        <label>Name</label>
        <div className="form-input-container">
          <input type="text" name="name" value={formData.name} onChange={onChange} placeholder="e.g. John Doe" required disabled={isViewOnly} />
        </div>
      </div>
      <div className="form-group">
        <label>Contact Number</label>
        <div className="form-input-container">
          <input type="tel" name="contactNumber" value={formData.contactNumber} onChange={onChange} placeholder="e.g. +91 9876543210" required disabled={isViewOnly} />
        </div>
      </div>
      <div className="form-group">
        <label>Email ID <span className="optional">(Optional)</span></label>
        <div className="form-input-container">
          <input type="email" name="emailId" value={formData.emailId} onChange={onChange} placeholder="e.g. john.doe@example.com" disabled={isViewOnly} />
        </div>
      </div>
      <div className="form-group">
        <label>Gender</label>
        <div className="form-input-container">
          <CustomSelect
            value={formData.gender}
            onChange={(val) => onChange({ target: { name: 'gender', value: val } })}
            options={[
              { label: 'Select Gender', value: '' },
              { label: 'Male', value: 'Male' },
              { label: 'Female', value: 'Female' },
              { label: 'Other', value: 'Other' },
              { label: 'Prefer not to say', value: 'Prefer not to say' }
            ]}
            disabled={isViewOnly}
          />
        </div>
      </div>
      <div className="form-group">
        <label>Date of Birth <span className="optional">(Optional)</span></label>
        <div className="form-input-container">
          <input type="date" name="dob" value={formData.dob} onChange={onChange} disabled={isViewOnly} />
        </div>
      </div>
    </div>
  </div>
);

export const CompanyDetailsSection = ({
  formData,
  onChange,
  hubs,
  departments,
  roles,
  employees = [],
  isViewOnly = false,
  isNewEmployee = false,
  isMasterAdmin = false,
  canManageAttendanceExempt = false,
  attendanceExempt = false,
  isTogglingExempt = false,
  exemptError = '',
  onToggleAttendanceExempt,
}) => {
  const isFutureDoj = isFutureDateIST(formData.doj);
  const showPreJoiningDueNotice =
    !isNewEmployee && formData.status === 'Pre-Joining' && Boolean(formData.doj) && !isFutureDoj;

  return (
  <div className="form-section u-mt-1p5rem">
    <h3 className="form-section-header">Company Details</h3>
    <div className="form-grid">
      <div className="form-group">
        <label>Employee ID (Permanent)</label>
        <div className="form-input-container">
          <input type="text" value={formData.emp_code || 'Auto-generated'} readOnly className="emp-form__field-hint-btn" />
        </div>
      </div>
      <div className="form-group">
        <label>Current Badge ID</label>
        <div className="form-input-container">
          <input type="text" value={formData.badge_id || 'Auto-generated'} readOnly className="emp-form__field-link-btn" />
        </div>
      </div>
      <div className="form-group">
        <label>Date of Joining</label>
        <div className="form-input-container">
          <input type="date" name="doj" value={formData.doj} onChange={onChange} required disabled={isViewOnly} />
        </div>
        {isNewEmployee && isFutureDoj && (
          <p className="emp-lifecycle-hint emp-lifecycle-hint--info">
            Future joining date — employee will be created as <strong>Pre-Joining</strong> (login, attendance &amp; leave paused until activated).
          </p>
        )}
        {showPreJoiningDueNotice && (
          <p className="emp-lifecycle-hint emp-lifecycle-hint--warning">
            Joining date has arrived — use <strong>Change Status</strong> on the employee card to move this employee to <strong>Active</strong>.
          </p>
        )}
      </div>
      {!isNewEmployee && (formData.exit_date || formData.status === 'Inactive') && (
        <div className="form-group">
          <label>Date of Exit {isMasterAdmin && !isViewOnly ? '' : <span className="optional">(Via Status Change)</span>}</label>
          <div className="form-input-container">
            <input
              type="date"
              name="exit_date"
              value={formData.exit_date || ''}
              min={formData.rejoin_date || formData.doj || undefined}
              onChange={onChange}
              disabled={isViewOnly || !isMasterAdmin}
            />
          </div>
        </div>
      )}
      {!isNewEmployee && formData.rejoin_date && (
        <div className="form-group">
          <label>
            Rejoining Date
            {Number(formData.rehire_count) > 0 && (
              <span className="optional"> (Rehire #{formData.rehire_count})</span>
            )}
          </label>
          <div className="form-input-container">
            <input type="date" value={formData.rejoin_date} readOnly disabled />
          </div>
        </div>
      )}
      <div className="form-group">
        <label>Primary Hub</label>
        <div className="form-input-container">
          <CustomSelect
            value={formData.hub_id}
            onChange={(val) => onChange({ target: { name: 'hub_id', value: val } })}
            options={[
              { label: 'Select primary hub', value: '' },
              { label: 'ALL (Global Access)', value: 'ALL' },
              ...hubs.filter(h => h.name !== 'ALL').map(hub => ({
                label: hub.hub_code || hub.name,
                value: hub.id
              }))
            ]}
            disabled={isViewOnly}
          />
        </div>
      </div>
      <div className="form-group">
        <label>Role</label>
        <div className="form-input-container">
          <CustomSelect
            value={formData.role_id}
            onChange={(val) => onChange({ target: { name: 'role_id', value: val } })}
            options={[
              { label: 'Select Role', value: '' },
              ...roles.map(r => ({
                label: r.role_code ? `[${r.role_code}] ${r.name}` : r.name,
                value: r.id
              }))
            ]}
            disabled={isViewOnly}
          />
        </div>
      </div>
      <div className="form-group">
        <label>Department</label>
        <div className="form-input-container">
          <CustomSelect
            value={formData.department_id}
            onChange={(val) => onChange({ target: { name: 'department_id', value: val } })}
            options={[
              { label: 'Select Department', value: '' },
              ...departments.map(d => ({
                label: d.dept_code ? `[${d.dept_code}] ${d.name}` : d.name,
                value: d.id
              }))
            ]}
            disabled={isViewOnly}
          />
        </div>
      </div>
      <div className="form-group">
        <label>Reporting Manager <span className="optional">(Optional)</span></label>
        <div className="form-input-container">
          <CustomSelect
            value={formData.manager_id}
            onChange={(val) => onChange({ target: { name: 'manager_id', value: val } })}
            options={[
              { label: 'Select Manager', value: '' },
              ...employees
                .filter(e => e.id !== formData.id && statusCanBeManager(e.status))
                .map(e => ({
                  label: `${e.full_name} (${e.role_code || 'No Role'})`,
                  value: e.id
                }))
            ]}
            disabled={isViewOnly}
          />
        </div>
      </div>

      {(canManageAttendanceExempt || attendanceExempt) && (
        <div className="form-group emp-exempt-group">
          <div className="emp-exempt-toggle-row">
            <div className="emp-exempt-copy">
              <label htmlFor="emp-attendance-exempt-switch">
                Exclude from Unmarked Attendance Tasks
              </label>
              <p className="emp-exempt-help">
                When switched on, daily automated Unmarked Attendance manager tasks and self-service Week-Off prompts are disabled for this employee.
              </p>
            </div>
            {canManageAttendanceExempt ? (
              <button
                id="emp-attendance-exempt-switch"
                type="button"
                role="switch"
                aria-checked={attendanceExempt}
                aria-label="Exclude from Unmarked Attendance Tasks"
                className={`emp-exempt-switch ${attendanceExempt ? 'is-on' : ''}`}
                onClick={onToggleAttendanceExempt}
                disabled={isTogglingExempt}
              >
                <span className="emp-exempt-switch__thumb" />
              </button>
            ) : (
              <span className="badge-base badge-info">EXEMPT</span>
            )}
          </div>
          {exemptError && (
            <p className="emp-exempt-error" role="alert">{exemptError}</p>
          )}
        </div>
      )}
    </div>
  </div>
  );
};

export const BankDetailsSection = ({ formData, onChange, isViewOnly = false, requiresBankApproval = false }) => {
  return (
    <div className="form-section">
      <div className="u-flex-between u-mb-16">
        <h3 className="form-section-header u-m-0">Bank Details</h3>
        {requiresBankApproval && !isViewOnly && (
          <span className="emp-form__field-count">
            🔒 Changes to Bank Details require Master Admin approval
          </span>
        )}
      </div>
      <div className="form-grid">
        <div className="form-group">
          <label>Account Number <span className="optional">(Optional)</span></label>
          <div className="form-input-container">
            <input type="text" name="accountNumber" value={formData.accountNumber} onChange={onChange} placeholder="Enter account number" disabled={isViewOnly} />
          </div>
        </div>
        <div className="form-group">
          <label>IFSC Code <span className="optional">(Optional)</span></label>
          <div className="form-input-container">
            <input type="text" name="ifscCode" value={formData.ifscCode} onChange={onChange} placeholder="e.g. SBIN0001234" disabled={isViewOnly} />
          </div>
        </div>
        <div className="form-group">
          <label>Account Name <span className="optional">(Optional)</span></label>
          <div className="form-input-container">
            <input type="text" name="accountName" value={formData.accountName} onChange={onChange} placeholder="Name as per bank records" disabled={isViewOnly} />
          </div>
        </div>
        <div className="form-group">
          <label>PAN Number <span className="optional">(Optional)</span></label>
          <div className="form-input-container">
            <input type="text" name="panNumber" value={formData.panNumber} onChange={onChange} placeholder="e.g. ABCDE1234F" disabled={isViewOnly} />
          </div>
        </div>
      </div>
    </div>
  );
};
