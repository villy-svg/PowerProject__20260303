/**
 * AttendanceGrid.jsx
 *
 * Pure presentational component for the Attendance Board grid.
 * Y-axis = Employees. X-axis = Dates.
 *
 * Props:
 *   employees   - Array of employee objects (from useAttendanceBoard)
 *   dateRange   - Array of 'YYYY-MM-DD' strings (X-axis headers)
 *   getCellData - Function(employeeId, date) → attendance record or absent shell
 *   isLoading   - Boolean (shows skeleton state)
 *   onCellClick - Function(employeeId, date) → triggers modal/drawer in parent
 *
 * Skill compliance:
 *   development-best-practices §4 (Presentational only — no data fetching)
 *   safe-code-modification §2 (No inline styles — all via CSS classes)
 *   ui-design-system §11 (responsive-table-wrapper for horizontal scroll)
 */

import React, { useMemo } from 'react';
import { IconSun, IconMoon, IconCoffee, IconFile, IconCopy, IconCheck } from '../../../components/ui/Icons';
import {
  ATTENDANCE_STATUS_META,
  formatAttendanceStatusLabel,
} from './utils/attendanceStatusMeta';
import {
  toISTDateString,
  getEmployeeJoiningDate,
  getEmployeeExitDate,
  isBeforeJoiningDate,
  isAfterExitDate,
  formatJoiningDateLabel,
} from './utils/attendanceDateUtils';
import {
  isDateEligibleForUnmarkedCopy,
  formatCopyHeaderDate,
} from './utils/unmarkedAttendanceCopyUtils';
import { resolveNonNativeShiftHub } from './utils/attendanceHubUtils';
import { extractShiftTimingLabel } from './utils/rosterWorkbookUtils';
import './AttendanceGrid.css';

// ---------------------------------------------------------------------------
// Utility: Format a 'YYYY-MM-DD' string to a short display like "Mon 9"
// ---------------------------------------------------------------------------
function formatDateHeader(dateStr) {
  const date = new Date(dateStr + 'T00:00:00'); // Prevent UTC shift on date-only strings
  return date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' });
}

function formatHoverTooltip(record, status, shiftType, shiftHubBadge) {
  const timing = record?.is_planned_shift ? extractShiftTimingLabel(record?.shift_meta) : '';
  const parts = record?.is_planned_shift
    ? [`Planned: ${shiftType === 'night' ? 'Night' : 'Day'} Shift${timing ? ` (${timing})` : ''} (Roster — Not Checked In)`]
    : [formatAttendanceStatusLabel(status, shiftType)];
  if (shiftHubBadge?.tooltip) {
    parts.push(shiftHubBadge.tooltip);
  }
  if (record?.first_login_time) {
    parts.push(`In: ${new Date(record.first_login_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`);
  }
  if (record?.logout_time) {
    parts.push(`Out: ${new Date(record.logout_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`);
  }
  if (record?.has_pending_edit) {
    parts.push('Pending Edit');
  }
  return parts.join(' • ');
}

// ---------------------------------------------------------------------------
// AttendanceCell — individual grid cell (sub-component)
// TODO(future-rebuild): Inline cell <select> editing (isEditing/onCellChange/hubs)
// was stripped when bulk Schedule Planner was parked. Restore when rebuilding bulk planner.
// ---------------------------------------------------------------------------
const AttendanceCell = React.memo(({ record, employeeId, date, onCellClick, isToday, shiftHubBadge, isPreJoin, isPostExit, joiningDate, exitDate }) => {
  const status = record?.attendance_status || 'null';
  const meta = ATTENDANCE_STATUS_META[status] || ATTENDANCE_STATUS_META['null'];
  const hasPendingEdit = !!record?.has_pending_edit;
  const shiftType = record?.shift_type;
  const isPlannedShift = Boolean(record?.is_planned_shift);
  const isUnmarked = !status || status === 'null';
  const isOutOfWindow = isPreJoin || isPostExit;
  const isCellLocked = isOutOfWindow && !hasPendingEdit;
  const handleActivate = () => onCellClick(employeeId, date);

  let icon = null;
  if (isOutOfWindow && (isUnmarked || isPlannedShift)) {
    icon = <span className="u-fw-800 u-opacity-50">—</span>;
  } else if (status === 'present') {
    icon = shiftType === 'night' ? <IconMoon size={14} /> : <IconSun size={14} />;
  } else if (status === 'week-off') {
    icon = <IconCoffee size={14} />;
  } else if (status === 'leave') {
    icon = <IconFile size={14} />;
  } else if (status === 'absent') {
    icon = <span className="u-fw-800">ABS</span>;
  } else if (status === 'no-show') {
    icon = <span className="u-fw-800">X</span>;
  } else if (status === 'no-call-no-show') {
    icon = <span className="u-fw-900">XX</span>;
  } else {
    icon = <span className="u-fw-800 u-opacity-50">NULL</span>;
  }

  const outOfWindowTooltip = isPreJoin
    ? (joiningDate
      ? `Joined on ${formatJoiningDateLabel(joiningDate)} — attendance cannot be marked before joining date`
      : 'Attendance cannot be marked before joining date')
    : (exitDate
      ? `Exited on ${formatJoiningDateLabel(exitDate)} — attendance cannot be marked after exit date`
      : 'Attendance cannot be marked after exit date');

  const cellStatusClass = isOutOfWindow && (isUnmarked || isPlannedShift)
    ? 'attendance-cell--pre-join'
    : `${isPlannedShift ? 'attendance-cell--planned' : meta.gridClass}${isOutOfWindow ? ' attendance-cell--pre-join' : ''}`;

  const ariaStatusText = isPlannedShift
    ? `Planned: ${shiftType === 'night' ? 'Night' : 'Day'} Shift (Roster)`
    : `Status: ${meta.label}`;

  return (
    <td
      className={`attendance-cell ${cellStatusClass} ${hasPendingEdit ? 'attendance-cell--has-pending' : ''} ${isToday ? 'attendance-cell--today' : ''}`}
      onClick={isCellLocked ? undefined : handleActivate}
      role={isCellLocked ? undefined : 'button'}
      tabIndex={isCellLocked ? undefined : 0}
      aria-disabled={isCellLocked ? 'true' : undefined}
      onKeyDown={isCellLocked ? undefined : (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleActivate(); } }}
      title={isOutOfWindow ? outOfWindowTooltip : formatHoverTooltip(record, status, shiftType, shiftHubBadge)}
      aria-label={isOutOfWindow ? outOfWindowTooltip : `${ariaStatusText}${shiftHubBadge ? `, ${shiftHubBadge.tooltip}` : ''}${hasPendingEdit ? ', has pending edit' : ''}`}
    >
      <span className={`attendance-cell__status-label u-flex-center ${shiftHubBadge ? 'attendance-cell__status-label--with-hub' : ''}`}>
        {icon}
        {shiftHubBadge && (
          <span
            className={`attendance-cell__hub-badge ${shiftHubBadge.isMulti ? 'attendance-cell__hub-badge--multi' : ''}`}
          >
            {shiftHubBadge.code}
          </span>
        )}
      </span>
      {/* Pending edit indicator badge */}
      {hasPendingEdit && (
        <span className="attendance-cell__pending-badge" aria-hidden="true">⚠</span>
      )}
    </td>
  );
}, (prev, next) => {
  return prev.isToday === next.isToday &&
         prev.isPreJoin === next.isPreJoin &&
         prev.isPostExit === next.isPostExit &&
         prev.joiningDate === next.joiningDate &&
         prev.exitDate === next.exitDate &&
         prev.employeeId === next.employeeId &&
         prev.date === next.date &&
         prev.onCellClick === next.onCellClick &&
         prev.shiftHubBadge?.code === next.shiftHubBadge?.code &&
         prev.shiftHubBadge?.tooltip === next.shiftHubBadge?.tooltip &&
         prev.shiftHubBadge?.isMulti === next.shiftHubBadge?.isMulti &&
         prev.record?.attendance_status === next.record?.attendance_status &&
         prev.record?.shift_type === next.record?.shift_type &&
         prev.record?.first_login_time === next.record?.first_login_time &&
         prev.record?.logout_time === next.record?.logout_time &&
         prev.record?.hub_id === next.record?.hub_id &&
         prev.record?.has_pending_edit === next.record?.has_pending_edit &&
         prev.record?.is_planned_shift === next.record?.is_planned_shift &&
         prev.record?.shift_meta?.slot === next.record?.shift_meta?.slot &&
         prev.record?.is_scheduled_only === next.record?.is_scheduled_only &&
         prev.record?.is_draft === next.record?.is_draft;
});

// ---------------------------------------------------------------------------
// EmployeeRowCells — 3-column desktop identity (Employee | Code | Hub)
// Keeps Code & Hub compact so rows stay single-line and high-density.
// ---------------------------------------------------------------------------
const EmployeeRowCells = ({ employee }) => (
  <>
    <td className="attendance-grid__employee-cell">
      <span className="attendance-grid__employee-name" title={employee.full_name}>
        {employee.full_name}
      </span>
    </td>
    <td className="attendance-grid__code-cell">
      {employee.emp_code ? (
        <span className="badge-base attendance-grid__meta-badge" title="Employee Code">
          {employee.emp_code}
        </span>
      ) : (
        <span className="attendance-grid__meta-empty">—</span>
      )}
    </td>
    <td className="attendance-grid__hub-cell">
      {employee.hubs?.hub_code ? (
        <span
          className="badge-base attendance-grid__meta-badge"
          title={employee.hubs?.name || employee.hubs.hub_code}
        >
          {employee.hubs.hub_code}
        </span>
      ) : (
        <span className="attendance-grid__meta-empty">—</span>
      )}
    </td>
  </>
);

// ---------------------------------------------------------------------------
// SkeletonRow — loading placeholder row (3 identity columns + date columns)
// ---------------------------------------------------------------------------
const SkeletonRow = ({ colCount }) => (
  <tr className="attendance-grid__skeleton-row">
    <td className="attendance-grid__employee-cell attendance-grid__skeleton-cell" />
    <td className="attendance-grid__code-cell attendance-grid__skeleton-cell" />
    <td className="attendance-grid__hub-cell attendance-grid__skeleton-cell" />
    {Array.from({ length: colCount }).map((_, i) => (
      <td key={i} className="attendance-cell attendance-grid__skeleton-cell" />
    ))}
  </tr>
);

// ---------------------------------------------------------------------------
// AttendanceGrid — main export
// ---------------------------------------------------------------------------
const AttendanceGrid = ({
  employees,
  dateRange,
  getCellData,
  hubMap,
  isLoading,
  onCellClick,
  groupByHub = false,
  canCopyUnmarked = false,
  unmarkedCountsByDate = {},
  copiedDate = null,
  onCopyUnmarked = null,
}) => {
  const todayStr = useMemo(() => toISTDateString(new Date()), []);
  const groupedEmployees = useMemo(() => {
    if (!groupByHub || !employees) return { 'All Employees': employees || [] };
    const groups = {};
    employees.forEach(emp => {
      const hubName = emp.hubs?.name || emp.hubs?.hub_code || 'Unassigned';
      if (!groups[hubName]) groups[hubName] = [];
      groups[hubName].push(emp);
    });
    // Sort hub groups alphabetically with 'Unassigned' always last
    const sortedGroups = {};
    Object.keys(groups)
      .sort((a, b) => {
        if (a === 'Unassigned') return 1;
        if (b === 'Unassigned') return -1;
        return a.localeCompare(b);
      })
      .forEach(key => {
        sortedGroups[key] = groups[key];
      });
    return sortedGroups;
  }, [employees, groupByHub]);

  if (!isLoading && (!dateRange || dateRange.length === 0)) {
    return (
      <div className="empty-state-container attendance-grid__empty-state">
        <div className="empty-state-icon">⚠️</div>
        <h3 className="empty-state-title">Invalid Date Range</h3>
        <p className="empty-state-text">Please select a valid From and To date to view attendance.</p>
      </div>
    );
  }

  if (!isLoading && (!employees || employees.length === 0)) {
    return (
      <div className="empty-state-container attendance-grid__empty-state">
        <div className="empty-state-icon">📅</div>
        <h3 className="empty-state-title">No Employees Found</h3>
        <p className="empty-state-text">
          No active employees match the current filters.
        </p>
      </div>
    );
  }

  const totalColumns = dateRange.length + 3;

  return (
    /* responsive-table-wrapper: per ui-design-system §11 */
    <div className="responsive-table-wrapper attendance-grid__wrapper">
      <table className="attendance-grid__table">
        {/* X-Axis: Identity columns (Employee, Code, Hub) + Date headers */}
        <thead>
          <tr>
            <th className="attendance-grid__corner-cell">Employee</th>
            <th className="attendance-grid__meta-header attendance-grid__meta-header--code">Code</th>
            <th className="attendance-grid__meta-header attendance-grid__meta-header--hub">Hub</th>
            {dateRange.map(date => {
              const showCopyBtn =
                canCopyUnmarked &&
                !isLoading &&
                typeof onCopyUnmarked === 'function' &&
                isDateEligibleForUnmarkedCopy(date, todayStr);
              const unmarkedCount = unmarkedCountsByDate?.[date] ?? 0;
              const isCopied = copiedDate === date;
              const dateLabel = formatCopyHeaderDate(date);
              const copyTitle = isCopied
                ? `Copied ${unmarkedCount} unmarked ${unmarkedCount === 1 ? 'attendance' : 'attendances'}`
                : unmarkedCount > 0
                  ? `Copy ${unmarkedCount} unmarked ${unmarkedCount === 1 ? 'attendance' : 'attendances'} for ${dateLabel}`
                  : `No unmarked attendances for ${dateLabel}`;

              return (
                <th
                  key={date}
                  className={`attendance-grid__date-header ${date === todayStr ? 'attendance-grid__date-header--today' : ''}`}
                >
                  <div className="attendance-grid__date-header-content">
                    <span>{formatDateHeader(date)}</span>
                    {showCopyBtn && (
                      <button
                        type="button"
                        className={`attendance-grid__copy-btn${isCopied ? ' attendance-grid__copy-btn--copied' : ''}`}
                        onClick={() => onCopyUnmarked(date)}
                        disabled={unmarkedCount === 0}
                        title={copyTitle}
                        aria-label={copyTitle}
                      >
                        {isCopied ? (
                          <IconCheck size={12} strokeWidth={2.2} />
                        ) : (
                          <IconCopy size={12} strokeWidth={1.8} />
                        )}
                      </button>
                    )}
                  </div>
                </th>
              );
            })}
          </tr>
        </thead>

        {/* Y-Axis: Employee rows */}
        <tbody>
          {isLoading
            ? Array.from({ length: 5 }).map((_, i) => (
                <SkeletonRow key={i} colCount={dateRange.length} />
              ))
            : Object.entries(groupedEmployees).map(([groupName, groupEmployees]) => (
                <React.Fragment key={groupName}>
                  {groupByHub && (
                    <tr className="attendance-grid__group-header">
                      <td colSpan={totalColumns} className="attendance-grid__group-cell">
                        <span className="attendance-grid__group-name">{groupName}</span>
                        <span className="badge-base attendance-grid__group-count">
                          {groupEmployees.length}
                        </span>
                      </td>
                    </tr>
                  )}
                  {groupEmployees.map(employee => {
                    const joiningDate = getEmployeeJoiningDate(employee);
                    const exitDate = getEmployeeExitDate(employee);
                    return (
                      <tr key={employee.id} id={`attendance-row-${employee.id}`} className="attendance-grid__row">
                        <EmployeeRowCells employee={employee} />
                        {dateRange.map(date => {
                          const cellRecord = getCellData(employee.id, date);
                          const isPreJoin = isBeforeJoiningDate(date, joiningDate);
                          const isPostExit = isAfterExitDate(date, exitDate);
                          const shiftHubBadge = resolveNonNativeShiftHub(cellRecord, employee, hubMap, {
                            preferCityMulti: true,
                          });
                          return (
                            <AttendanceCell
                              key={`${employee.id}_${date}`}
                              record={cellRecord}
                              employeeId={employee.id}
                              date={date}
                              onCellClick={onCellClick}
                              shiftHubBadge={shiftHubBadge}
                              isToday={date === todayStr}
                              isPreJoin={isPreJoin}
                              isPostExit={isPostExit}
                              joiningDate={joiningDate}
                              exitDate={exitDate}
                            />
                          );
                        })}
                      </tr>
                    );
                  })}
                </React.Fragment>
              ))
          }
        </tbody>
      </table>
    </div>
  );
};

export default AttendanceGrid;
