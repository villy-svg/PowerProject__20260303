import React from 'react';
import LookupCSVImport from '../../components/ui/LookupCSVImport';

const COMPARE_FIELDS = [
  { key: 'name', label: 'Department Name' },
  { key: 'dept_code', label: 'Code' },
  { key: 'description', label: 'Description' },
];

const mapDepartmentImportRow = (row, { existingMatch, timestamp }) => ({
  id: existingMatch?.id || (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)),
  name: (row['Department Name'] || row.name || '').trim(),
  dept_code: (row.Code || row.dept_code || '').toUpperCase().trim() || null,
  description: row.Description || row.description || null,
  updated_at: timestamp,
});

const DepartmentCSVImport = ({ onImportComplete, className, label = 'Import Departments' }) => (
  <LookupCSVImport
    table="departments"
    select="id, name, dept_code"
    entityName="Departments"
    entityPluralLower="departments"
    nameColumn="Department Name"
    codeColumn="Code"
    codeField="dept_code"
    requiredFields={['Department Name']}
    compareFields={COMPARE_FIELDS}
    mapRowToRecord={mapDepartmentImportRow}
    onImportComplete={onImportComplete}
    className={className}
    label={label}
  />
);

export default DepartmentCSVImport;
