import React from 'react';
import CSVDownloadButton from './CSVDownloadButton';
import { lookupCrudService } from '../../services/core/lookupCrudService';

/**
 * LookupCSVDownload — Shared export/template wrapper for simple lookup tables
 * (Employee Roles, Departments, Hub Functions).
 */
const LookupCSVDownload = ({
  table,
  select = '*',
  headers = [],
  worksheetName,
  templateRows = [],
  mapRow,
  data = [],
  isTemplate = false,
  label,
  defaultExportLabel = 'Export',
  filename,
  templateFilename,
  exportPrefix = 'export',
  format = 'xlsx',
  className,
}) => {
  const finalLabel = label || (isTemplate ? 'Download Template' : defaultExportLabel);
  const dateStamp = new Date().toISOString().split('T')[0];
  const resolvedFilename =
    filename ||
    (isTemplate
      ? templateFilename || `${exportPrefix}_template.${format}`
      : `${exportPrefix}_export_${dateStamp}.${format}`);

  if (format === 'csv' && !mapRow) {
    return (
      <CSVDownloadButton
        filename={resolvedFilename}
        headers={headers}
        sampleRows={data?.length ? data : templateRows}
        label={finalLabel}
        className={className}
      />
    );
  }

  const handleDownload = async () => {
    if (isTemplate) return templateRows;

    let exportData = data;
    if (!exportData || exportData.length === 0) {
      try {
        exportData = await lookupCrudService.list(table, { select, orderBy: 'name' });
      } catch (err) {
        console.error(`Export fetch error (${table}):`, err);
        return [];
      }
    }

    return mapRow ? exportData.map(mapRow) : exportData;
  };

  return (
    <CSVDownloadButton
      label={finalLabel}
      format={format}
      worksheetName={worksheetName}
      headers={headers}
      filename={resolvedFilename}
      onDownload={handleDownload}
      className={className}
    />
  );
};

export default LookupCSVDownload;
