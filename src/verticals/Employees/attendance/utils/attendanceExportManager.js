// Module-level background export store so Attendance `.xlsx` exports survive route/board switches.

import { useSyncExternalStore } from 'react';
import { fetchAttendanceGeoForDateRange } from '../../../../services/employees/attendanceService';
import { exportAttendanceBoardToXlsx, triggerXlsxBlobDownload } from './attendanceExportUtils';

const IDLE = { status: 'idle', stage: '', filename: '', largeDistanceCount: 0, error: null, buffer: null };
let state = { ...IDLE };
const listeners = new Set();

const update = (patch) => {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
};

export const useAttendanceExportJob = () =>
  useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    () => state,
    () => state
  );

export async function startAttendanceExport({
  employees, dateRange, getCellData, hubMap, startDate, endDate, hubLabel = '', employeeName = '',
}) {
  if (state.status === 'running') return;
  if (!Array.isArray(employees) || employees.length === 0) {
    update({ status: 'error', stage: '', error: 'No employees available to export.', buffer: null });
    return;
  }
  if (!Array.isArray(dateRange) || dateRange.length === 0) {
    update({ status: 'error', stage: '', error: 'No dates selected to export.', buffer: null });
    return;
  }

  update({ ...IDLE, status: 'running', stage: 'Fetching location & distance data…' });

  try {
    const employeeIds = employees.map((e) => e.id).filter(Boolean);
    const { data: geoRecordsMap, error: geoError } = await fetchAttendanceGeoForDateRange(startDate, endDate, employeeIds);
    if (geoError) throw new Error(geoError.message || 'Failed to fetch attendance location records.');

    update({ stage: 'Building 3-sheet Excel workbook…' });
    const { filename, buffer, largeDistanceCount } = await exportAttendanceBoardToXlsx({
      employees, dateRange, getCellData, hubMap, geoRecordsMap, startDate, endDate, hubLabel, employeeName,
    });

    update({ status: 'ready', stage: '', filename, largeDistanceCount, error: null, buffer });
  } catch (err) {
    console.error('[attendanceExportManager] startAttendanceExport error:', err);
    update({ status: 'error', stage: '', error: err?.message || 'Failed to generate attendance report.', buffer: null });
  }
}

export function redownloadLastAttendanceExport() {
  if (state.buffer && state.filename) triggerXlsxBlobDownload(state.buffer, state.filename);
}

export function dismissAttendanceExport() {
  if (state.status === 'running') return;
  update(IDLE);
}

export function _resetAttendanceExportManager() {
  state = { ...IDLE };
  listeners.forEach((fn) => fn());
}
