import React from 'react';
import './EmployeeRoleManagement.css';
import LookupCrudBoard from '../../components/workspaces/LookupCrudBoard';
import EmployeeRoleCSVDownload from './EmployeeRoleCSVDownload';
import EmployeeRoleCSVImport from './EmployeeRoleCSVImport';

const ROLE_FIELDS = [
  {
    name: 'name',
    label: 'Role Name',
    placeholder: 'e.g. Senior Developer, Marketing Associate',
    required: true,
  },
  {
    name: 'role_code',
    label: 'Role Code',
    placeholder: 'e.g. SR-DEV, MKT-ASC',
  },
  {
    name: 'seniority_level',
    label: 'Seniority Level',
    type: 'number',
    min: 1,
    max: 10,
    defaultValue: 1,
    placeholder: '1-10 (1=lowest, 10=highest)',
    required: true,
    parse: (val) => (val === '' ? '' : parseInt(val, 10)),
  },
  {
    name: 'description',
    label: 'Description',
    type: 'textarea',
    placeholder: 'What are the key responsibilities of this role?',
    rows: 4,
  },
];

const ROLE_EXTRA_COLUMNS = [
  {
    header: 'Seniority',
    render: (role) => (
      <span className="seniority-tag">Level {role.seniority_level || 1}</span>
    ),
  },
];

const EmployeeRoleManagement = ({ permissions = {}, setActiveVertical, onShowBottomNav }) => (
  <LookupCrudBoard
    table="employee_roles"
    title="Employee Role Management"
    description="Define and manage specific job roles for the employee vertical."
    entitySingular="Role"
    entityPlural="Roles"
    recordType="Roles"
    searchPlaceholder="Filter roles… (name, code)"
    codeField="role_code"
    emptyStateText="No roles found. Create your first employee role to get started!"
    fields={ROLE_FIELDS}
    extraColumns={ROLE_EXTRA_COLUMNS}
    renderCardBadges={(role) => (
      <span className="seniority-tag">Level {role.seniority_level || 1}</span>
    )}
    renderDataOperations={({ records, refresh, permissions: perms }) => (
      <>
        <EmployeeRoleCSVDownload className="master-action-btn" data={records} label="Export Roles" />
        <EmployeeRoleCSVDownload className="master-action-btn" isTemplate label="Download Template" />
        {perms.canCreate && (
          <EmployeeRoleCSVImport className="master-action-btn" label="Import Roles" onImportComplete={refresh} />
        )}
      </>
    )}
    containerClassName="employee-roles-view"
    permissions={permissions}
    setActiveVertical={setActiveVertical}
    onShowBottomNav={onShowBottomNav}
  />
);

export default EmployeeRoleManagement;
