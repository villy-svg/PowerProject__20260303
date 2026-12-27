import React from 'react';
import './EmployeeRoleManagement.css';
import LookupCrudBoard from '../../components/workspaces/LookupCrudBoard';
import LookupCSVActions from '../../components/ui/LookupCSVActions';

const ROLE_CSV_DOWNLOAD = {
  table: 'employee_roles',
  select: 'name, role_code, seniority_level, description',
  headers: ['Role Name', 'Code', 'Seniority', 'Description'],
  worksheetName: 'Employee Roles',
  templateRows: [{ 'Role Name': 'Senior Developer', Code: 'SR-DEV', Seniority: 8, Description: 'Technical leadership and complex coding' }],
  mapRow: (r) => ({ 'Role Name': r.name, Code: r.role_code || '', Seniority: r.seniority_level || 1, Description: r.description || '' }),
  defaultExportLabel: 'Export Roles',
  templateFilename: 'role_template.xlsx',
  exportPrefix: 'roles',
};

const ROLE_CSV_IMPORT = {
  table: 'employee_roles',
  select: 'id, name, role_code',
  entityName: 'Employee Roles',
  entityPluralLower: 'roles',
  nameColumn: 'Role Name',
  codeColumn: 'Code',
  codeField: 'role_code',
  requiredFields: ['Role Name'],
  compareFields: [
    { key: 'name', label: 'Role Name' },
    { key: 'role_code', label: 'Code' },
    { key: 'description', label: 'Description' },
    { key: 'seniority_level', label: 'Seniority' },
  ],
  mapRowToRecord: (row, { existingMatch, timestamp }) => ({
    id: existingMatch?.id || (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)),
    name: (row['Role Name'] || row.name || '').trim(),
    role_code: (row.Code || row.role_code || '').toUpperCase().trim() || null,
    seniority_level: parseInt(row.Seniority, 10) || 1,
    description: row.Description || row.description || null,
    updated_at: timestamp,
  }),
};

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
      <LookupCSVActions
        downloadProps={ROLE_CSV_DOWNLOAD}
        importProps={ROLE_CSV_IMPORT}
        records={records}
        onImportComplete={refresh}
        canCreate={perms.canCreate}
        exportLabel="Export Roles"
        importLabel="Import Roles"
      />
    )}
    containerClassName="employee-roles-view"
    permissions={permissions}
    setActiveVertical={setActiveVertical}
    onShowBottomNav={onShowBottomNav}
  />
);

export default EmployeeRoleManagement;
