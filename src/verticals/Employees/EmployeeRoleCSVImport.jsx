import React from 'react';
import LookupCSVImport from '../../components/ui/LookupCSVImport';

const COMPARE_FIELDS = [
  { key: 'name', label: 'Role Name' },
  { key: 'role_code', label: 'Code' },
  { key: 'description', label: 'Description' },
  { key: 'seniority_level', label: 'Seniority' },
];

const mapRoleImportRow = (row, { existingMatch, timestamp }) => ({
  id: existingMatch?.id || (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)),
  name: (row['Role Name'] || row.name || '').trim(),
  role_code: (row.Code || row.role_code || '').toUpperCase().trim() || null,
  seniority_level: parseInt(row.Seniority, 10) || 1,
  description: row.Description || row.description || null,
  updated_at: timestamp,
});

const EmployeeRoleCSVImport = ({ onImportComplete, className, label = 'Import Roles' }) => (
  <LookupCSVImport
    table="employee_roles"
    select="id, name, role_code"
    entityName="Employee Roles"
    entityPluralLower="roles"
    nameColumn="Role Name"
    codeColumn="Code"
    codeField="role_code"
    requiredFields={['Role Name']}
    compareFields={COMPARE_FIELDS}
    mapRowToRecord={mapRoleImportRow}
    onImportComplete={onImportComplete}
    className={className}
    label={label}
  />
);

export default EmployeeRoleCSVImport;
