import React from 'react';
import LookupCSVDownload from '../../components/ui/LookupCSVDownload';

const HEADERS = ['Department Name', 'Code', 'Description'];
const TEMPLATE_ROWS = [
  {
    'Department Name': 'Engineering',
    Code: 'ENG',
    Description: 'Software development and infrastructure',
  },
];

const mapDepartmentRow = (dept) => ({
  'Department Name': dept.name,
  Code: dept.dept_code || '',
  Description: dept.description || '',
});

const DepartmentCSVDownload = ({ data = [], label, filename, isTemplate = false, className }) => (
  <LookupCSVDownload
    table="departments"
    select="name, dept_code, description"
    headers={HEADERS}
    worksheetName="Departments"
    templateRows={TEMPLATE_ROWS}
    mapRow={mapDepartmentRow}
    data={data}
    isTemplate={isTemplate}
    label={label}
    defaultExportLabel="Export Departments"
    filename={filename}
    templateFilename="department_template.xlsx"
    exportPrefix="departments"
    className={className}
  />
);

export default DepartmentCSVDownload;
