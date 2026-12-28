import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { IconSun, IconMoon, IconCoffee, IconFile, IconChevronRightSingle } from '../../../components/ui/Icons';
import BaseDropdown from '../../../components/ui/BaseDropdown';
import { ATTENDANCE_STATUS_META } from './utils/attendanceStatusMeta';
import {
  toISTDateString,
  formatISTTime,
  getEmployeeJoiningDate,
  getEmployeeExitDate,
  isBeforeJoiningDate,
  isAfterExitDate,
  formatJoiningDateLabel,
} from './utils/attendanceDateUtils';
import { resolveNonNativeShiftHub } from './utils/attendanceHubUtils';
import { extractShiftTimingLabel } from './utils/rosterWorkbookUtils';

function formatFullDate(dateStr) {
  const date = new Date(dateStr + 'T00:00:00');
  return date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

function formatDayPill(dateStr) {
  const date = new Date(dateStr + 'T00:00:00');
  return {
    weekday: date.toLocaleDateString('en-IN', { weekday: 'short' }),
    day: date.getDate(),
  };
}

/* Compact status labels for sleek phone rows (Sun/Moon icon already communicates Day/Night) */
function formatCompactStatusLabel(status) {
  switch (status) {
    case 'present': return 'Present';
    case 'week-off': return 'WO';
    case 'leave': return 'Leave';
    case 'absent': return 'Absent';
    case 'no-show': return 'No Show';
    case 'no-call-no-show': return 'NCNS';
    default: return '—';
  }
}

function getStatusBucket(status, isPlannedShift = false) {
  if (isPlannedShift) return 'planned';
  if (status === 'present') return 'present';
  if (status === 'week-off') return 'week-off';
  if (status === 'leave') return 'leave';
  if (status === 'absent' || status === 'no-show' || status === 'no-call-no-show') return 'absent';
  return 'null';
}

function renderStatusIcon(status, shiftType) {
  if (status === 'present') {
    return shiftType === 'night' ? <IconMoon size={15} /> : <IconSun size={15} />;
  }
  if (status === 'week-off') return <IconCoffee size={15} />;
  if (status === 'leave') return <IconFile size={15} />;
  return null;
}

const AttendanceMobileList = ({
  employees,
  dateRange,
  getCellData,
  hubMap,
  isLoading,
  onCellClick,
  selectedEmployeeId: controlledSelectedEmployeeId,
  onSelectEmployee,
  mobileMode: controlledMobileMode,
  onMobileModeChange,
  hideModeHeader = false,
}) => {
  const todayStr = useMemo(() => toISTDateString(new Date()), []);
  const isSingleEmployeeScope = (employees?.length || 0) <= 1;

  // Dual-mode mobile view: supports controlled mode from parent bar or internal fallback
  const [internalMobileMode, setInternalMobileMode] = useState(isSingleEmployeeScope ? 'by-employee' : 'by-day');
  const mobileMode = controlledMobileMode || internalMobileMode;
  const setMobileMode = useCallback((nextMode) => {
    setInternalMobileMode(nextMode);
    if (onMobileModeChange) onMobileModeChange(nextMode);
  }, [onMobileModeChange]);
  // Track whether we have already defaulted to 'by-day' once multi-employee data finishes loading
  const hasAutoSelectedByDayRef = useRef(!isSingleEmployeeScope);
  const [selectedDay, setSelectedDay] = useState(() =>
    dateRange?.includes(todayStr) ? todayStr : (dateRange?.[0] || '')
  );
  const [dayStatusFilter, setDayStatusFilter] = useState('all');

  // Controlled employee selection (synced with global SearchBar when user searches an employee)
  const [internalSelectedEmployeeId, setInternalSelectedEmployeeId] = useState('');
  const selectedEmployeeId = controlledSelectedEmployeeId !== undefined
    ? controlledSelectedEmployeeId
    : internalSelectedEmployeeId;

  const handleSelectEmployee = (val) => {
    setInternalSelectedEmployeeId(val);
    if (onSelectEmployee) onSelectEmployee(val);
  };

  // Keep selectedDay valid whenever dateRange changes (e.g., switching presets or weeks)
  useEffect(() => {
    if (!dateRange || dateRange.length === 0) {
      setSelectedDay('');
      return;
    }
    if (!dateRange.includes(selectedDay)) {
      setSelectedDay(dateRange.includes(todayStr) ? todayStr : dateRange[0]);
    }
  }, [dateRange, selectedDay, todayStr]);

  // If restricted viewer only has 1 employee, force timeline view.
  // When async employee loading resolves to >1 employees for the first time,
  // default managers to 'by-day' roll-call without overriding subsequent manual tab switches.
  useEffect(() => {
    if (isSingleEmployeeScope) {
      setMobileMode('by-employee');
    } else if (!hasAutoSelectedByDayRef.current) {
      hasAutoSelectedByDayRef.current = true;
      if (!controlledSelectedEmployeeId) {
        setMobileMode('by-day');
      }
    }
  }, [isSingleEmployeeScope, controlledSelectedEmployeeId]);

  // When a manager picks an employee via the global SearchBar, jump to their Timeline view
  useEffect(() => {
    if (controlledSelectedEmployeeId && !isSingleEmployeeScope) {
      setMobileMode('by-employee');
    }
  }, [controlledSelectedEmployeeId, isSingleEmployeeScope]);

  const handleOpenEmployeeHistory = (empId, e) => {
    if (e) e.stopPropagation();
    handleSelectEmployee(empId);
    setMobileMode('by-employee');
  };

  // ── By-Day derived rows & bucket counts ──────────────────────────────────
  const dayRows = useMemo(() => {
    if (!selectedDay || !employees || employees.length === 0) return [];
    return employees.map((emp) => {
      const record = getCellData(emp.id, selectedDay);
      const status = record?.attendance_status || 'null';
      const joiningDate = getEmployeeJoiningDate(emp);
      const exitDate = getEmployeeExitDate(emp);
      const isPreJoin = isBeforeJoiningDate(selectedDay, joiningDate);
      const isPostExit = isAfterExitDate(selectedDay, exitDate);
      const isOutOfWindow = isPreJoin || isPostExit;
      const isPlannedShift = Boolean(record?.is_planned_shift);
      const rawBucket = getStatusBucket(status, isPlannedShift);
      return {
        emp,
        record,
        status,
        joiningDate,
        exitDate,
        isPreJoin,
        isPostExit,
        // Exclude out-of-window unmarked/planned days from active status buckets
        bucket: isOutOfWindow && (rawBucket === 'null' || rawBucket === 'planned') ? 'pre-join' : rawBucket,
        hasPendingEdit: !!record?.has_pending_edit,
      };
    });
  }, [employees, selectedDay, getCellData]);

  const dayCounts = useMemo(() => {
    const c = { all: dayRows.length, present: 0, planned: 0, 'week-off': 0, leave: 0, absent: 0, null: 0, pending: 0 };
    dayRows.forEach((row) => {
      c[row.bucket] = (c[row.bucket] || 0) + 1;
      if (row.hasPendingEdit) c.pending++;
    });
    return c;
  }, [dayRows]);

  const filteredDayRows = useMemo(() => {
    if (dayStatusFilter === 'all') return dayRows;
    if (dayStatusFilter === 'pending') return dayRows.filter((r) => r.hasPendingEdit);
    return dayRows.filter((r) => r.bucket === dayStatusFilter);
  }, [dayRows, dayStatusFilter]);

  // ── By-Employee derived counts ───────────────────────────────────────────
  const selectedEmployee = useMemo(
    () => (employees || []).find((e) => e.id === selectedEmployeeId) || employees?.[0] || null,
    [employees, selectedEmployeeId]
  );

  const employeeCounts = useMemo(() => {
    const c = { total: dateRange?.length || 0, present: 0, weekOff: 0, leave: 0, absent: 0, nullCount: 0 };
    if (!selectedEmployee || !dateRange) return c;
    const joiningDate = getEmployeeJoiningDate(selectedEmployee);
    const exitDate = getEmployeeExitDate(selectedEmployee);
    dateRange.forEach((date) => {
      const record = getCellData(selectedEmployee.id, date);
      const bucket = getStatusBucket(record?.attendance_status || 'null', Boolean(record?.is_planned_shift));
      const isOutOfWindow = isBeforeJoiningDate(date, joiningDate) || isAfterExitDate(date, exitDate);
      if (isOutOfWindow && (bucket === 'null' || bucket === 'planned')) return;
      if (bucket === 'present') c.present++;
      else if (bucket === 'week-off') c.weekOff++;
      else if (bucket === 'leave') c.leave++;
      else if (bucket === 'absent') c.absent++;
      else c.nullCount++;
    });
    return c;
  }, [selectedEmployee, dateRange, getCellData]);

  if (isLoading) {
    return (
      <div className="sys-center-state sys-center-state--compact">
        <p>Loading attendance...</p>
      </div>
    );
  }

  if (!employees || employees.length === 0) {
    return (
      <div className="attendance-grid__empty-state">
        <div className="empty-state-icon">📅</div>
        <h3 className="empty-state-title">No Employees Found</h3>
        <p className="empty-state-text">No active employees match the current filters.</p>
      </div>
    );
  }

  if (!dateRange || dateRange.length === 0) {
    return (
      <div className="attendance-mobile-list">
        <div className="attendance-grid__empty-state">
          <div className="empty-state-icon">⚠️</div>
          <h3 className="empty-state-title">Invalid Date Range</h3>
          <p className="empty-state-text">Please select a valid From and To date.</p>
        </div>
      </div>
    );
  }

  // Shared row renderer for both By-Day roll-call and By-Employee timeline views
  const renderAttendanceRow = ({
    rowKey,
    emp,
    date,
    record,
    status,
    hasPendingEdit,
    isPreJoin,
    isPostExit,
    joiningDate,
    exitDate,
    leftContent,
    trailingAction = null,
  }) => {
    const meta = ATTENDANCE_STATUS_META[status] || ATTENDANCE_STATUS_META['null'];
    const shiftType = record?.shift_type;
    const isPlannedShift = Boolean(record?.is_planned_shift);
    const plannedTiming = isPlannedShift ? extractShiftTimingLabel(record?.shift_meta) : '';
    const isUnmarked = !status || status === 'null';
    const isOutOfWindow = isPreJoin || isPostExit;
    const readableLabel = isOutOfWindow && (isUnmarked || isPlannedShift)
      ? (isPreJoin ? 'Pre-Join' : 'Post-Exit')
      : isPlannedShift
        ? 'Planned'
        : formatCompactStatusLabel(status);
    const outOfWindowTooltip = isPreJoin
      ? (joiningDate
        ? `Joined on ${formatJoiningDateLabel(joiningDate)} — attendance cannot be marked before joining date`
        : 'Attendance cannot be marked before joining date')
      : (exitDate
        ? `Exited on ${formatJoiningDateLabel(exitDate)} — attendance cannot be marked after exit date`
        : 'Attendance cannot be marked after exit date');
    const shiftHubBadge = resolveNonNativeShiftHub(record, emp, hubMap, {
      preferCityMulti: false,
    });
    const loginStr = formatISTTime(record?.first_login_time);
    const logoutStr = formatISTTime(record?.logout_time);
    const timeRange = loginStr ? `${loginStr}${logoutStr ? `–${logoutStr}` : ''}` : '';
    const isRowLocked = isOutOfWindow && !hasPendingEdit;
    const handleActivate = () => onCellClick(emp.id, date);
    const hasStatusSubline = Boolean(timeRange || shiftHubBadge);
    const rowToneClass = isOutOfWindow && (isUnmarked || isPlannedShift)
      ? 'attendance-list-item--pre-join'
      : `${isPlannedShift ? 'attendance-list-item--planned' : meta.mobileClass}${isOutOfWindow ? ' attendance-list-item--pre-join' : ''}`;

    return (
      <div
        key={rowKey}
        className={`attendance-list-item ${rowToneClass} ${
          hasPendingEdit ? 'attendance-list-item--has-pending' : ''
        }`}
        onClick={isRowLocked ? undefined : handleActivate}
        onKeyDown={isRowLocked ? undefined : (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleActivate(); } }}
        role={isRowLocked ? undefined : 'button'}
        tabIndex={isRowLocked ? undefined : 0}
        aria-disabled={isRowLocked ? 'true' : undefined}
        title={isOutOfWindow ? outOfWindowTooltip : (isPlannedShift ? `Planned: ${shiftType === 'night' ? 'Night' : 'Day'} Shift${plannedTiming ? ` (${plannedTiming})` : ''} (Roster — Not Checked In)` : undefined)}
      >
        <div className="attendance-list-item__emp-col">{leftContent}</div>
        <div className="attendance-list-item__right">
          {/* Status + operational time/hub stacked cleanly on the right for scannable 3-tier hierarchy */}
          <div className="attendance-list-item__status-col">
            <div className="attendance-list-item__status-top">
              {hasPendingEdit && (
                <span className="attendance-list-item__pending-dot" title="Pending approval" aria-label="Pending approval" />
              )}
              <span
                className={`attendance-list-item__status-label u-flex-center-gap-4${
                  isUnmarked && !isOutOfWindow ? ' attendance-list-item__status-label--unmarked' : ''
                }${isPlannedShift && !isOutOfWindow ? ' attendance-list-item__status-label--planned' : ''}`}
              >
                {!(isOutOfWindow && isPlannedShift) && renderStatusIcon(status, shiftType)}
                <span>{readableLabel}</span>
              </span>
            </div>
            {hasStatusSubline && (
              <div className="attendance-list-item__status-sub">
                {shiftHubBadge && (
                  <span
                    className={`attendance-list-item__shift-hub-badge ${
                      shiftHubBadge.isMulti ? 'attendance-list-item__shift-hub-badge--multi' : ''
                    }`}
                    title={shiftHubBadge.tooltip}
                  >
                    {shiftHubBadge.code}
                  </span>
                )}
                {timeRange && (
                  <span className="attendance-list-item__time-range">{timeRange}</span>
                )}
              </div>
            )}
          </div>
          {trailingAction}
        </div>
      </div>
    );
  };

  const selectedEmpJoiningDate = selectedEmployee ? getEmployeeJoiningDate(selectedEmployee) : null;
  const selectedEmpExitDate = selectedEmployee ? getEmployeeExitDate(selectedEmployee) : null;

  return (
    <div className="attendance-mobile-list">
      {/* Mode Toggle (only rendered inline when parent bar doesn't host it) */}
      {!hideModeHeader && !isSingleEmployeeScope && (
        <div className="attendance-mobile-mode-toggle" role="tablist" aria-label="Attendance mobile view">
          <button
            type="button"
            role="tab"
            aria-selected={mobileMode === 'by-day'}
            className={`attendance-mobile-mode-toggle__btn ${
              mobileMode === 'by-day' ? 'attendance-mobile-mode-toggle__btn--active' : ''
            }`}
            onClick={() => setMobileMode('by-day')}
          >
            By Day ({employees.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileMode === 'by-employee'}
            className={`attendance-mobile-mode-toggle__btn ${
              mobileMode === 'by-employee' ? 'attendance-mobile-mode-toggle__btn--active' : ''
            }`}
            onClick={() => setMobileMode('by-employee')}
          >
            By Employee
          </button>
        </div>
      )}

      {mobileMode === 'by-day' ? (
        <>
          {/* Horizontal Day Strip (month omitted — already shown in top date-range bar) */}
          <div className="attendance-day-strip" role="listbox" aria-label="Select date">
            {dateRange.map((date) => {
              const { weekday, day } = formatDayPill(date);
              const isSelected = date === selectedDay;
              const isToday = date === todayStr;
              return (
                <button
                  key={date}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`attendance-day-pill ${
                    isSelected ? 'attendance-day-pill--active' : ''
                  } ${isToday ? 'attendance-day-pill--today' : ''}`}
                  onClick={() => setSelectedDay(date)}
                >
                  <span className="attendance-day-pill__weekday">{weekday}</span>
                  <span className="attendance-day-pill__day">{day}</span>
                  {isToday && <span className="attendance-day-pill__today-dot" aria-hidden="true" />}
                </button>
              );
            })}
          </div>

          {/* Tappable Status Filter Chips (zero-count buckets stay quiet so real counts stand out) */}
          <div className="attendance-summary-pills">
            {[
              { id: 'all', label: `All ${dayCounts.all}`, count: dayCounts.all, mod: '' },
              { id: 'present', label: `Present ${dayCounts.present}`, count: dayCounts.present, mod: 'attendance-summary-pill--present' },
              ...(dayCounts.planned > 0 || dayStatusFilter === 'planned'
                ? [{ id: 'planned', label: `Planned ${dayCounts.planned}`, count: dayCounts.planned, mod: 'attendance-summary-pill--planned' }]
                : []),
              { id: 'week-off', label: `WO ${dayCounts['week-off']}`, count: dayCounts['week-off'], mod: 'attendance-summary-pill--weekoff' },
              { id: 'leave', label: `Leave ${dayCounts.leave}`, count: dayCounts.leave, mod: 'attendance-summary-pill--leave' },
              { id: 'absent', label: `Absent ${dayCounts.absent}`, count: dayCounts.absent, mod: 'attendance-summary-pill--absent' },
              { id: 'null', label: `Unmarked ${dayCounts.null}`, count: dayCounts.null, mod: 'attendance-summary-pill--null' },
              ...(dayCounts.pending > 0
                ? [{ id: 'pending', label: `Pending ${dayCounts.pending}`, count: dayCounts.pending, mod: 'attendance-summary-pill--pending' }]
                : []),
            ].map((chip) => {
              const isActive = dayStatusFilter === chip.id;
              const isZero = chip.id !== 'all' && chip.count === 0;
              return (
                <button
                  key={chip.id}
                  type="button"
                  className={`attendance-summary-pill ${chip.mod} ${
                    isActive ? 'attendance-summary-pill--active' : ''
                  } ${isZero && !isActive ? 'attendance-summary-pill--zero' : ''}`}
                  onClick={() => setDayStatusFilter(chip.id)}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          {/* Employee Roll-Call Cards for Selected Day */}
          <div className="attendance-mobile-list__items">
            {filteredDayRows.length === 0 ? (
              <div className="sys-center-state sys-center-state--compact">
                No employees match this status on {selectedDay ? formatFullDate(selectedDay) : 'this day'}.
              </div>
            ) : (
              filteredDayRows.map(({ emp, record, status, hasPendingEdit, isPreJoin, isPostExit, joiningDate, exitDate }) => {
                /* Keep identity metadata (code · hub) on the left; shift time is paired with status on the right */
                const metaLine = [emp.emp_code, emp.hubs?.hub_code].filter(Boolean).join(' · ');

                return renderAttendanceRow({
                  rowKey: emp.id,
                  emp,
                  date: selectedDay,
                  record,
                  status,
                  hasPendingEdit,
                  isPreJoin,
                  isPostExit,
                  joiningDate,
                  exitDate,
                  leftContent: (
                    <>
                      <div className="attendance-list-item__emp-name">{emp.full_name}</div>
                      {metaLine && <div className="attendance-list-item__meta-line">{metaLine}</div>}
                    </>
                  ),
                  trailingAction: (
                    <button
                      type="button"
                      className="attendance-list-item__history-btn"
                      onClick={(e) => handleOpenEmployeeHistory(emp.id, e)}
                      aria-label={`View ${emp.full_name} history`}
                      title="View history"
                    >
                      <IconChevronRightSingle size={15} strokeWidth={1.8} />
                    </button>
                  ),
                });
              })
            )}
          </div>
        </>
      ) : (
        <>
          {/* By-Employee Timeline View */}
          {!hideModeHeader && employees.length > 1 && (
            <div className="attendance-mobile-list__selector">
              <BaseDropdown
                id="mobile-employee-select"
                sheetTitle="Select Employee"
                options={employees.map((emp) => ({
                  value: emp.id,
                  label: `${emp.full_name}${emp.emp_code ? ` · ${emp.emp_code}` : ''}`,
                }))}
                value={selectedEmployee?.id || ''}
                onChange={handleSelectEmployee}
                mode="single"
                searchable={true}
                searchPlaceholder="Search employee..."
                placeholder="Select Employee"
              />
            </div>
          )}

          {/* Compact Single-Row Summary Strip (zero counts stay quiet; fits without clipping) */}
          <div className="attendance-emp-stats" aria-label="Employee attendance summary">
            <span className="attendance-emp-stat">{employeeCounts.total}d</span>
            <span className={`attendance-emp-stat attendance-emp-stat--present${employeeCounts.present === 0 ? ' attendance-emp-stat--zero' : ''}`}>
              {employeeCounts.present} P
            </span>
            <span className={`attendance-emp-stat attendance-emp-stat--weekoff${employeeCounts.weekOff === 0 ? ' attendance-emp-stat--zero' : ''}`}>
              {employeeCounts.weekOff} WO
            </span>
            <span className={`attendance-emp-stat attendance-emp-stat--leave${employeeCounts.leave === 0 ? ' attendance-emp-stat--zero' : ''}`}>
              {employeeCounts.leave} L
            </span>
            <span className={`attendance-emp-stat attendance-emp-stat--absent${employeeCounts.absent === 0 ? ' attendance-emp-stat--zero' : ''}`}>
              {employeeCounts.absent} A
            </span>
            <span className={`attendance-emp-stat${employeeCounts.nullCount === 0 ? ' attendance-emp-stat--zero' : ''}`}>
              {employeeCounts.nullCount} —
            </span>
          </div>

          <div className="attendance-mobile-list__items">
            {selectedEmployee && dateRange.map((date) => {
              const record = getCellData(selectedEmployee.id, date);
              const status = record?.attendance_status || 'null';

              return renderAttendanceRow({
                rowKey: date,
                emp: selectedEmployee,
                date,
                record,
                status,
                hasPendingEdit: !!record?.has_pending_edit,
                isPreJoin: isBeforeJoiningDate(date, selectedEmpJoiningDate),
                isPostExit: isAfterExitDate(date, selectedEmpExitDate),
                joiningDate: selectedEmpJoiningDate,
                exitDate: selectedEmpExitDate,
                leftContent: (
                  <div className="attendance-list-item__date">
                    {formatFullDate(date)}
                    {date === todayStr && (
                      <span className="attendance-list-item__today-tag">Today</span>
                    )}
                  </div>
                ),
              });
            })}
          </div>
        </>
      )}
    </div>
  );
};

export default AttendanceMobileList;
