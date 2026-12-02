// @prod-critical
import React, { useState, useEffect } from 'react';
import { supabase } from '../../services/core/supabaseClient';
import './EmployeeForm.css';
import { BasicDetailsSection, CompanyDetailsSection, BankDetailsSection } from './EmployeeFormSections';
import { hierarchyUtils } from '../../utils/hierarchyUtils';
import EmployeeDocumentSection from './EmployeeDocumentSection';
import {
  canManageAttendanceExemptions,
  setEmployeeAttendanceExempt,
} from '../../services/employees/attendanceExemptionService';
import {
  uploadEmployeeProfilePhoto,
  hasPendingPhotoUpdateRequest,
} from '../../services/employees/profilePhotoService';
import { createPhotoUpdateRequest } from '../../services/employees/employeeRequestService';

// Number of wizard steps (1 Basic, 2 Company, 3 Banking & PAN, 4 Documents, 5 Declaration Form)
const TOTAL_STEPS = 5;

/**
 * EmployeeForm
 * 
 * Form for adding or editing employee records.
 * Features a 5-page wizard flow with View-Only support.
 */
const EmployeeForm = ({ onSubmit, onCancel, loading, initialData = {}, isViewOnly = false, requiresBankApproval = false, allowDocumentUpload = false, disableBankDetails = false, initialPage = 1, user, onDocumentsChange, onPhotoRequestSubmitted }) => {
  const [currentPage, setCurrentPage] = useState(initialPage);
  const [hubs, setHubs] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [roles, setRoles] = useState([]);
  const [allEmployees, setAllEmployees] = useState([]);
  const [attendanceExempt, setAttendanceExempt] = useState(Boolean(initialData.attendance_exempt));
  const [isTogglingExempt, setIsTogglingExempt] = useState(false);
  const [exemptError, setExemptError] = useState('');
  const [pendingAvatarFile, setPendingAvatarFile] = useState(null);
  const [isPhotoApprovalPending, setIsPhotoApprovalPending] = useState(false);

  useEffect(() => {
    setCurrentPage(initialPage);
    setPendingAvatarFile(null);
  }, [initialPage, initialData.id]);

  // Check if an existing employee already has a pending Maker-Checker profile photo request
  useEffect(() => {
    let cancelled = false;
    if (!initialData.id) {
      setIsPhotoApprovalPending(false);
      return;
    }
    hasPendingPhotoUpdateRequest(initialData.id).then((pending) => {
      if (!cancelled) setIsPhotoApprovalPending(pending);
    });
    return () => {
      cancelled = true;
    };
  }, [initialData.id]);

  const handleSubmitPhotoApproval = async (file) => {
    if (!initialData.id) {
      throw new Error('Employee must be created before requesting a photo change.');
    }
    const { url } = await uploadEmployeeProfilePhoto(initialData.id, file);
    const res = await createPhotoUpdateRequest(initialData.id, url);
    setIsPhotoApprovalPending(true);
    if (onPhotoRequestSubmitted) onPhotoRequestSubmitted();
    return res;
  };

  useEffect(() => {
    setAttendanceExempt(Boolean(initialData.attendance_exempt));
    setExemptError('');
  }, [initialData.id, initialData.attendance_exempt]);

  const canManageAttendanceExempt =
    Boolean(initialData.id) && !isViewOnly && canManageAttendanceExemptions(user);

  const handleToggleAttendanceExempt = async () => {
    if (!canManageAttendanceExempt || isTogglingExempt) return;
    const prevValue = attendanceExempt;
    const nextValue = !prevValue;
    setAttendanceExempt(nextValue);
    setExemptError('');
    setIsTogglingExempt(true);
    try {
      await setEmployeeAttendanceExempt(initialData.id, nextValue);
      if (onDocumentsChange) onDocumentsChange();
    } catch (err) {
      setAttendanceExempt(prevValue);
      setExemptError(err?.message || 'Failed to update unmarked attendance exemption.');
    } finally {
      setIsTogglingExempt(false);
    }
  };

  // Fetch Hubs, Departments, Roles, and Employees for dropdowns
  useEffect(() => {
    const fetchCompanyData = async () => {
      const [hubsRes, deptRes, roleRes, empRes] = await Promise.all([
        supabase.from('hubs').select('id, name, hub_code').order('name'),
        supabase.from('departments').select('id, name, dept_code').order('name'),
        supabase.from('employee_roles').select('id, name, role_code').order('name'),
        supabase.from('employees').select('id, full_name, role_id, status').order('full_name')
      ]);
      
      if (hubsRes.data) setHubs(hubsRes.data);
      if (deptRes.data) setDepartments(deptRes.data);
      if (roleRes.data) setRoles(roleRes.data);
      
      if (empRes.data) {
        const roleSubset = roleRes.data || [];
        const enrichedEmps = empRes.data.map(e => ({
          ...e,
          role_code: roleSubset.find(r => r.id === e.role_id)?.role_code || ''
        }));
        setAllEmployees(enrichedEmps);
      }
    };
    fetchCompanyData();
  }, []);

  const [formData, setFormData] = useState({
    name: initialData.name || '',
    contactNumber: initialData.contactNumber || '',
    emailId: initialData.emailId || '',
    gender: initialData.gender || '',
    dob: initialData.dob || '',
    doj: initialData.doj || new Date().toISOString().split('T')[0],
    hub_id: initialData.hub_id || '',
    role_id: initialData.role_id || '',
    department_id: initialData.department_id || '',
    manager_id: initialData.manager_id || '',
    accountNumber: initialData.accountNumber || '',
    ifscCode: initialData.ifscCode || '',
    accountName: initialData.accountName || '',
    panNumber: initialData.panNumber || '',
    emp_code: initialData.emp_code || '',
    badge_id: initialData.badge_id || ''
  });

  // Check if form has changes
  const isDirty = initialData.id ? Object.keys(formData).some(key => {
    const initialVal = initialData[key] || '';
    const currentVal = formData[key] || '';
    return String(initialVal) !== String(currentVal);
  }) : true; // Always dirty for new records

  const handleChange = (e) => {
    if (isViewOnly) return;
    let { name, value } = e.target;
    if (name === 'ifscCode') value = value.toUpperCase();
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const validatePage = (page) => {
    if (page === 1) {
      if (!formData.name.trim()) { alert('Name is required'); return false; }
      
      let phone = formData.contactNumber.replace(/\s+/g, '');
      if (phone.startsWith('0')) phone = '+91' + phone.substring(1);
      else if (phone && !phone.startsWith('+')) phone = '+91' + phone;
      
      if (phone && phone.startsWith('+91') && phone.length < 13) {
        alert('Indian phone numbers must have at least 10 digits after +91.');
        return false;
      }
      setFormData(prev => ({ ...prev, contactNumber: phone }));
      return true;
    }
    if (page === 2) {
      if (formData.manager_id && initialData.id) {
        const isCycle = hierarchyUtils.detectCycle(allEmployees, initialData.id, formData.manager_id);
        if (isCycle) {
          alert('Circular Reporting Error: This manager reports to this employee (directly or indirectly). Please select a different manager.');
          return false;
        }
      }
      return true;
    }
    return true;
  };

  const handleNext = (e) => {
    e.preventDefault();
    if (validatePage(currentPage)) {
      setCurrentPage(prev => Math.min(prev + 1, TOTAL_STEPS));
    }
  };

  const handleBack = (e) => {
    e.preventDefault();
    setCurrentPage(prev => Math.max(prev - 1, 1));
  };

  const handleSubmit = (e) => {
    if (e) e.preventDefault();
    if (isViewOnly) return;
    onSubmit({ ...formData, pendingAvatarFile });
  };

  const handleSaveAndExit = (e) => {
    e.preventDefault();
    if (isViewOnly) return;
    if (validatePage(currentPage)) {
      onSubmit({ ...formData, pendingAvatarFile });
    }
  };

  const handleStepClick = (targetPage) => {
    if (targetPage === currentPage) return;
    
    // BACKWARD: Always allowed
    if (targetPage < currentPage) {
      setCurrentPage(targetPage);
    } 
    // FORWARD: Sequential validation required
    else {
      let canProceed = true;
      for (let p = currentPage; p < targetPage; p++) {
        if (!validatePage(p)) {
          canProceed = false;
          break;
        }
      }
      if (canProceed) {
        if (targetPage >= 4 && !initialData.id) {
          alert('Documents can only be uploaded after the employee record has been created.');
          return;
        }
        setCurrentPage(targetPage);
      }
    }
  };

  return (
    <form className={`employee-form multi-page-flow ${isViewOnly ? 'view-only-mode' : ''}`} onSubmit={currentPage === TOTAL_STEPS ? handleSubmit : handleNext}>
      <div className="task-form-tabs wizard-tabs">
        <div 
          className={`step ${currentPage === 1 ? 'active' : ''} ${currentPage > 1 ? 'completed' : ''}`}
          onClick={() => handleStepClick(1)}
        >
          1. Basic Details
        </div>
        <div 
          className={`step ${currentPage === 2 ? 'active' : ''} ${currentPage > 2 ? 'completed' : ''}`}
          onClick={() => handleStepClick(2)}
        >
          2. Company Details
        </div>
        <div 
          className={`step ${currentPage === 3 ? 'active' : ''} ${currentPage > 3 ? 'completed' : ''}`}
          onClick={() => handleStepClick(3)}
        >
          3. Banking & PAN
        </div>
        <div 
          className={`step ${currentPage === 4 ? 'active' : ''} ${currentPage > 4 ? 'completed' : ''} ${!initialData.id ? 'disabled-tab' : ''}`}
          onClick={() => handleStepClick(4)}
          title={!initialData.id ? 'Please save the record first to enable document uploads' : ''}
        >
          4. Documents
        </div>
        {/* Step 5: signed declaration form scans (separate from general documents) */}
        <div 
          className={`step ${currentPage === 5 ? 'active' : ''} ${!initialData.id ? 'disabled-tab' : ''}`}
          onClick={() => handleStepClick(5)}
          title={!initialData.id ? 'Please save the record first to enable declaration uploads' : ''}
        >
          5. Declaration Form
        </div>
      </div>

      <div className="modal-content-area">
        <div className="form-content-area">
          {currentPage === 1 && (
            <div className="form-page fade-in">
              <BasicDetailsSection
                formData={formData}
                onChange={handleChange}
                isViewOnly={isViewOnly}
                isExistingEmployee={Boolean(initialData.id)}
                currentAvatarUrl={initialData.avatar_url || ''}
                isPhotoApprovalPending={isPhotoApprovalPending}
                onDirectAvatarFileChange={setPendingAvatarFile}
                onSubmitPhotoApproval={handleSubmitPhotoApproval}
              />
            </div>
          )}

          {currentPage === 2 && (
            <div className="form-page fade-in">
              <CompanyDetailsSection 
                formData={formData} 
                onChange={handleChange} 
                hubs={hubs} 
                departments={departments} 
                roles={roles} 
                employees={allEmployees}
                isViewOnly={isViewOnly}
                canManageAttendanceExempt={canManageAttendanceExempt}
                attendanceExempt={attendanceExempt}
                isTogglingExempt={isTogglingExempt}
                exemptError={exemptError}
                onToggleAttendanceExempt={handleToggleAttendanceExempt}
              />
            </div>
          )}

          {currentPage === 3 && (
            <div className="form-page fade-in">
              <BankDetailsSection formData={formData} onChange={handleChange} isViewOnly={isViewOnly || disableBankDetails} requiresBankApproval={requiresBankApproval} />
            </div>
          )}

          {currentPage === 4 && (
            <div className="form-page fade-in">
              <EmployeeDocumentSection
                employeeId={initialData.id}
                documentType="general"
                title="Employee Documents"
                canUpload={!isViewOnly || allowDocumentUpload}
                canDelete={user?.roleId === 'master_admin'}
                userId={user?.id}
                onChange={onDocumentsChange}
              />
            </div>
          )}

          {/* Declaration Form tab: signed physical form, PDF/JPEG/PNG, multiple files */}
          {currentPage === 5 && (
            <div className="form-page fade-in">
              <EmployeeDocumentSection
                employeeId={initialData.id}
                documentType="declaration"
                title="Declaration Form"
                accept="application/pdf,image/jpeg,image/png"
                uploadText="Click to upload the signed declaration form"
                uploadSubtext="PDF, PNG, JPG - multiple pages allowed"
                emptyText="No declaration form uploaded yet."
                showStatus
                canUpload={!isViewOnly || allowDocumentUpload}
                canDelete={user?.roleId === 'master_admin'}
                userId={user?.id}
                onChange={onDocumentsChange}
              />
            </div>
          )}
        </div>
      </div>

      <div className="form-footer sticky page-controls">
        {currentPage > 1 && (
          <button type="button" className="halo-button back-btn" onClick={handleBack} disabled={loading}>
            Back
          </button>
        )}
        
        {currentPage < TOTAL_STEPS ? (
          <div className="button-group">
            {!isViewOnly && initialData.id && (
              isDirty ? (
                <button type="button" className="halo-button save-btn secondary-action" onClick={handleSaveAndExit} disabled={loading}>
                  {loading ? 'Processing...' : 'Save Changes'}
                </button>
              ) : (
                <button type="button" className="halo-button close-btn secondary-action u-opacity-60" onClick={onCancel}>
                  Close
                </button>
              )
            )}
            <button type="submit" className="halo-button next-btn">
              {isViewOnly ? 'Next Step ➔' : 'Continue ➔'}
            </button>
          </div>
        ) : (
          !isViewOnly ? (
            isDirty ? (
              <button type="submit" className="halo-button save-btn" disabled={loading}>
                {loading ? 'Processing...' : (initialData.id ? 'Save Changes' : 'Create Record')}
              </button>
            ) : (
              <button type="button" className="halo-button close-btn u-opacity-60" onClick={onCancel}>
                Close
              </button>
            )
          ) : (
            <button type="button" className="halo-button close-btn" onClick={onCancel}>
              Done
            </button>
          )
        )}
      </div>
    </form>
  );
};

export default EmployeeForm;
