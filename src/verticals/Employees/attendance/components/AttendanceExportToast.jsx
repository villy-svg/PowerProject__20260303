// Global non-blocking floating toast for background Attendance `.xlsx` exports.

import React from 'react';
import {
  useAttendanceExportJob,
  redownloadLastAttendanceExport,
  dismissAttendanceExport,
} from '../utils/attendanceExportManager';
import { LARGE_DISTANCE_THRESHOLD_M } from '../utils/attendanceDistanceUtils';
import FloatingToast from '../../../../components/ui/FloatingToast';
import { IconDownload, IconCheck, IconWarning } from '../../../../components/ui/Icons';

const AttendanceExportToast = () => {
  const job = useAttendanceExportJob();
  if (!job || job.status === 'idle') return null;

  const isRunning = job.status === 'running';
  const isReady = job.status === 'ready';
  const isError = job.status === 'error';

  const largeDistLabel = `${job.largeDistanceCount} large-distance ${job.largeDistanceCount === 1 ? 'event' : 'events'} (>${LARGE_DISTANCE_THRESHOLD_M}m)`;

  return (
    <FloatingToast
      tone={isError ? 'error' : isReady ? 'success' : 'info'}
      icon={
        isError
          ? <IconWarning size={18} strokeWidth={2} />
          : isReady
            ? <IconCheck size={18} strokeWidth={2.2} />
            : <IconDownload size={18} strokeWidth={2} />
      }
      title={
        isRunning
          ? 'Preparing Attendance Export'
          : isReady
            ? 'Attendance Export Ready'
            : 'Attendance Export Failed'
      }
      subtitle={
        isRunning
          ? job.stage || 'Processing in background…'
          : isReady
            ? `${job.filename} · ${largeDistLabel}`
            : job.error || 'Could not generate attendance report.'
      }
      loading={isRunning}
      actionLabel={isReady && job.buffer ? 'Save' : ''}
      onAction={redownloadLastAttendanceExport}
      onDismiss={!isRunning ? dismissAttendanceExport : undefined}
      dismissAriaLabel="Dismiss export notification"
    />
  );
};

export default AttendanceExportToast;
