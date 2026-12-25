import React from 'react';
import './HubFunctionManagement.css';
import LookupCrudBoard from '../../components/workspaces/LookupCrudBoard';
import FunctionCSVDownload from './FunctionCSVDownload';
import FunctionCSVImport from './FunctionCSVImport';

const FUNCTION_FIELDS = [
  {
    name: 'name',
    label: 'Function Name',
    placeholder: 'e.g. Maintenance, Inspection, Cleaning',
    required: true,
  },
  {
    name: 'function_code',
    label: 'Function Code (Short ID)',
    placeholder: 'e.g. MNT, CLN, INSP',
  },
  {
    name: 'description',
    label: 'Description',
    type: 'textarea',
    placeholder: 'What does this function involve?',
    rows: 4,
  },
];

const HubFunctionManagement = ({ permissions = {}, setActiveVertical, onShowBottomNav }) => (
  <LookupCrudBoard
    table="hub_functions"
    title="Hub Function Management"
    description="Define and manage functional categories for charging hub tasks."
    entitySingular="Function"
    entityPlural="Functions"
    recordType="Functions"
    searchPlaceholder="Filter hub functions… (name, code)"
    codeField="function_code"
    codeEmptyLabel="—"
    emptyDescription="No description provided."
    emptyStateText="No functional categories found. Create your first function to get started!"
    deleteConfirmText="Are you sure you want to delete this functional category?"
    modalTitles={{ create: 'Create New Function', edit: 'Edit Hub Function' }}
    fields={FUNCTION_FIELDS}
    headerProps={{ hideMenuClose: true }}
    renderDataOperations={({ records, refresh, permissions: perms }) => (
      <>
        <FunctionCSVDownload
          className="halo-button master-action-btn"
          data={records}
          label="Export Functions"
          filename={`hub_functions_export_${new Date().toISOString().split('T')[0]}.csv`}
        />
        <FunctionCSVDownload className="halo-button master-action-btn" label="Download Template" />
        {perms.canCreate && (
          <FunctionCSVImport className="master-action-btn" label="Import Functions" onImportComplete={refresh} />
        )}
      </>
    )}
    permissions={permissions}
    setActiveVertical={setActiveVertical}
    onShowBottomNav={onShowBottomNav}
  />
);

export default HubFunctionManagement;
