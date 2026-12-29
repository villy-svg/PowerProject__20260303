// Confirmation modal summarizing Attendance `.xlsx` export scope and 3 included tabs.

import React from 'react';
import ModalShell from '../../../../components/ui/ModalShell';
import {
  buildAttendanceExportFilename,
  LARGE_DISTANCE_SHEET_NAME,
  LARGE_DISTANCE_THRESHOLD_M,
} from '../utils/attendanceExportUtils';
import { formatReadableDate } from '../utils/attendanceDateUtils';
import './AttendanceDownloadModal.css';

const SHEET_ITEMS = [
  {
    name: '1. Attendance Matrix',
    desc: 'Employee × Date status grid with Present (Day/Night/Total), Week-Off, Leave, Absent, Unmarked & Pending Edit totals.',
  },
  {
    name: '2. Detailed Log',
    desc: 'Per-day status, shift type, worked hub(s), IST check-in/out times, GPS coordinates, and distance from hub (m).',
  },
  {
    name: `3. ${LARGE_DISTANCE_SHEET_NAME}`,
    desc: `Every Log In and Log Out exceeding ${LARGE_DISTANCE_THRESHOLD_M}m from the attendance hub (Emp Code, Name, Date, Hub, Log In / Log Out, Distance, Time & Coordinates — same day appears as 2 rows if both exceed ${LARGE_DISTANCE_THRESHOLD_M}m).`,
  },
];

const AttendanceDownloadModal = ({
  startDate, endDate, dayCount = 0, employeeCount = 0,
  hubLabel = '', employeeName = '', isExportRunning = false, onConfirm, onClose,
}) => {
  const filename = buildAttendanceExportFilename({ startDate, endDate, hubLabel, employeeName });
  const empNoun = employeeCount === 1 ? 'employee' : 'employees';
  const scopeLabel = employeeName
    ? `${employeeName} (Single employee)`
    : hubLabel && hubLabel !== 'All Hubs'
      ? `${employeeCount} ${empNoun} · Hub: ${hubLabel}`
      : `${employeeCount} ${empNoun} · All Hubs`;
  const dateRangeLabel = startDate && endDate
    ? `${formatReadableDate(startDate)} to ${formatReadableDate(endDate)} (${dayCount} ${dayCount === 1 ? 'day' : 'days'})`
    : '—';

  return (
    <ModalShell
      isOpen
      onClose={onClose}
      title="Download Attendance Report"
      subtitle="Review what will be included in your Excel (.xlsx) workbook."
      closeAriaLabel="Close download confirmation modal"
      cardClassName="attendance-download-modal"
      bodyClassName="attendance-download-modal__body"
      footer={
        <>
          <button type="button" className="sys-btn-ghost sys-footer-cancel" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="halo-button" onClick={onConfirm} disabled={isExportRunning}>
            {isExportRunning ? 'Export Already Running…' : 'Start Download'}
          </button>
        </>
      }
    >
      <div className="attendance-download-modal__meta">
        <div><span className="attendance-download-modal__label">DATE RANGE</span><span className="attendance-download-modal__value">{dateRangeLabel}</span></div>
        <div><span className="attendance-download-modal__label">EMPLOYEES INCLUDED</span><span className="attendance-download-modal__value">{scopeLabel}</span></div>
        <div><span className="attendance-download-modal__label">FILE NAME</span><span className="attendance-download-modal__value attendance-download-modal__value--mono">{filename}</span></div>
      </div>

      <div className="attendance-download-modal__sheets">
        <span className="attendance-download-modal__label">INCLUDED WORKSHEET TABS (3)</span>
        <ul>
          {SHEET_ITEMS.map((item) => (
            <li key={item.name}>
              <span className="attendance-download-modal__sheet-name">{item.name}</span>
              <span className="attendance-download-modal__sheet-desc">{item.desc}</span>
            </li>
          ))}
        </ul>
      </div>

      <p className="attendance-download-modal__note">
        Preparation runs in the background — you can continue using the rest of the app while your file downloads.
      </p>
    </ModalShell>
  );
};

export default AttendanceDownloadModal;
