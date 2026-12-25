import React from 'react';
import LookupCSVDownload from '../../components/ui/LookupCSVDownload';

const HEADERS = ['name', 'function_code', 'description'];
const SAMPLE_ROWS = [
  { name: 'Maintenance', function_code: 'MNT', description: 'Regular upkeep of charging station hardware and site.' },
  { name: 'Cleaning', function_code: 'CLN', description: 'Routine cleaning of the charging bay and station surfaces.' },
  { name: 'Inspection', function_code: 'INSP', description: 'Technician site visit to verify station safety and compliance.' },
];

const FunctionCSVDownload = ({
  className,
  data,
  label = 'Download CSV Template',
  filename = 'hub_functions_template.csv',
}) => (
  <LookupCSVDownload
    format="csv"
    headers={HEADERS}
    templateRows={SAMPLE_ROWS}
    data={data}
    label={label}
    filename={filename}
    className={className}
  />
);

export default FunctionCSVDownload;
