// Read-only, fail-safe 3-day upcoming roster strip shown below Start/End Shift
// on Current Attendance. Uses a 6-hour localStorage cache via rosterService.

import React, { useEffect, useMemo, useState } from 'react';
import { IconCalendar, IconSun, IconMoon, IconCoffee } from '../../../../components/ui/Icons';
import { getTodayISTString, shiftDateString } from '../utils/attendanceDateUtils';
import { fetchMyUpcomingRoster } from '../../../../services/employees/rosterService';
import './UpcomingRosterCard.css';

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatShortDayParts(dateStr, index) {
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  const weekday = index === 0 ? 'Tomorrow' : (DAY_SHORT[utc.getUTCDay()] || '');
  const dayNum = String(utc.getUTCDate()).padStart(2, '0');
  const month = MONTH_SHORT[utc.getUTCMonth()] || '';
  return { primary: weekday, secondary: `${dayNum} ${month}` };
}

function resolveDisplayMeta(entry) {
  if (!entry) {
    return { tone: 'unassigned', label: 'Not Set', shortLabel: 'Not Set', icon: null };
  }
  if (entry.attendance_status === 'week-off') {
    return { tone: 'week-off', label: 'Week-Off', shortLabel: 'Week-Off', icon: IconCoffee };
  }
  if (entry.attendance_status === 'leave') {
    return { tone: 'leave', label: 'Leave', shortLabel: 'Leave', icon: IconCalendar };
  }
  if (entry.attendance_status === 'present' && entry.shift_type === 'night') {
    return { tone: 'night', label: 'Night', shortLabel: 'Night', icon: IconMoon };
  }
  if (entry.attendance_status === 'present') {
    return { tone: 'day', label: 'Day', shortLabel: 'Day', icon: IconSun };
  }
  return { tone: 'unassigned', label: 'Not Set', shortLabel: 'Not Set', icon: null };
}

const UpcomingRosterCard = ({ userId }) => {
  const [entries, setEntries] = useState([]);
  const [isLoading, setIsLoading] = useState(true);

  const todayStr = useMemo(() => getTodayISTString(), []);
  const nextThreeDates = useMemo(
    () => [1, 2, 3].map((offset) => shiftDateString(todayStr, offset)),
    [todayStr]
  );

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
        const rows = await fetchMyUpcomingRoster({ userId, days: 3 });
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

  if (!userId) return null;

  return (
    <section className="upcoming-roster" aria-label="Upcoming 3-day roster">
      <div className="upcoming-roster__header">
        <h3 className="upcoming-roster__title">
          <IconCalendar size={14} strokeWidth={2} />
          <span>Next 3 Days Roster</span>
        </h3>
        {todayMeta && (
          <span className={`upcoming-roster__today-tag upcoming-roster__today-tag--${todayMeta.tone}`}>
            Today: {todayMeta.shortLabel}
          </span>
        )}
      </div>

      <div className="upcoming-roster__grid">
        {nextThreeDates.map((dateStr, idx) => {
          const entry = byDate.get(dateStr) || null;
          const meta = resolveDisplayMeta(entry);
          const StatusIcon = meta.icon;
          const dateParts = formatShortDayParts(dateStr, idx);

          return (
            <div
              key={dateStr}
              className={`upcoming-roster__day upcoming-roster__day--${meta.tone}`}
            >
              <div>
                <div className="upcoming-roster__date-label">{dateParts.primary}</div>
                <div className="upcoming-roster__date-sub">{dateParts.secondary}</div>
              </div>
              <span
                className={`upcoming-roster__status${meta.tone === 'unassigned' ? ' upcoming-roster__status--muted' : ''}`}
              >
                {StatusIcon && <StatusIcon size={13} strokeWidth={2.1} />}
                <span>{isLoading ? '…' : meta.label}</span>
              </span>
            </div>
          );
        })}
      </div>

      <p className="upcoming-roster__footnote">
        Planned schedule only — actual check-in always counts as final attendance.
      </p>
    </section>
  );
};

export default UpcomingRosterCard;
