import React from 'react';
import LookupCSVImport from '../../components/ui/LookupCSVImport';

const mapFunctionImportRow = (row, { timestamp }) => ({
  name: row.name,
  function_code: row.function_code || null,
  description: row.description || null,
  updated_at: timestamp,
});

const FunctionCSVImport = ({ onImportComplete, className, label = 'Import CSV' }) => (
  <LookupCSVImport
    table="hub_functions"
    select="id, name"
    entityName="Functions"
    entityPluralLower="functional categories"
    nameColumn="name"
    requiredFields={['name']}
    matchStrategy="name-only"
    onConflict="name"
    mapRowToRecord={mapFunctionImportRow}
    onImportComplete={onImportComplete}
    className={className}
    label={label}
  />
);

export default FunctionCSVImport;
