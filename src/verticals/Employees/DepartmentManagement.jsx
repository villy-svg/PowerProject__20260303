import React from 'react';
import LookupCrudBoard from '../../components/workspaces/LookupCrudBoard';
import DepartmentCSVDownload from './DepartmentCSVDownload';
import DepartmentCSVImport from './DepartmentCSVImport';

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
      <>
        <DepartmentCSVDownload className="master-action-btn" data={records} label="Export Departments" />
        <DepartmentCSVDownload className="master-action-btn" isTemplate label="Download Template" />
        {perms.canCreate && (
          <DepartmentCSVImport className="master-action-btn" label="Import Departments" onImportComplete={refresh} />
        )}
      </>
    )}
    permissions={permissions}
    setActiveVertical={setActiveVertical}
    onShowBottomNav={onShowBottomNav}
  />
);

export default DepartmentManagement;
