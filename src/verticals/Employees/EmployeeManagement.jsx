// @prod-critical
import React, { useState, useEffect, useRef } from 'react';
import './Employees.css';
import EmployeeCSVDownload from './EmployeeCSVDownload';
import EmployeeCSVImport from './EmployeeCSVImport';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import TaskModal from '../../components/modals/TaskModal';
import EmployeeForm from './EmployeeForm';
import EmployeeCard from './EmployeeCard';
import EmployeeListRow from './EmployeeListRow';
import EmployeeTree from './EmployeeTree';
import EmployeeBulkUpdateModal from './EmployeeBulkUpdateModal';
import EmployeeStatusChangeModal from './EmployeeStatusChangeModal';
import { useEmployees } from '../../hooks/useEmployees';
import { useManagementUI } from '../../hooks/useManagementUI';
import { matchesCriteria } from '../../utils/matchingAlgorithms';
import ConflictModal from '../../components/modals/ConflictModal';
import { IconEdit, IconTrash, IconX, IconCopy, IconCheck, IconFilter } from '../../components/ui/Icons';
import { hasHighRemarks } from './remarkRules';
import RBACManageButton from '../../components/ui/RBACManageButton';
import { taskService } from '../../services/tasks/taskService';
import { useIsMobile } from '../../hooks/useIsMobile';
import { BoardViewToggle, BoardFilterPill, DataOperationsDropdown } from '../../components/ui/board-menu';
import {
  createBankUpdateRequest,
  createStatusChangeRequest,
} from '../../services/employees/employeeRequestService';
import { uploadEmployeeProfilePhoto } from '../../services/employees/profilePhotoService';
import { statusIsDefaultVisible } from '../../services/employees/employeeStatusService';
import { matchesMissingDocFilters, formatEmployeeNamesForCopy } from '../../utils/employeeUtils';
import { useTaskBoard } from '../../app/contexts/TaskBoardContext';

// Bulk update is temporarily disabled. Flip to true to restore the bulk action bar.
const BULK_UPDATE_ENABLED = false;

/**
 * EmployeeManagement
 * 
 * The primary view for the Employee Manager vertical.
 * Displays employee records, profiles, and administrative summaries.
 */
const EmployeeManagement = ({ user, permissions, filters, tasks, setActiveVertical, onShowBottomNav, isSubSidebarOpen, setIsSubSidebarOpen, SidebarComponent, onFilterChange, onReset, onBatchFilter, verticals, activeVertical }) => {
  const {
    employees,
    hubs,
    statuses,
    statusMap,
    loading,
    fetchEmployees,
    addEmployee,
    updateEmployee,
    updateEmployeeHub,
    changeStatus,
    deleteEmployee,
    bulkUpdateEmployees,
  } = useEmployees();
  const { fetchTasks } = useTaskBoard();

  const ui = useManagementUI({ storageKey: 'powerpod_employee_view' });
  const { isMobile } = useIsMobile();
  const actualViewMode = isMobile ? 'grid' : ui.viewMode;
  const [pendingConflict, setPendingConflict] = useState(null); // { formData, existingRecord }
  const [statusModalEmployee, setStatusModalEmployee] = useState(null);
  const [isStatusSubmitting, setIsStatusSubmitting] = useState(false);
  const [isActionsDropdownOpen, setIsActionsDropdownOpen] = useState(false);
  const [isFiltersDropdownOpen, setIsFiltersDropdownOpen] = useState(false);
  const [copiedNamesCount, setCopiedNamesCount] = useState(null);
  const copyResetTimerRef = useRef(null);
  const [groupBy, setGroupBy] = useState('role');
  // Compliance quick-filters for missing records (AND semantics when multiple active)
  const [missingDocFilters, setMissingDocFilters] = useState({
    decNa: false,
    bankNa: false,
    panNa: false,
    proNa: false,
  });

  useEffect(() => () => {
    if (copyResetTimerRef.current) clearTimeout(copyResetTimerRef.current);
  }, []);

  const toggleMissingDocFilter = (key) => {
    setMissingDocFilters(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const handleClearQuickFilters = () => {
    ui.setShowInactive(false);
    setMissingDocFilters({ decNa: false, bankNa: false, panNa: false, proNa: false });
  };

  const activeQuickFilterCount =
    (ui.showInactive ? 1 : 0) +
    (missingDocFilters.decNa ? 1 : 0) +
    (missingDocFilters.bankNa ? 1 : 0) +
    (missingDocFilters.panNa ? 1 : 0) +
    (missingDocFilters.proNa ? 1 : 0);

  // Bulk Context
  const [isBulkUpdateModalOpen, setIsBulkUpdateModalOpen] = useState(false);
  const [isBulkUpdating, setIsBulkUpdating] = useState(false);
  const [initialFormPage, setInitialFormPage] = useState(1);

  const handleOpenAdd = () => {
    setInitialFormPage(1);
    ui.openAddModal();
  };

  const handleOpenEdit = (emp) => {
    setInitialFormPage(1);
    ui.openEditModal(emp);
  };

  const handleOpenUpload = (emp) => {
    setInitialFormPage(4);
    ui.openEditModal(emp);
  };

  const handleOpenView = (emp) => {
    setInitialFormPage(1);
    ui.openViewModal(emp);
  };

  const handleOpenGoTo = (emp) => {
    if (ui.viewMode === 'tree') {
      ui.setViewMode('grid');
    }
    
    setTimeout(() => {
      const el = document.getElementById(`emp-card-${emp.id}`) || document.getElementById(`emp-list-${emp.id}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('highlight-pulse');
        setTimeout(() => {
          el.classList.remove('highlight-pulse');
        }, 1500);
      }
    }, 100);
  };

  useEffect(() => {
    if (permissions?.canAccessEmployees) {
      fetchEmployees(employees.length === 0);
    }
  }, [fetchEmployees, permissions?.canAccessEmployees, tasks]);

  // Feature-level ("Employees List") effective permissions = vertical level capped by the feature override.
  // `??` falls back to the vertical-level flag when no feature_access row exists (inherited access).
  const canCreateEmployeesEffective = permissions?.canCreateEmployees ?? permissions?.canCreate;
  const canUpdateEmployeesEffective = permissions?.canUpdateEmployees ?? permissions?.canUpdate;
  const canDeleteEmployeesEffective = permissions?.canDeleteEmployees ?? permissions?.canDelete;

  // Shared card/row permission override: adds feature-level canCreate/canUpdate/canDelete so
  // actions respect both the EMPLOYEES vertical and the Employees List feature override.
  const rowPermissions = {
    ...permissions,
    canCreate: canCreateEmployeesEffective,
    canUpdate: canUpdateEmployeesEffective,
    canDelete: canDeleteEmployeesEffective
  };



  if (!permissions?.canAccessEmployees && !permissions?.scope === 'global') {
    return (
      <div className="empty-state-container">
        <div className="empty-state-icon">🔒</div>
        <h3>Access Restricted</h3>
        <p>You do not have permission to view the Employee List.</p>
      </div>
    );
  }

  const handleSave = async (formData, force = false) => {
    if (!force) {
      const matchingProbe = {
        full_name: formData.name,
        phone: formData.contactNumber,
        email: formData.emailId
      };

      const existingMatch = employees.find(emp =>
        emp.id !== (ui.editingItem?.id) &&
        matchesCriteria(matchingProbe, emp, {
          fields: ['full_name'],
          useFuzzy: true,
          threshold: 0.85,
          exactFields: ['phone']
        })
      );

      if (existingMatch) {
        setPendingConflict({ formData, existingRecord: existingMatch });
        return;
      }
    }

    ui.setIsSaving(true);
    try {
      if (ui.editingItem) {
        let finalFormData = { ...formData };
        // Bank-change approval request to raise AFTER the employee record is saved successfully.
        let bankRequestToCreate = null;
        
        if (user?.roleId !== 'master_admin') {
          const oldBank = {
            accountNumber: ui.editingItem.account_number || '',
            ifscCode: ui.editingItem.ifsc_code || '',
            accountName: ui.editingItem.account_name || '',
            panNumber: ui.editingItem.pan_number || ''
          };
          
          const newBank = {
            accountNumber: formData.accountNumber?.trim() ? formData.accountNumber.trim() : oldBank.accountNumber,
            ifscCode: formData.ifscCode?.trim() ? formData.ifscCode.trim() : oldBank.ifscCode,
            accountName: formData.accountName?.trim() ? formData.accountName.trim() : oldBank.accountName,
            panNumber: formData.panNumber?.trim() ? formData.panNumber.trim() : oldBank.panNumber
          };
          
          const bankChanged = 
            oldBank.accountNumber !== newBank.accountNumber ||
            oldBank.ifscCode !== newBank.ifscCode ||
            oldBank.accountName !== newBank.accountName ||
            oldBank.panNumber !== newBank.panNumber;
            
          if (bankChanged) {
            finalFormData.accountNumber = ui.editingItem.account_number;
            finalFormData.ifscCode = ui.editingItem.ifsc_code;
            finalFormData.accountName = ui.editingItem.account_name;
            finalFormData.panNumber = ui.editingItem.pan_number;
            
            bankRequestToCreate = newBank;
          }
        }
        
        // Save the employee FIRST so we never queue an approval for (or announce) a save that failed.
        await updateEmployee(ui.editingItem.id, finalFormData);

        if (bankRequestToCreate) {
          try {
            const res = await createBankUpdateRequest(ui.editingItem.id, bankRequestToCreate);
            if (fetchTasks) fetchTasks(false);
            if (res?.status === 'duplicate') {
              alert("Other changes saved. A bank details update request for this employee is already pending approval, so no new request was created.");
            } else {
              alert("Other changes saved. Bank details update has been sent for approval.");
            }
          } catch (reqErr) {
            console.error('EmployeeManagement: Bank request failed:', reqErr);
            alert(`Other changes saved, but the bank details approval request could NOT be submitted: ${reqErr.message}`);
          }
        }
      } else {
        // Upload initial profile picture if one was chosen during new employee onboarding
        let payloadToCreate = formData;
        if (formData.pendingAvatarFile) {
          const { url } = await uploadEmployeeProfilePhoto(null, formData.pendingAvatarFile);
          payloadToCreate = { ...formData, avatarUrl: url };
        }
        await addEmployee(payloadToCreate);
      }
      ui.closeModal();
    } catch (err) {
      console.error('EmployeeManagement: Operation Error:', err);
      alert(`Operation failed: ${err.message}`);
    } finally {
      ui.setIsSaving(false);
    }
  };

  /**
   * Opens the extensible any-to-any status change modal.
   * - Master Admin (Decision 1B): can apply directly OR submit for Maker-Checker approval.
   * - Non-master Editor/Admin: strictly submits a Maker-Checker approval request.
   */
  const handleToggleStatus = (id) => {
    const emp = employees.find(e => e.id === id);
    if (!emp) return;
    setStatusModalEmployee(emp);
  };

  const handleConfirmStatusChange = async ({ employee, targetStatus, reason, directApply }) => {
    if (!employee || !targetStatus) return;
    setIsStatusSubmitting(true);
    try {
      const isMaster = user?.roleId === 'master_admin';
      if (isMaster && directApply) {
        await changeStatus(employee.id, targetStatus);
        if (fetchTasks) fetchTasks(false);
        setStatusModalEmployee(null);
        return;
      }

      const result = await createStatusChangeRequest(employee.id, targetStatus, reason);
      if (fetchTasks) fetchTasks(false);
      setStatusModalEmployee(null);
      if (result?.status === 'duplicate') {
        alert(`A status change request for ${employee.full_name} is already pending approval.`);
      } else {
        alert(`Status change request (${employee.status} → ${targetStatus}) for ${employee.full_name} has been submitted for approval.`);
      }
    } catch (err) {
      console.error('EmployeeManagement: Status change failed:', err);
      alert(`Could not change status: ${err.message}`);
    } finally {
      setIsStatusSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    if (window.confirm("Are you sure you want to permanently delete this employee record?")) {
      try {
        await deleteEmployee(id);
      } catch (err) {
        alert(`Delete failed: ${err.message}`);
      }
    }
  };

  const handleBulkUpdate = async (updates) => {
    setIsBulkUpdating(true);
    try {
      await bulkUpdateEmployees(ui.selectedIds, updates);
      setIsBulkUpdateModalOpen(false);
      ui.clearSelection();
      alert(`Successfully updated ${ui.selectedIds.length} employees.`);
    } catch (err) {
      alert(`Bulk update failed: ${err.message}`);
    } finally {
      setIsBulkUpdating(false);
    }
  };

  const filteredEmployees = employees.filter(emp => {
    // Restrict viewer to their own record only
    if (permissions?.level === 'viewer' && user?.roleId !== 'master_admin') {
      if (emp.id !== user?.employeeId) return false;
    }

    const matchesStatus = ui.showInactive || statusIsDefaultVisible(emp.status, statusMap);

    const matchesRole = !filters?.role?.length || filters.role.some(r =>
      r?.trim().toUpperCase() === emp.role_code?.trim().toUpperCase()
    );
    const matchesHub = !filters?.hub?.length || filters.hub.includes(emp.hub_id);
    const matchesDept = !filters?.department?.length || filters.department.some(d =>
      d?.trim().toUpperCase() === emp.dept_code?.trim().toUpperCase()
    );

    if (filters?.highRemarksOnly) {
      const empRemarks = (tasks || []).filter(t => {
        const isRemark = t.verticalId === 'EMPLOYEES' || t.verticalId === 'employee_tasks' || t.verticalId === verticals.EMPLOYEES?.id;
        if (!isRemark) return false;
        const assigned = Array.isArray(t.assigned_to) ? t.assigned_to : (t.assigned_to ? [t.assigned_to] : []);
        return assigned.includes(emp.id) || (emp.badge_id && assigned.includes(emp.badge_id));
      });
      if (!hasHighRemarks(emp, empRemarks)) return false;
    }

    if (!matchesMissingDocFilters(emp, missingDocFilters)) return false;

    return matchesStatus && matchesRole && matchesHub && matchesDept;
  });

  const activeEmps = filteredEmployees.filter(emp => emp.status === 'Active');

  const groupedActiveEmps = activeEmps.reduce((acc, emp) => {
    let groupName;
    let sortKey;

    if (groupBy === 'role') {
      groupName = emp.role_code || emp.role || 'Unassigned Role';
      const seniorityNum = typeof emp.seniority_level === 'number' ? emp.seniority_level : 0;
      sortKey = `${String(seniorityNum).padStart(3, '0')}|${groupName}`;
    } else {
      groupName = emp.hub_code || emp.hub_id || 'Unassigned Hub';
      sortKey = groupName;
    }

    if (!acc[sortKey]) acc[sortKey] = { groupName, overrideKey: sortKey, emps: [] };
    acc[sortKey].emps.push(emp);
    return acc;
  }, {});

  const otherVisibleEmps = filteredEmployees.filter(
    emp => emp.status !== 'Active' && statusIsDefaultVisible(emp.status, statusMap)
  );
  const inactiveEmps = filteredEmployees.filter(
    emp => !statusIsDefaultVisible(emp.status, statusMap)
  );

  const visibleNamesPayload = formatEmployeeNamesForCopy(filteredEmployees, {
    viewMode: actualViewMode,
    statusMap,
  });

  const handleCopyVisibleNames = async () => {
    if (visibleNamesPayload.count === 0) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(visibleNamesPayload.text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = visibleNamesPayload.text;
        textarea.setAttribute('readonly', '');
        textarea.className = 'u-sr-only';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedNamesCount(visibleNamesPayload.count);
      if (copyResetTimerRef.current) clearTimeout(copyResetTimerRef.current);
      copyResetTimerRef.current = setTimeout(() => setCopiedNamesCount(null), 2000);
    } catch (err) {
      console.error('EmployeeManagement: Copy names failed:', err);
      alert('Could not copy names to clipboard.');
    }
  };

  return (
    <div className="management-view-container">
      <MasterPageHeader
        setActiveVertical={setActiveVertical}
        onShowBottomNav={onShowBottomNav}
        isSubSidebarOpen={isSubSidebarOpen}
        onSidebarToggle={setIsSubSidebarOpen}
        onTrayVisibilityChange={ui.handleTrayVisibilityChange}
        hideMenuClose={true}
        title="Employee Records Manager"
        description="Centralized database for personnel profiles, performance tracking, and organizational assignments."
        SidebarComponent={SidebarComponent}
        onFilterChange={onFilterChange}
        onReset={onReset}
        onBatchFilter={onBatchFilter}
        filters={filters}
        tasks={tasks}
        permissions={permissions}
        user={user}
        verticals={verticals}
        activeVertical={activeVertical}
        searchRecords={employees}
        recordType="Employees"
        onSearchSelect={handleOpenView}
        onSearchEdit={handleOpenEdit}
        onSearchGoTo={handleOpenGoTo}
        leftActions={
          <>
            <DataOperationsDropdown
              label="Filters"
              align="left"
              icon={<IconFilter size={13} />}
              activeCount={activeQuickFilterCount}
              isOpen={isFiltersDropdownOpen}
              onToggle={setIsFiltersDropdownOpen}
            >
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={ui.showInactive}
                className={`dropdown-filter-item ${ui.showInactive ? 'is-active' : ''}`}
                onClick={() => ui.setShowInactive(!ui.showInactive)}
                title={ui.showInactive ? 'Hide Inactive Employees' : 'Show Inactive Employees'}
              >
                <span>Inactive</span>
                <span className="dropdown-filter-item__check" aria-hidden="true">
                  {ui.showInactive && <IconCheck size={14} />}
                </span>
              </button>

              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={missingDocFilters.decNa}
                className={`dropdown-filter-item ${missingDocFilters.decNa ? 'is-active' : ''}`}
                onClick={() => toggleMissingDocFilter('decNa')}
                title="Filter employees missing Signed Declaration Form"
              >
                <span>DEC NA</span>
                <span className="dropdown-filter-item__check" aria-hidden="true">
                  {missingDocFilters.decNa && <IconCheck size={14} />}
                </span>
              </button>

              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={missingDocFilters.bankNa}
                className={`dropdown-filter-item ${missingDocFilters.bankNa ? 'is-active' : ''}`}
                onClick={() => toggleMissingDocFilter('bankNa')}
                title="Filter employees missing Bank Details (Account Number, IFSC, or Account Name)"
              >
                <span>BANK NA</span>
                <span className="dropdown-filter-item__check" aria-hidden="true">
                  {missingDocFilters.bankNa && <IconCheck size={14} />}
                </span>
              </button>

              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={missingDocFilters.panNa}
                className={`dropdown-filter-item ${missingDocFilters.panNa ? 'is-active' : ''}`}
                onClick={() => toggleMissingDocFilter('panNa')}
                title="Filter employees missing PAN Number"
              >
                <span>PAN NA</span>
                <span className="dropdown-filter-item__check" aria-hidden="true">
                  {missingDocFilters.panNa && <IconCheck size={14} />}
                </span>
              </button>

              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={missingDocFilters.proNa}
                className={`dropdown-filter-item ${missingDocFilters.proNa ? 'is-active' : ''}`}
                onClick={() => toggleMissingDocFilter('proNa')}
                title="Filter employees missing Profile Picture"
              >
                <span>PRO NA</span>
                <span className="dropdown-filter-item__check" aria-hidden="true">
                  {missingDocFilters.proNa && <IconCheck size={14} />}
                </span>
              </button>

              {activeQuickFilterCount > 0 && (
                <button
                  type="button"
                  role="menuitem"
                  className="dropdown-filter-clear"
                  onClick={handleClearQuickFilters}
                >
                  Clear Filters
                </button>
              )}
            </DataOperationsDropdown>

            <BoardFilterPill
              active={copiedNamesCount !== null}
              disabled={visibleNamesPayload.count === 0}
              onClick={handleCopyVisibleNames}
              title={
                visibleNamesPayload.count === 0
                  ? 'No visible members to copy'
                  : `Copy ${visibleNamesPayload.count} shown member ${visibleNamesPayload.count === 1 ? 'name' : 'names'} to clipboard`
              }
              icon={copiedNamesCount !== null ? <IconCheck size={14} /> : <IconCopy size={14} />}
            >
              {copiedNamesCount !== null
                ? `COPIED (${copiedNamesCount})`
                : `COPY NAMES (${visibleNamesPayload.count})`}
            </BoardFilterPill>
          </>
        }
        rightActions={
          <>
            {permissions.canCreateEmployees && (
              <button className="halo-button master-action-btn" onClick={handleOpenAdd}>
                + Add Employee
              </button>
            )}
            {/* Master Admin: Manage RBAC for Employees List */}
            <RBACManageButton
              user={user}
              verticalId="employees"
              featureId="canAccessEmployees"
              label="Employees List"
            />
          </>
        }
        canAdd={permissions.canCreateEmployees}
        addLabel="Add Employee"
        onAddClick={handleOpenAdd}
        expandedLeft={
          <>
            {/* Hide view-mode toggle on mobile since mobile intentionally locks to Card Grid */}
            {!isMobile && (
              <BoardViewToggle
                options={[
                  { value: 'grid', label: 'Grid', title: 'Grid View' },
                  { value: 'list', label: 'List', title: 'List View' },
                  { value: 'tree', label: 'Hierarchy', title: 'Tree View' },
                ]}
                value={ui.viewMode}
                onChange={ui.setViewMode}
              />
            )}
          </>
        }
        expandedRight={
          <DataOperationsDropdown
            isOpen={isActionsDropdownOpen}
            onToggle={setIsActionsDropdownOpen}
          >
            <div className="master-action-btn u-px-12 u-py-8 u-cursor-pointer" onClick={() => { setGroupBy(groupBy === 'role' ? 'hub' : 'role'); setIsActionsDropdownOpen(false); }}>
              Group By: <strong>{groupBy === 'role' ? 'Role' : 'Hub'}</strong>
            </div>
            <EmployeeCSVDownload className="master-action-btn" data={employees} label="Export Team" />
            <EmployeeCSVDownload className="master-action-btn" isTemplate label="Download Template" />
            {permissions.canCreateEmployees && (
              <EmployeeCSVImport className="master-action-btn" label="Import Team" onImportComplete={() => {
                fetchEmployees();
                setIsActionsDropdownOpen(false);
              }} />
            )}
          </DataOperationsDropdown>
        }
      />

      {loading ? (
        <div className="loading-spinner">Loading Employees...</div>
      ) : employees.length === 0 ? (
        <div className="empty-state-container">
          <div className="empty-state-icon">👥</div>
          <h3>Personnel Database Empty</h3>
          <p>Click "+ Add Employee" to insert your first structural record.</p>
        </div>
      ) : actualViewMode === 'tree' ? (
        <EmployeeTree
          employees={filteredEmployees}
          user={user}
          onEdit={handleOpenEdit}
          onView={handleOpenView}
          onDelete={handleDelete}
          onToggleStatus={handleToggleStatus}
          permissions={permissions}
          availableHubs={hubs}
          onUpdateHub={updateEmployeeHub}
          selectedIds={ui.selectedIds}
          onSelect={ui.handleSelectIndividual}
        />
      ) : (
        <div className="employees-container">
          {/* ACTIVE SECTION */}
          <div className="status-section">
            <h4 className="section-title">Active Team ({activeEmps.length})</h4>
            {activeEmps.length === 0 ? (
              <p className="empty-sub-state">No active employees found matching filters.</p>
            ) : (
              <div className="grouped-employee-sections">
                {Object.values(groupedActiveEmps)
                  .sort((a, b) => groupBy === 'role' ? b.overrideKey.localeCompare(a.overrideKey) : a.overrideKey.localeCompare(b.overrideKey))
                  .map(({ groupName, emps: empsInGroup }) => (
                    <div key={groupName} className="role-group-section">
                      <h5 className="role-group-header">
                        <span>
                          {groupName} <span className="role-count">({empsInGroup.length})</span>
                        </span>
                        <button
                          className="halo-button role-select-btn"
                          onClick={() => ui.handleSelectAll(empsInGroup)}
                        >
                          {empsInGroup.every(id => ui.selectedIds.includes(id.id)) ? `Deselect ${groupBy === 'role' ? 'Role' : 'Hub'}` : `Select ${groupBy === 'role' ? 'Role' : 'Hub'}`}
                        </button>
                      </h5>
                      <div className={actualViewMode === 'grid' ? 'employee-grid' : 'responsive-table-wrapper employee-list'}>
                        {empsInGroup.map(emp => (
                          actualViewMode === 'grid' ? (
                            <EmployeeCard
                              key={emp.id}
                              emp={emp}
                              statusMap={statusMap}
                              onEdit={handleOpenEdit}
                              onView={handleOpenView}
                              onUpload={handleOpenUpload}
                              onDelete={handleDelete}
                              onToggleStatus={handleToggleStatus}
                              permissions={rowPermissions}
                              availableHubs={hubs}
                              isSelected={ui.selectedIds.includes(emp.id)}
                              onSelect={ui.handleSelectIndividual}
                              remarks={(tasks || []).filter(t => {
                                const isRemark = t.verticalId === 'EMPLOYEES' || t.verticalId === 'employee_tasks' || t.verticalId === verticals.EMPLOYEES?.id;
                                if (!isRemark) return false;
                                const assigned = Array.isArray(t.assigned_to) ? t.assigned_to : (t.assigned_to ? [t.assigned_to] : []);
                                return assigned.includes(emp.id) || (emp.badge_id && assigned.includes(emp.badge_id));
                              })}
                            />
                          ) : (
                            <EmployeeListRow
                              key={emp.id}
                              emp={emp}
                              statusMap={statusMap}
                              onEdit={handleOpenEdit}
                              onView={handleOpenView}
                              onUpload={handleOpenUpload}
                              onDelete={handleDelete}
                              onToggleStatus={handleToggleStatus}
                              permissions={rowPermissions}
                              availableHubs={hubs}
                              onUpdateHub={updateEmployeeHub}
                              isSelected={ui.selectedIds.includes(emp.id)}
                              onSelect={ui.handleSelectIndividual}
                              isRowExpanded={ui.expandedId === emp.id}
                              onToggleRowExpand={() => ui.setExpandedId(ui.expandedId === emp.id ? null : emp.id)}
                              remarks={(tasks || []).filter(t => {
                                const isRemark = t.verticalId === 'EMPLOYEES' || t.verticalId === 'employee_tasks' || t.verticalId === verticals.EMPLOYEES?.id;
                                if (!isRemark) return false;
                                const assigned = Array.isArray(t.assigned_to) ? t.assigned_to : (t.assigned_to ? [t.assigned_to] : []);
                                return assigned.includes(emp.id) || (emp.badge_id && assigned.includes(emp.badge_id));
                              })}
                            />
                          )
                        ))}
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {/* NON-ACTIVE DEFAULT-VISIBLE STATUSES (e.g., On Hold) */}
          {otherVisibleEmps.length > 0 && (
            <div className="status-section">
              <div className="section-header-row">
                <h4 className="section-title">On Hold / Paused ({otherVisibleEmps.length})</h4>
                <div className="section-divider"></div>
              </div>
              <div className={actualViewMode === 'grid' ? 'employee-grid' : 'responsive-table-wrapper employee-list'}>
                {otherVisibleEmps.map(emp => (
                  actualViewMode === 'grid' ? (
                    <EmployeeCard
                      key={emp.id}
                      emp={emp}
                      statusMap={statusMap}
                      onEdit={handleOpenEdit}
                      onView={handleOpenView}
                      onUpload={handleOpenUpload}
                      onDelete={handleDelete}
                      onToggleStatus={handleToggleStatus}
                      permissions={rowPermissions}
                      availableHubs={hubs}
                      onUpdateHub={updateEmployeeHub}
                      isSelected={ui.selectedIds.includes(emp.id)}
                      onSelect={ui.handleSelectIndividual}
                      remarks={(tasks || []).filter(t => {
                        const isRemark = t.verticalId === 'EMPLOYEES' || t.verticalId === 'employee_tasks' || t.verticalId === verticals.EMPLOYEES?.id;
                        if (!isRemark) return false;
                        const assigned = Array.isArray(t.assigned_to) ? t.assigned_to : (t.assigned_to ? [t.assigned_to] : []);
                        return assigned.includes(emp.id) || (emp.badge_id && assigned.includes(emp.badge_id));
                      })}
                    />
                  ) : (
                    <EmployeeListRow
                      key={emp.id}
                      emp={emp}
                      statusMap={statusMap}
                      onEdit={handleOpenEdit}
                      onView={handleOpenView}
                      onUpload={handleOpenUpload}
                      onDelete={handleDelete}
                      onToggleStatus={handleToggleStatus}
                      permissions={rowPermissions}
                      availableHubs={hubs}
                      onUpdateHub={updateEmployeeHub}
                      isSelected={ui.selectedIds.includes(emp.id)}
                      onSelect={ui.handleSelectIndividual}
                      isRowExpanded={ui.expandedId === emp.id}
                      onToggleRowExpand={() => ui.setExpandedId(ui.expandedId === emp.id ? null : emp.id)}
                      remarks={(tasks || []).filter(t => {
                        const isRemark = t.verticalId === 'EMPLOYEES' || t.verticalId === 'employee_tasks' || t.verticalId === verticals.EMPLOYEES?.id;
                        if (!isRemark) return false;
                        const assigned = Array.isArray(t.assigned_to) ? t.assigned_to : (t.assigned_to ? [t.assigned_to] : []);
                        return assigned.includes(emp.id) || (emp.badge_id && assigned.includes(emp.badge_id));
                      })}
                    />
                  )
                ))}
              </div>
            </div>
          )}

          {/* INACTIVE SECTION */}
          {ui.showInactive && (
            <div className="status-section inactive-section">
              <div className="section-header-row">
                <h4 className="section-title inactive-title">Inactive / History ({inactiveEmps.length})</h4>
                <div className="section-divider"></div>
              </div>

              {inactiveEmps.length === 0 ? (
                <p className="empty-sub-state faded">No inactive records.</p>
              ) : (
                <div className={actualViewMode === 'grid' ? 'employee-grid' : 'responsive-table-wrapper employee-list'}>
                  {inactiveEmps.map(emp => (
                    actualViewMode === 'grid' ? (
                      <EmployeeCard
                        key={emp.id}
                        emp={emp}
                        statusMap={statusMap}
                        onEdit={handleOpenEdit}
                        onView={handleOpenView}
                        onUpload={handleOpenUpload}
                        onDelete={handleDelete}
                        onToggleStatus={handleToggleStatus}
                        permissions={rowPermissions}
                        availableHubs={hubs}
                        onUpdateHub={updateEmployeeHub}
                        remarks={(tasks || []).filter(t => {
                          const isRemark = t.verticalId === 'EMPLOYEES' || t.verticalId === 'employee_tasks' || t.verticalId === verticals.EMPLOYEES?.id;
                          if (!isRemark) return false;
                          const assigned = Array.isArray(t.assigned_to) ? t.assigned_to : (t.assigned_to ? [t.assigned_to] : []);
                          return assigned.includes(emp.id) || (emp.badge_id && assigned.includes(emp.badge_id));
                        })}
                      />
                    ) : (
                      <EmployeeListRow
                        key={emp.id}
                        emp={emp}
                        statusMap={statusMap}
                        onEdit={handleOpenEdit}
                        onView={handleOpenView}
                        onUpload={handleOpenUpload}
                        onDelete={handleDelete}
                        onToggleStatus={handleToggleStatus}
                        permissions={rowPermissions}
                        availableHubs={hubs}
                        onUpdateHub={updateEmployeeHub}
                         isSelected={ui.selectedIds.includes(emp.id)}
                         onSelect={ui.handleSelectIndividual}
                         isRowExpanded={ui.expandedId === emp.id}
                         onToggleRowExpand={() => ui.setExpandedId(ui.expandedId === emp.id ? null : emp.id)}
                         remarks={(tasks || []).filter(t => {
                           const isRemark = t.verticalId === 'EMPLOYEES' || t.verticalId === 'employee_tasks' || t.verticalId === verticals.EMPLOYEES?.id;
                           if (!isRemark) return false;
                           const assigned = Array.isArray(t.assigned_to) ? t.assigned_to : (t.assigned_to ? [t.assigned_to] : []);
                           return assigned.includes(emp.id) || (emp.badge_id && assigned.includes(emp.badge_id));
                         })}
                       />
                    )
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Floating Bulk Action Bar (disabled while BULK_UPDATE_ENABLED is false) */}
      {BULK_UPDATE_ENABLED && (
      <div className={`bulk-action-bar ${ui.selectedIds.length === 0 ? 'bulk-hidden' : ''} ${!ui.isTrayVisible ? 'tray-hidden' : ''}`}>
        <div className="bulk-info">
          {ui.selectedIds.length} Selected
        </div>
        <div className="bulk-actions">
          <button className="halo-button bulk-btn" onClick={() => setIsBulkUpdateModalOpen(true)} title="Bulk Update">
            <IconEdit size={18} />
            <span className="bulk-btn-text">Update</span>
          </button>
          <button className="halo-button secondary bulk-btn" onClick={ui.clearSelection} title="Cancel Selection">
            <IconX size={18} />
            <span className="bulk-btn-text">Cancel</span>
          </button>
        </div>
      </div>
      )}

      <TaskModal
        isOpen={ui.isAddModalOpen}
        onClose={ui.closeModal}
        title={ui.isViewOnly ? "View Employee Record" : (ui.editingItem ? "Edit Employee Record" : "Add New Employee Record")}
        className="large-modal"
      >
        <EmployeeForm
          initialPage={initialFormPage}
          onSubmit={handleSave}
          onCancel={ui.closeModal}
          // Contributors (create-only on Employees List) may upload documents but must not edit profile tabs
          isViewOnly={ui.isViewOnly || (!!ui.editingItem && !canUpdateEmployeesEffective)}
          requiresBankApproval={user?.roleId !== 'master_admin' && !!ui.editingItem}
          allowDocumentUpload={!!(canCreateEmployeesEffective || canUpdateEmployeesEffective)}
          // Refresh the list silently so the DEC NA badge reflects uploads/deletes immediately
          onDocumentsChange={() => fetchEmployees(false)}
          onPhotoRequestSubmitted={() => { if (fetchTasks) fetchTasks(false); }}
          disableBankDetails={!permissions?.canUpdate && !!ui.editingItem}
          user={user}
          initialData={ui.editingItem ? {
            id: ui.editingItem.id,
            name: ui.editingItem.full_name,
            contactNumber: ui.editingItem.phone,
            emailId: ui.editingItem.email,
            gender: ui.editingItem.gender,
            dob: ui.editingItem.dob ? ui.editingItem.dob.split('T')[0] : '',
            doj: ui.editingItem.hire_date ? ui.editingItem.hire_date.split('T')[0] : '',
            hub_id: ui.editingItem.hub_id || 'ALL',
            role_id: ui.editingItem.role_id,
            department_id: ui.editingItem.department_id,
            accountNumber: ui.editingItem.account_number,
            ifscCode: ui.editingItem.ifsc_code,
            accountName: ui.editingItem.account_name,
            panNumber: ui.editingItem.pan_number,
            emp_code: ui.editingItem.emp_code,
            badge_id: ui.editingItem.badge_id,
            manager_id: ui.editingItem.manager_id,
            attendance_exempt: Boolean(ui.editingItem.attendance_exempt),
            avatar_url: ui.editingItem.avatar_url || ''
          } : {}}
          loading={ui.isSaving}
        />
      </TaskModal>

      <ConflictModal
        isOpen={!!pendingConflict}
        onClose={() => setPendingConflict(null)}
        title="Potential Duplicate Detected"
        description="We found a similar employee record in the database. Are you sure you want to create a new entry or update the existing one?"
        conflicts={pendingConflict ? [pendingConflict.existingRecord] : []}
        strategy="REPLACE_ALL_OR_SELECT"
        entityName="Employees"
        onResolve={() => {
          const data = pendingConflict.formData;
          setPendingConflict(null);
          handleSave(data, true); // Force save
        }}
        renderConflictTile={(emp) => (
          <div className="conflict-emp-tile">
            <h5 className="u-text-brand-green u-m-0 u-mb-4">{emp.full_name}</h5>
            <p className="u-text-sm u-opacity-70">{emp.email || 'No Email'}</p>
            <p className="u-text-sm u-opacity-70">{emp.phone || 'No Phone'}</p>
          </div>
        )}
      />

      <TaskModal
        isOpen={isBulkUpdateModalOpen}
        onClose={() => setIsBulkUpdateModalOpen(false)}
        title="Bulk Update Employees"
      >
        <EmployeeBulkUpdateModal
          selectedCount={ui.selectedIds.length}
          onUpdate={handleBulkUpdate}
          loading={isBulkUpdating}
        />
      </TaskModal>

      <EmployeeStatusChangeModal
        isOpen={Boolean(statusModalEmployee)}
        employee={statusModalEmployee}
        statuses={statuses}
        statusMap={statusMap}
        isMasterAdmin={user?.roleId === 'master_admin'}
        submitting={isStatusSubmitting}
        onClose={() => !isStatusSubmitting && setStatusModalEmployee(null)}
        onConfirm={handleConfirmStatusChange}
      />
    </div>
  );
};

export default EmployeeManagement;
;
