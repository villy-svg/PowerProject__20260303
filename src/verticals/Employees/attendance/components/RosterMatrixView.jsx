// One-go read-only hub-wise Roster Matrix for browsing the latest published roster.
// Shows actual physical hubs only (excludes MULTI, MULTI-BLR, ALL, Unassigned),
// lightly highlights JM1 rows, and places JM2/JM3 in a separate unlabeled section.

import React, { useEffect, useMemo, useState } from 'react';
import { IconArrowLeft, IconArrowRight } from '../../../../components/ui/Icons';
import {
  buildDateRange,
  formatReadableDate,
  getDefaultWeekRange,
  shiftDateString,
} from '../utils/attendanceDateUtils';
import {
  buildRosterDisplayGroups,
  mapRosterRecordToCode,
} from '../utils/rosterWorkbookUtils';
import { fetchApprovedRosterMap } from '../../../../services/employees/rosterService';

const DAY_LABELS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const HUB_TONE_COUNT = 6;
const CODE_TONE = { D: 'day', N: 'night', WO: 'wo', L: 'leave' };
const LEGEND_ITEMS = [
  { code: 'D', label: 'Day', tone: 'day' },
  { code: 'N', label: 'Night', tone: 'night' },
  { code: 'WO', label: 'Week-Off', tone: 'wo' },
  { code: 'L', label: 'Leave', tone: 'leave' },
];

function formatColumnHeader(isoDate) {
  const [y, m, d] = String(isoDate).slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return {
    weekday: DAY_LABELS[dt.getUTCDay()] || '',
    dayNum: String(dt.getUTCDate()).padStart(2, '0'),
  };
}

const RosterMatrixRow = ({ emp, index, hubCode, toneClass, dates, rosterMap }) => (
  <tr className={`roster-matrix__row ${toneClass}${emp._isJm1 ? ' roster-matrix__row--jm1' : ''}`}>
    <td className="roster-matrix__td roster-matrix__td--sl">{index + 1}</td>
    <td className="roster-matrix__td roster-matrix__td--name">
      {emp.full_name || emp.name || emp.emp_code}
    </td>
    <td className="roster-matrix__td roster-matrix__td--hub">
      {hubCode ? (
        <span className="roster-matrix__hub-badge">{hubCode}</span>
      ) : (
        <span className="roster-matrix__dash">—</span>
      )}
    </td>
    {dates.map((d) => {
      const code = mapRosterRecordToCode(rosterMap.get(`${emp.id}_${d}`));
      return (
        <td key={d} className="roster-matrix__td roster-matrix__td--day">
          <span className={`roster-matrix__cell roster-matrix__cell--${CODE_TONE[code] || 'empty'}`}>
            {code || '—'}
          </span>
        </td>
      );
    })}
  </tr>
);

const RosterMatrixView = ({
  employees = [],
  initialStartDate = '',
  initialEndDate = '',
  refreshKey = 0,
}) => {
  const defaultWeek = useMemo(() => getDefaultWeekRange(), []);
  const [startDate, setStartDate] = useState(() => initialStartDate || defaultWeek.startDate);
  const [endDate, setEndDate] = useState(() => {
    const start = initialStartDate || defaultWeek.startDate;
    const rawEnd = initialEndDate || defaultWeek.endDate;
    const span = buildDateRange(start, rawEnd);
    return span.length > 0 && span.length <= 14 ? rawEnd : shiftDateString(start, 6);
  });

  const [rosterMap, setRosterMap] = useState(() => new Map());
  const [isLoading, setIsLoading] = useState(true);

  const dates = useMemo(() => buildDateRange(startDate, endDate), [startDate, endDate]);
  const { hubSections, seniorEmployees } = useMemo(
    () => buildRosterDisplayGroups(employees, startDate),
    [employees, startDate]
  );

  useEffect(() => {
    let isMounted = true;
    const load = async () => {
      setIsLoading(true);
      try {
        const map = await fetchApprovedRosterMap(startDate, endDate);
        if (isMounted) setRosterMap(map);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };
    load();
    return () => { isMounted = false; };
  }, [startDate, endDate, refreshKey]);

  const handleShiftRange = (deltaDays) => {
    setStartDate((prev) => shiftDateString(prev, deltaDays));
    setEndDate((prev) => shiftDateString(prev, deltaDays));
  };

  const handleJumpWeek = (offsetWeeks) => {
    const baseStart = shiftDateString(defaultWeek.startDate, offsetWeeks * 7);
    setStartDate(baseStart);
    setEndDate(shiftDateString(baseStart, 6));
  };

  const hasRows = hubSections.length > 0 || seniorEmployees.length > 0;
  const colSpan = 3 + dates.length;

  return (
    <div className="roster-matrix">
      <div className="roster-matrix__toolbar">
        <div className="roster-matrix__nav">
          <button
            type="button"
            className="roster-matrix__nav-btn"
            onClick={() => handleShiftRange(-7)}
            aria-label="Previous week"
            title="Previous week"
          >
            <IconArrowLeft size={14} strokeWidth={2} />
          </button>
          <span className="roster-matrix__range-label">
            {formatReadableDate(startDate)} – {formatReadableDate(endDate)}
          </span>
          <button
            type="button"
            className="roster-matrix__nav-btn"
            onClick={() => handleShiftRange(7)}
            aria-label="Next week"
            title="Next week"
          >
            <IconArrowRight size={14} strokeWidth={2} />
          </button>
        </div>

        <div className="roster-matrix__quick-btns">
          <button type="button" className="roster-modal__preset-btn" onClick={() => handleJumpWeek(0)}>
            This Week
          </button>
          <button type="button" className="roster-modal__preset-btn" onClick={() => handleJumpWeek(1)}>
            Next Week
          </button>
        </div>
      </div>

      <div className="roster-matrix__legend">
        {LEGEND_ITEMS.map((item) => (
          <span key={item.code} className="roster-matrix__legend-item">
            <span className={`roster-matrix__pill roster-matrix__pill--${item.tone}`}>{item.code}</span>
            {item.label}
          </span>
        ))}
        <span className="roster-matrix__legend-item roster-matrix__legend-item--muted">
          {hubSections.length} {hubSections.length === 1 ? 'hub' : 'hubs'}
        </span>
      </div>

      {isLoading ? (
        <div className="roster-matrix__state">Loading published roster…</div>
      ) : !hasRows ? (
        <div className="roster-matrix__state">No active hub employees found for this date window.</div>
      ) : (
        <div className="roster-matrix__table-wrap">
          <table className="roster-matrix__table">
            <thead>
              <tr>
                <th className="roster-matrix__th roster-matrix__th--sl">#</th>
                <th className="roster-matrix__th roster-matrix__th--name">Name</th>
                <th className="roster-matrix__th roster-matrix__th--hub">Hub</th>
                {dates.map((d) => {
                  const { weekday, dayNum } = formatColumnHeader(d);
                  return (
                    <th key={d} className="roster-matrix__th roster-matrix__th--day">
                      <span>{weekday}</span>
                      <span className="roster-matrix__th-sub">{dayNum}</span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {hubSections.map((section, sIdx) => (
                <React.Fragment key={section.hubId || section.hubCode}>
                  {sIdx > 0 && (
                    <tr className="roster-matrix__spacer-row" aria-hidden="true">
                      <td colSpan={colSpan} />
                    </tr>
                  )}
                  {section.employees.map((emp, eIdx) => (
                    <RosterMatrixRow
                      key={emp.id}
                      emp={emp}
                      index={eIdx}
                      hubCode={section.hubCode}
                      toneClass={`roster-matrix__row--tone-${sIdx % HUB_TONE_COUNT}`}
                      dates={dates}
                      rosterMap={rosterMap}
                    />
                  ))}
                </React.Fragment>
              ))}

              {seniorEmployees.length > 0 && (
                <>
                  {hubSections.length > 0 && (
                    <tr className="roster-matrix__divider-row" aria-hidden="true">
                      <td colSpan={colSpan} />
                    </tr>
                  )}
                  {seniorEmployees.map((emp, idx) => (
                    <RosterMatrixRow
                      key={emp.id}
                      emp={emp}
                      index={idx}
                      hubCode={emp._hubCode}
                      toneClass="roster-matrix__row--senior"
                      dates={dates}
                      rosterMap={rosterMap}
                    />
                  ))}
                </>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default RosterMatrixView;
