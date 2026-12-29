import { getDefaultBillingMonthIST } from './billingUtils';

// Re-export shared IST helper so billing cycle consumers have one entry point
export { getDefaultBillingMonthIST };

export const BILLING_PERIOD_MODES = [
  { value: 'month', label: 'Single Month' },
  { value: 'last_3m', label: 'Last 3 Months' },
  { value: 'last_6m', label: 'Last 6 Months' },
  { value: 'all', label: 'All Time' },
];

export const shiftMonthStr = (monthStr, deltaMonths) => {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthStr || '').trim());
  const baseYear = match ? Number(match[1]) : Number(getDefaultBillingMonthIST().slice(0, 4));
  const baseMonth = match ? Number(match[2]) : Number(getDefaultBillingMonthIST().slice(5, 7));
  const d = new Date(Date.UTC(baseYear, baseMonth - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

export const formatBillingMonthLabel = (monthStr = '') => {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthStr || '').trim());
  if (!match) return monthStr || 'Unknown';
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
};

/**
 * Maps a reading_date (YYYY-MM-DD) to its logical billing month (YYYY-MM).
 * In 1st-to-1st cycle mode, a reading taken on the 1st of a month closes the
 * previous month (e.g. 2026-12-01 -> 2026-11, 2027-01-01 -> 2026-12).
 */
export const getReadingBillingMonth = (readingDate = '', cycleMode = 'first_to_first') => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(readingDate || '').trim());
  if (!match) return 'unknown';
  const monthKey = `${match[1]}-${match[2]}`;
  if (cycleMode === 'first_to_first' && Number(match[3]) === 1) {
    return shiftMonthStr(monthKey, -1);
  }
  return monthKey;
};

/**
 * Converts a YYYY-MM month string into inclusive { fromDate, toDate } bounds.
 * - calendar (default): YYYY-MM-01 through YYYY-MM-lastDay
 * - first_to_first:     YYYY-MM-02 through nextMonth-01 (so the 1st-of-next-month
 *                       closing reading counts toward this billing month with zero overlap)
 */
export const getMonthDateBounds = (monthStr = '', cycleMode = 'calendar') => {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthStr || '').trim());
  if (!match) {
    const fallback = getDefaultBillingMonthIST();
    return getMonthDateBounds(fallback, cycleMode);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);

  if (cycleMode === 'first_to_first') {
    const nextMonthKey = shiftMonthStr(`${match[1]}-${match[2]}`, 1);
    return {
      fromDate: `${match[1]}-${match[2]}-02`,
      toDate: `${nextMonthKey}-01`,
    };
  }

  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    fromDate: `${match[1]}-${match[2]}-01`,
    toDate: `${match[1]}-${match[2]}-${String(lastDay).padStart(2, '0')}`,
  };
};

/**
 * Resolves inclusive { fromDate, toDate, label } for the Navigator's Period filter.
 */
export const getPeriodDateBounds = ({
  periodMode = 'month',
  billingMonth = '',
  cycleMode = 'first_to_first',
} = {}) => {
  if (periodMode === 'all') {
    return { fromDate: null, toDate: null, label: 'All Time' };
  }
  const anchorMonth = /^\d{4}-\d{2}$/.test(String(billingMonth || '').trim())
    ? billingMonth
    : getDefaultBillingMonthIST();

  if (periodMode === 'last_3m' || periodMode === 'last_6m') {
    const span = periodMode === 'last_6m' ? -5 : -2;
    const startBounds = getMonthDateBounds(shiftMonthStr(anchorMonth, span), cycleMode);
    const endBounds = getMonthDateBounds(anchorMonth, cycleMode);
    return {
      fromDate: startBounds.fromDate,
      toDate: endBounds.toDate,
      label: `${startBounds.fromDate} → ${endBounds.toDate}`,
    };
  }

  const single = getMonthDateBounds(anchorMonth, cycleMode);
  return { ...single, label: `${single.fromDate} → ${single.toDate}` };
};

const GRACE_END_DAY = 3;

const isLiveForCycle = (row) =>
  Boolean(row) && row.status !== 'superseded' && row.status !== 'rejected';

export const compareReadingsChronological = (a, b) => {
  const dCmp = String(a?.reading_date || '').localeCompare(String(b?.reading_date || ''));
  if (dCmp !== 0) return dCmp;
  const sCmp = String(a?.submitted_at || '').localeCompare(String(b?.submitted_at || ''));
  if (sCmp !== 0) return sCmp;
  const cCmp = String(a?.created_at || '').localeCompare(String(b?.created_at || ''));
  if (cCmp !== 0) return cCmp;
  return String(a?.id || '').localeCompare(String(b?.id || ''));
};

/**
 * Returns query fetch bounds and allowed logical YYYY-MM keys for a Navigator period.
 * In `first_to_first` mode, widens the fetch window by -1 day at the start (`YYYY-MM-01`)
 * and +2 days at the end (`nextMonth-03`) so the 1st-to-3rd grace anchor can be resolved
 * deterministically at both boundaries without double-counting across adjacent months.
 */
export const getPeriodFetchBounds = ({
  periodMode = 'month',
  billingMonth = '',
  cycleMode = 'first_to_first',
} = {}) => {
  if (periodMode === 'all') {
    return { fromDate: null, toDate: null, allowedMonths: null };
  }
  const anchorMonth = /^\d{4}-\d{2}$/.test(String(billingMonth || '').trim())
    ? billingMonth
    : getDefaultBillingMonthIST();

  const span = periodMode === 'last_6m' ? 6 : periodMode === 'last_3m' ? 3 : 1;
  const months = [];
  for (let i = span - 1; i >= 0; i -= 1) {
    months.push(shiftMonthStr(anchorMonth, -i));
  }
  const firstMonth = months[0];
  const lastMonth = months[months.length - 1];
  const allowedMonths = new Set(months);

  if (cycleMode === 'first_to_first') {
    const nextMonth = shiftMonthStr(lastMonth, 1);
    return {
      fromDate: `${firstMonth}-01`,
      toDate: `${nextMonth}-0${GRACE_END_DAY}`,
      allowedMonths,
    };
  }

  const startBounds = getMonthDateBounds(firstMonth, 'calendar');
  const endBounds = getMonthDateBounds(lastMonth, 'calendar');
  return {
    fromDate: startBounds.fromDate,
    toDate: endBounds.toDate,
    allowedMonths,
  };
};

/**
 * Assigns every reading to exactly one logical billing month (YYYY-MM).
 * In `first_to_first` mode:
 *  - A live reading on the 1st of a month closes the previous month.
 *  - ONLY if a meter has NO live reading on the 1st, its earliest live reading on the
 *    2nd or 3rd (with a prior reading, not a brand-new baseline) is absorbed as the
 *    closing reading of the previous month and opening reference of the new month.
 * Returns Map<readingKey, monthKey> keyed by `row.id ?? row`.
 */
export const assignReadingBillingMonths = (readings = [], cycleMode = 'first_to_first') => {
  const monthByKey = new Map();
  if (!Array.isArray(readings) || readings.length === 0) return monthByKey;

  if (cycleMode !== 'first_to_first') {
    readings.forEach((r) => {
      if (!r) return;
      monthByKey.set(r.id ?? r, getReadingBillingMonth(r.reading_date, cycleMode));
    });
    return monthByKey;
  }

  const byMeter = new Map();
  readings.forEach((r) => {
    if (!r) return;
    const key = r.id ?? r;
    if (!isLiveForCycle(r) || !r.meter_id) {
      monthByKey.set(key, getReadingBillingMonth(r.reading_date, 'first_to_first'));
      return;
    }
    if (!byMeter.has(r.meter_id)) byMeter.set(r.meter_id, []);
    byMeter.get(r.meter_id).push(r);
  });

  byMeter.forEach((meterRows) => {
    const sorted = [...meterRows].sort(compareReadingsChronological);
    const byCalendarMonth = new Map();
    sorted.forEach((r) => {
      const m = /^(\d{4}-\d{2})-(\d{2})$/.exec(String(r.reading_date || '').trim());
      if (!m) {
        monthByKey.set(r.id ?? r, 'unknown');
        return;
      }
      const calMonth = m[1];
      const day = Number(m[2]);
      if (!byCalendarMonth.has(calMonth)) byCalendarMonth.set(calMonth, []);
      byCalendarMonth.get(calMonth).push({ row: r, day });
    });

    byCalendarMonth.forEach((entries, calMonth) => {
      const prevMonth = shiftMonthStr(calMonth, -1);
      const hasFirstDay = entries.some((e) => e.day === 1);
      let absorbedKey = null;

      if (!hasFirstDay) {
        // Fallback up to 3rd ONLY when no live reading exists on the 1st.
        // Skip brand-new baselines (no prior consumption to close for prevMonth).
        const candidate = entries.find(
          (e) =>
            e.day >= 2 &&
            e.day <= GRACE_END_DAY &&
            e.row.entry_type !== 'baseline' &&
            e.row.previous_reading !== null &&
            e.row.previous_reading !== undefined
        );
        if (candidate) absorbedKey = candidate.row.id ?? candidate.row;
      }

      entries.forEach(({ row, day }) => {
        const key = row.id ?? row;
        if (day === 1 || (absorbedKey !== null && key === absorbedKey)) {
          monthByKey.set(key, prevMonth);
        } else {
          monthByKey.set(key, calMonth);
        }
      });
    });
  });

  return monthByKey;
};

/**
 * Filters a fetched reading list down to the readings whose resolved billing month
 * belongs to the active period (using the 1st-to-3rd grace anchor when `first_to_first`).
 */
export const filterReadingsForPeriod = (
  readings = [],
  { periodMode = 'month', billingMonth = '', cycleMode = 'first_to_first' } = {}
) => {
  const monthByKey = assignReadingBillingMonths(readings, cycleMode);
  const { allowedMonths } = getPeriodFetchBounds({ periodMode, billingMonth, cycleMode });
  if (!allowedMonths) return readings;
  return readings.filter((r) => {
    if (!r) return false;
    return allowedMonths.has(monthByKey.get(r.id ?? r));
  });
};
