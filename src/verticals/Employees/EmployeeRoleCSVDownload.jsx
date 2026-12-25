import React from 'react';
import LookupCSVDownload from '../../components/ui/LookupCSVDownload';

const HEADERS = ['Role Name', 'Code', 'Seniority', 'Description'];
const TEMPLATE_ROWS = [
  {
    'Role Name': 'Senior Developer',
    Code: 'SR-DEV',
    Seniority: 8,
    Description: 'Technical leadership and complex coding',
  },
];

const mapRoleRow = (role) => ({
  'Role Name': role.name,
  Code: role.role_code || '',
  Seniority: role.seniority_level || 1,
  Description: role.description || '',
});

const EmployeeRoleCSVDownload = ({ data = [], label, filename, isTemplate = false, className }) => (
  <LookupCSVDownload
    table="employee_roles"
    select="name, role_code, seniority_level, description"
    headers={HEADERS}
    worksheetName="Employee Roles"
    templateRows={TEMPLATE_ROWS}
    mapRow={mapRoleRow}
    data={data}
    isTemplate={isTemplate}
    label={label}
    defaultExportLabel="Export Roles"
    filename={filename}
    templateFilename="role_template.xlsx"
    exportPrefix="roles"
    className={className}
  />
);

export default EmployeeRoleCSVDownload;
