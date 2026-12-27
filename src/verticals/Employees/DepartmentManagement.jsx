import React from 'react';
import LookupCrudBoard from '../../components/workspaces/LookupCrudBoard';
import LookupCSVActions from '../../components/ui/LookupCSVActions';

const DEPARTMENT_FIELDS = [
  {
    name: 'name',
    label: 'Department Name',
    placeholder: 'e.g. Engineering, Marketing, Operations',
    required: true,
  },
  {
    name: 'dept_code',
    label: 'Department Code',
    placeholder: 'e.g. ENG, MKT, OPS',
  },
  {
    name: 'description',
    label: 'Description',
    type: 'textarea',
    placeholder: 'What is this department responsible for?',
    rows: 4,
  },
];

const DEPT_CSV_DOWNLOAD = {
  table: 'departments',
  select: 'name, dept_code, description',
  headers: ['Department Name', 'Code', 'Description'],
  worksheetName: 'Departments',
  templateRows: [{ 'Department Name': 'Engineering', Code: 'ENG', Description: 'Software development and infrastructure' }],
  mapRow: (d) => ({ 'Department Name': d.name, Code: d.dept_code || '', Description: d.description || '' }),
  defaultExportLabel: 'Export Departments',
  templateFilename: 'department_template.xlsx',
  exportPrefix: 'departments',
};

const DEPT_CSV_IMPORT = {
  table: 'departments',
  select: 'id, name, dept_code',
  entityName: 'Departments',
  entityPluralLower: 'departments',
  nameColumn: 'Department Name',
  codeColumn: 'Code',
  codeField: 'dept_code',
  requiredFields: ['Department Name'],
  compareFields: [
    { key: 'name', label: 'Department Name' },
    { key: 'dept_code', label: 'Code' },
    { key: 'description', label: 'Description' },
  ],
  mapRowToRecord: (row, { existingMatch, timestamp }) => ({
    id: existingMatch?.id || (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)),
    name: (row['Department Name'] || row.name || '').trim(),
    dept_code: (row.Code || row.dept_code || '').toUpperCase().trim() || null,
    description: row.Description || row.description || null,
    updated_at: timestamp,
  }),
};

const DepartmentManagement = ({ permissions = {}, setActiveVertical, onShowBottomNav }) => (
  <LookupCrudBoard
    table="departments"
    title="Department Management"
    description="Define and manage organization departments for employee tracking."
    entitySingular="Department"
    entityPlural="Departments"
    recordType="Departments"
    searchPlaceholder="Filter departments… (name, code)"
    codeField="dept_code"
    fields={DEPARTMENT_FIELDS}
    renderDataOperations={({ records, refresh, permissions: perms }) => (
      <LookupCSVActions
        downloadProps={DEPT_CSV_DOWNLOAD}
        importProps={DEPT_CSV_IMPORT}
        records={records}
        onImportComplete={refresh}
        canCreate={perms.canCreate}
        exportLabel="Export Departments"
        importLabel="Import Departments"
      />
    )}
    permissions={permissions}
    setActiveVertical={setActiveVertical}
    onShowBottomNav={onShowBottomNav}
  />
);

export default DepartmentManagement;
