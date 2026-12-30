// Read-only, fail-safe 7-day compact upcoming roster strip shown below Start/End Shift
// on Current Attendance. Uses a 6-hour localStorage cache via rosterService.

import React, { useEffect, useMemo, useState } from 'react';
import { IconCalendar, IconSun, IconMoon, IconCoffee, IconFile } from '../../../../components/ui/Icons';
import { getTodayISTString, shiftDateString } from '../utils/attendanceDateUtils';
import {
  DEFAULT_UPCOMING_ROSTER_DAYS,
  fetchMyUpcomingRoster,
} from '../../../../services/employees/rosterService';
import { extractShiftTimingLabel, isVirtualHub } from '../utils/rosterWorkbookUtils';
import './UpcomingRosterCard.css';

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_OFFSETS = [1, 2, 3, 4, 5, 6, 7];

const LEGEND_ITEMS = [
  { tone: 'day', code: 'D', label: 'Day' },
  { tone: 'night', code: 'N', label: 'Night' },
  { tone: 'week-off', code: 'WO', label: 'Off' },
  { tone: 'leave', code: 'L', label: 'Leave' },
];

function formatDateLabel(dateStr, todayStr, tomorrowStr) {
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  const weekday = DAY_SHORT[utc.getUTCDay()] || '';
  const dayNum = String(utc.getUTCDate()).padStart(2, '0');
  const month = MONTH_SHORT[utc.getUTCMonth()] || '';
  const prefix = dateStr === todayStr ? 'Today' : dateStr === tomorrowStr ? 'Tomorrow' : weekday;
  return {
    weekday,
    dayNum,
    readable: `${prefix}, ${dayNum} ${month}`,
  };
}

function resolveDisplayMeta(entry) {
  if (!entry) {
    return { tone: 'unassigned', code: '—', label: 'Not Set', shortLabel: 'Not Set', timing: '', crossHubCode: '', icon: null };
  }
  if (entry.attendance_status === 'week-off') {
    return { tone: 'week-off', code: 'WO', label: 'Week-Off', shortLabel: 'WO', timing: '', crossHubCode: '', icon: IconCoffee };
  }
  if (entry.attendance_status === 'leave') {
    return { tone: 'leave', code: 'L', label: 'Leave', shortLabel: 'Leave', timing: '', crossHubCode: '', icon: IconFile };
  }
  if (entry.attendance_status === 'present') {
    const timing = extractShiftTimingLabel(entry.shift_meta);
    const rawHubCode = entry.hub_code ? String(entry.hub_code).trim() : '';
    const isCrossHub = Boolean(
      rawHubCode &&
      !isVirtualHub(rawHubCode, '') &&
      entry.hub_id &&
      (!entry.home_hub_id || String(entry.hub_id) !== String(entry.home_hub_id))
    );
    const crossHubCode = isCrossHub ? rawHubCode : '';
    const hubSuffix = crossHubCode ? ` at ${crossHubCode}` : '';
    const shortHubSuffix = crossHubCode ? ` · ${crossHubCode}` : '';

    if (entry.shift_type === 'night') {
      return {
        tone: 'night',
        code: 'N',
        label: `Night Shift${timing ? ` (${timing})` : ''}${hubSuffix}`,
        shortLabel: `${timing ? `N ${timing}` : 'Night'}${shortHubSuffix}`,
        timing,
        crossHubCode,
        icon: IconMoon,
      };
    }
    return {
      tone: 'day',
      code: 'D',
      label: `Day Shift${timing ? ` (${timing})` : ''}${hubSuffix}`,
      shortLabel: `${timing ? `D ${timing}` : 'Day'}${shortHubSuffix}`,
      timing,
      crossHubCode,
      icon: IconSun,
    };
  }
  return { tone: 'unassigned', code: '—', label: 'Not Set', shortLabel: 'Not Set', timing: '', crossHubCode: '', icon: null };
}

function hasTodayShiftStarted(todayRecord, hasActiveSession, todayStr) {
  if (!todayRecord || String(todayRecord.shift_date || '').slice(0, 10) !== todayStr) {
    return false;
  }
  if (hasActiveSession) return true;
  let sessions = todayRecord.session_logs_data;
  if (typeof sessions === 'string') {
    try { sessions = JSON.parse(sessions); } catch { sessions = []; }
  }
  return Array.isArray(sessions) && sessions.length > 0;
}

const UpcomingRosterCard = ({ userId, todayRecord = null, hasActiveSession = false }) => {
  const [entries, setEntries] = useState([]);
  const [isLoading, setIsLoading] = useState(true);

  const todayStr = useMemo(() => getTodayISTString(), []);
  const nextSevenDates = useMemo(
    () => DAY_OFFSETS.map((offset) => shiftDateString(todayStr, offset)),
    [todayStr]
  );
  const tomorrowStr = nextSevenDates[0];

  useEffect(() => {
    let isMounted = true;
    if (!userId) {
      setEntries([]);
      setIsLoading(false);
      return () => { isMounted = false; };
    }

    const load = async () => {
      setIsLoading(true);
      try {
        const rows = await fetchMyUpcomingRoster({
          userId,
          days: DEFAULT_UPCOMING_ROSTER_DAYS,
        });
        if (isMounted) setEntries(Array.isArray(rows) ? rows : []);
      } catch {
        if (isMounted) setEntries([]);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };

    load();
    return () => { isMounted = false; };
  }, [userId]);

  const byDate = useMemo(() => {
    const map = new Map();
    entries.forEach((row) => {
      if (row?.shift_date) map.set(String(row.shift_date).slice(0, 10), row);
    });
    return map;
  }, [entries]);

  const todayEntry = byDate.get(todayStr) || null;
  const todayMeta = todayEntry ? resolveDisplayMeta(todayEntry) : null;
  const startedToday = hasTodayShiftStarted(todayRecord, hasActiveSession, todayStr);

  const nextShift = useMemo(() => {
    const candidateDates = startedToday ? nextSevenDates : [todayStr, ...nextSevenDates];
    for (const dateStr of candidateDates) {
      const entry = byDate.get(dateStr);
      if (entry?.attendance_status === 'present') {
        const meta = resolveDisplayMeta(entry);
        const dateParts = formatDateLabel(dateStr, todayStr, tomorrowStr);
        const shiftTypeName = entry.shift_type === 'night' ? 'Night' : 'Day';
        return {
          dateStr,
          isToday: dateStr === todayStr,
          dateLabel: dateParts.readable,
          shiftSummary: meta.timing ? `${shiftTypeName} ${meta.timing}` : `${shiftTypeName} Shift`,
          meta,
        };
      }
    }
    return null;
  }, [byDate, startedToday, nextSevenDates, todayStr, tomorrowStr]);

  // Avoid duplicating Today in the header when Next Shift already displays Today
  // or when today's shift is already in progress/completed in the card above.
  const showTodayHeaderTag = Boolean(
    todayMeta &&
    !nextShift?.isToday &&
    (todayMeta.tone === 'week-off' || todayMeta.tone === 'leave')
  );

  if (!userId) return null;

  const NextShiftIcon = nextShift?.meta.icon || null;

  return (
    <section className="upcoming-roster" aria-label="Upcoming 7-day roster">
      <div className="upcoming-roster__header">
        <h3 className="upcoming-roster__title">
          <IconCalendar size={14} strokeWidth={2} />
          <span>Next 7 Days</span>
        </h3>
        {showTodayHeaderTag && (
          <span className={`upcoming-roster__today-tag upcoming-roster__today-tag--${todayMeta.tone}`}>
            Today: {todayMeta.shortLabel}
          </span>
        )}
      </div>

      {!isLoading && nextShift && (
        <div
          className={`upcoming-roster__next upcoming-roster__next--${nextShift.meta.tone}`}
          aria-label={`Next shift: ${nextShift.dateLabel} — ${nextShift.meta.label}`}
        >
          <span className="upcoming-roster__next-icon" aria-hidden="true">
            {NextShiftIcon && <NextShiftIcon size={15} strokeWidth={2.2} />}
          </span>
          <div className="upcoming-roster__next-body">
            <span className="sys-field-label">Next shift</span>
            <span className="sys-field-value upcoming-roster__next-value">
              {nextShift.dateLabel} · {nextShift.shiftSummary}
            </span>
          </div>
          {nextShift.meta.crossHubCode && (
            <span className="upcoming-roster__hub upcoming-roster__hub--lg">
              {nextShift.meta.crossHubCode}
            </span>
          )}
        </div>
      )}

      <div className="upcoming-roster__grid" role="list" aria-label="Next 7 days schedule">
        {nextSevenDates.map((dateStr) => {
          const entry = byDate.get(dateStr) || null;
          const meta = resolveDisplayMeta(entry);
          const StatusIcon = meta.icon;
          const dayParts = formatDateLabel(dateStr, todayStr, tomorrowStr);
          const tileTitle = `${dayParts.readable} — ${isLoading ? 'Loading' : meta.label}`;

          return (
            <div
              key={dateStr}
              role="listitem"
              className={`upcoming-roster__day upcoming-roster__day--${meta.tone}${!isLoading && meta.crossHubCode ? ' upcoming-roster__day--cross-hub' : ''}`}
              title={tileTitle}
              aria-label={tileTitle}
            >
              <span className="upcoming-roster__weekday">{dayParts.weekday}</span>
              <span className="upcoming-roster__day-num">{dayParts.dayNum}</span>
              <span
                className={`upcoming-roster__icon${meta.tone === 'unassigned' ? ' upcoming-roster__icon--muted' : ''}`}
                aria-hidden="true"
              >
                {StatusIcon ? <StatusIcon size={12} strokeWidth={2.2} /> : '·'}
              </span>
              <span
                className={`upcoming-roster__code${meta.tone === 'unassigned' ? ' upcoming-roster__code--muted' : ''}`}
              >
                {isLoading ? '…' : meta.code}
              </span>
              {!isLoading && meta.timing && (
                <span className="upcoming-roster__timing">{meta.timing}</span>
              )}
              {!isLoading && meta.crossHubCode && (
                <span className="upcoming-roster__hub">{meta.crossHubCode}</span>
              )}
            </div>
          );
        })}
      </div>

      <div className="upcoming-roster__legend" aria-hidden="true">
        {LEGEND_ITEMS.map((item) => (
          <span
            key={item.code}
            className={`upcoming-roster__legend-item upcoming-roster__legend-item--${item.tone}`}
          >
            <strong>{item.code}</strong> {item.label}
          </span>
        ))}
      </div>

      <p className="upcoming-roster__footnote">
        Planned schedule only — check-in counts as final.
      </p>
    </section>
  );
};

export default UpcomingRosterCard;
