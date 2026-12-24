// Global non-blocking floating toast for background Attendance `.xlsx` exports.
// Reuses OTAUpdateToast.css base toast layout to avoid duplicating floating toast CSS.

import React from 'react';
import {
  useAttendanceExportJob,
  redownloadLastAttendanceExport,
  dismissAttendanceExport,
} from '../utils/attendanceExportManager';
import { LARGE_DISTANCE_THRESHOLD_M } from '../utils/attendanceDistanceUtils';
import { IconDownload, IconCheck, IconWarning, IconX } from '../../../../components/ui/Icons';
import '../../../../components/ota/OTAUpdateToast.css';
import './AttendanceExportToast.css';

const AttendanceExportToast = () => {
  const job = useAttendanceExportJob();
  if (!job || job.status === 'idle') return null;

  const isRunning = job.status === 'running';
  const isReady = job.status === 'ready';
  const isError = job.status === 'error';

  const largeDistLabel = `${job.largeDistanceCount} large-distance ${job.largeDistanceCount === 1 ? 'event' : 'events'} (>${LARGE_DISTANCE_THRESHOLD_M}m)`;

  return (
    <div
      className={`ota-toast attendance-export-toast${isError ? ' attendance-export-toast--error' : ''}`}
      role="status"
      aria-live="polite"
    >
      <div
        className={`ota-toast__icon${isReady ? ' attendance-export-toast__icon--ready' : isError ? ' attendance-export-toast__icon--error' : ''}`}
        aria-hidden="true"
      >
        {isError ? <IconWarning size={18} strokeWidth={2} /> : isReady ? <IconCheck size={18} strokeWidth={2.2} /> : <IconDownload size={18} strokeWidth={2} />}
      </div>

      <div className="ota-toast__body">
        <span className="ota-toast__title">
          {isRunning ? 'Preparing Attendance Export' : isReady ? 'Attendance Export Ready' : 'Attendance Export Failed'}
        </span>
        <span className="ota-toast__subtitle">
          {isRunning
            ? job.stage || 'Processing in background…'
            : isReady
              ? `${job.filename} · ${largeDistLabel}`
              : job.error || 'Could not generate attendance report.'}
        </span>
      </div>

      {isRunning && <div className="ota-toast__spinner" aria-label="Preparing attendance export" />}

      {isReady && job.buffer && (
        <button type="button" className="attendance-export-toast__action" onClick={redownloadLastAttendanceExport} title="Download file again">
          Save
        </button>
      )}

      {!isRunning && (
        <button type="button" className="ota-toast__dismiss" onClick={dismissAttendanceExport} aria-label="Dismiss export notification" title="Dismiss">
          <IconX size={14} strokeWidth={2.2} />
        </button>
      )}
    </div>
  );
};

export default AttendanceExportToast;
