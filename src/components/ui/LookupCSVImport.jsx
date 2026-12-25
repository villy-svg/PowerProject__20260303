import React, { useState } from 'react';
import CSVImportButton from './CSVImportButton';
import { lookupCrudService } from '../../services/core/lookupCrudService';
import { normalizeValue, calculateSimilarity } from '../../utils/matchingAlgorithms';

/**
 * LookupCSVImport — Shared CSV/XLSX import wrapper for simple lookup tables
 * (Employee Roles, Departments, Hub Functions).
 */
const LookupCSVImport = ({
  table,
  select = 'id, name',
  entityName,
  entityPluralLower,
  nameColumn = 'name',
  codeColumn,
  codeField,
  requiredFields,
  compareFields,
  matchStrategy = 'code-and-name',
  onConflict = 'id',
  mapRowToRecord,
  onImportComplete,
  className,
  label = 'Import',
}) => {
  const [importing, setImporting] = useState(false);
  const [existingRecords, setExistingRecords] = useState(null);

  const getRowName = (row) => String(row[nameColumn] || row.name || '').trim();
  const getRowCode = (row) =>
    codeColumn || codeField
      ? String((codeColumn ? row[codeColumn] : '') || (codeField ? row[codeField] : '') || '')
          .toUpperCase()
          .trim()
      : '';

  const loadContext = async () => {
    if (existingRecords) return existingRecords;
    const rows = await lookupCrudService.list(table, { select, orderBy: null });
    setExistingRecords(rows);
    return rows;
  };

  const handleFocus = async () => {
    if (existingRecords) return;
    setImporting(true);
    try {
      await loadContext();
    } catch (err) {
      console.error(`LookupCSVImport (${table}) focus error:`, err);
    } finally {
      setImporting(false);
    }
  };

  const isHardMatch = (row, existing) => {
    if (!codeField) return false;
    const rowCode = getRowCode(row);
    const extCode = String(existing[codeField] || '').toUpperCase().trim();
    return Boolean(rowCode && extCode && rowCode === extCode);
  };

  const isSoftMatch = (row, existing) => {
    const rowName = normalizeValue(getRowName(row));
    const extName = normalizeValue(existing.name);
    return calculateSimilarity(rowName, extName) > 0.92;
  };

  const getConflictKey = (row) => {
    if (matchStrategy === 'name-only') {
      return getRowName(row).toLowerCase();
    }
    const name = normalizeValue(getRowName(row));
    const code = normalizeValue(getRowCode(row));
    const key = `${name}|${code}`;
    return key === '|' ? 'new-row' : key;
  };

  const findConflict =
    matchStrategy === 'code-and-name'
      ? (row, existingData) => {
          const hard = existingData.find((e) => isHardMatch(row, e));
          if (hard) return { existingRecord: hard, matchMode: 'hard' };
          const soft = existingData.find((e) => isSoftMatch(row, e));
          if (soft) return { existingRecord: soft, matchMode: 'soft' };
          return null;
        }
      : undefined;

  const renderConflictTile = (conflict) => {
    const rowName = getRowName(conflict.csvRow);
    if (matchStrategy === 'name-only') {
      return (
        <div className="tile-content">
          <h5 className="u-m-0 u-mb-4 u-fw-800 u-text-brand-green">{rowName}</h5>
          <div className="u-text-sm u-opacity-70 u-lh-1-4">
            <strong>New Desc:</strong> {conflict.csvRow.description || 'N/A'}
            <br />
            <em className="u-text-0-7rem">Will overwrite existing entry</em>
          </div>
        </div>
      );
    }

    return (
      <div className="tile-content">
        <div className="u-flex-between u-mb-4">
          <h5 className="u-m-0 u-fw-600 u-text-brand-green">{rowName}</h5>
          {conflict.matchMode === 'hard' && (
            <span className="csv-error-badge">Code Match</span>
          )}
        </div>
        <p className="u-text-sm-75 u-opacity-70 u-m-0">
          Code: {getRowCode(conflict.csvRow) || 'None'}
        </p>
      </div>
    );
  };

  const handleDataParsed = async (rows) => {
    setImporting(true);
    try {
      const existing = matchStrategy === 'code-and-name' ? await loadContext() : [];
      const timestamp = new Date().toISOString();

      const recordsToUpsert = rows
        .filter((row) => getRowName(row))
        .map((row) => {
          let existingMatch = null;
          if (matchStrategy === 'code-and-name') {
            const matches = existing.filter((e) => isHardMatch(row, e) || isSoftMatch(row, e));
            existingMatch = matches.find((e) => isHardMatch(row, e)) || matches[0] || null;
          }
          return mapRowToRecord(row, { existingMatch, timestamp });
        });

      if (recordsToUpsert.length === 0) {
        throw new Error(`No valid ${entityPluralLower || entityName.toLowerCase()} records found.`);
      }

      await lookupCrudService.upsert(table, recordsToUpsert, { onConflict });

      alert(`Successfully processed ${recordsToUpsert.length} ${entityPluralLower || entityName.toLowerCase()}.`);
      setExistingRecords(null);
      if (onImportComplete) onImportComplete();
    } catch (err) {
      console.error(`LookupCSVImport (${table}): Finalize Error:`, err);
      alert(`Import failed: ${err.message || String(err)}`);
    } finally {
      setImporting(false);
    }
  };

  return (
    <CSVImportButton
      label={importing ? 'Importing...' : label}
      onDataParsed={handleDataParsed}
      requiredFields={requiredFields || [nameColumn]}
      getConflictKey={getConflictKey}
      findConflict={findConflict}
      existingData={existingRecords}
      renderConflictTile={renderConflictTile}
      entityName={entityName}
      className={className}
      disabled={importing}
      compareFields={compareFields}
      onFocus={handleFocus}
    />
  );
};

export default LookupCSVImport;
