import React from 'react';
import './HubFunctionManagement.css';
import LookupCrudBoard from '../../components/workspaces/LookupCrudBoard';
import LookupCSVActions from '../../components/ui/LookupCSVActions';

const FUNCTION_CSV_DOWNLOAD = {
  format: 'csv',
  headers: ['name', 'function_code', 'description'],
  templateRows: [
    { name: 'Maintenance', function_code: 'MNT', description: 'Regular upkeep of charging station hardware and site.' },
    { name: 'Cleaning', function_code: 'CLN', description: 'Routine cleaning of the charging bay and station surfaces.' },
    { name: 'Inspection', function_code: 'INSP', description: 'Technician site visit to verify station safety and compliance.' },
  ],
  filename: 'hub_functions_template.csv',
};

const FUNCTION_CSV_IMPORT = {
  table: 'hub_functions',
  select: 'id, name',
  entityName: 'Functions',
  entityPluralLower: 'functional categories',
  nameColumn: 'name',
  requiredFields: ['name'],
  matchStrategy: 'name-only',
  onConflict: 'name',
  mapRowToRecord: (row, { timestamp }) => ({
    name: row.name,
    function_code: row.function_code || null,
    description: row.description || null,
    updated_at: timestamp,
  }),
};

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
      <LookupCSVActions
        downloadProps={FUNCTION_CSV_DOWNLOAD}
        importProps={FUNCTION_CSV_IMPORT}
        records={records}
        onImportComplete={refresh}
        canCreate={perms.canCreate}
        downloadClassName="halo-button master-action-btn"
        exportLabel="Export Functions"
        importLabel="Import Functions"
        exportFilename={`hub_functions_export_${new Date().toISOString().split('T')[0]}.csv`}
      />
    )}
    permissions={permissions}
    setActiveVertical={setActiveVertical}
    onShowBottomNav={onShowBottomNav}
  />
);

export default HubFunctionManagement;
