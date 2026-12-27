import React from 'react';
import LookupCSVDownload from './LookupCSVDownload';
import LookupCSVImport from './LookupCSVImport';

/**
 * LookupCSVActions
 *
 * Reusable Export / Download Template / Import action group for lookup-based
 * management boards (Departments, Employee Roles, Hub Functions).
 * Accepts exact LookupCSVDownload & LookupCSVImport prop configs so boards
 * don't need separate 30-line wrapper files.
 */
const LookupCSVActions = ({
  downloadProps,
  importProps,
  records = [],
  onImportComplete,
  canCreate = false,
  exportLabel = 'Export',
  importLabel = 'Import',
  exportFilename,
  className = 'master-action-btn',
  downloadClassName,
}) => {
  const dlClass = downloadClassName || className;

  return (
    <>
      <LookupCSVDownload
        {...downloadProps}
        className={dlClass}
        data={records}
        label={exportLabel}
        filename={exportFilename || downloadProps.filename}
      />
      <LookupCSVDownload
        {...downloadProps}
        className={dlClass}
        isTemplate
        label="Download Template"
      />
      {canCreate && (
        <LookupCSVImport
          {...importProps}
          className={className}
          label={importLabel}
          onImportComplete={onImportComplete}
        />
      )}
    </>
  );
};

export default LookupCSVActions;
