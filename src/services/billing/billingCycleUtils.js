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
