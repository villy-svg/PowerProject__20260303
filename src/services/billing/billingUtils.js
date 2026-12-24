/**
 * Shared pure utility helpers for Billing services.
 * Kept strictly dependency-free to prevent circular imports across Billing modules.
 */

export const BILLING_PHOTOS_BUCKET = 'billing-meter-photos';

const IST_TIMEZONE = 'Asia/Kolkata';

/**
 * Rounds numeric values safely to 3 decimal places.
 * Returns null for null, undefined, empty string, or non-finite inputs.
 */
export const round3 = (val) => {
  if (val === null || val === undefined || (typeof val === 'string' && val.trim() === '')) {
    return null;
  }
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
};

/**
 * Generates an RFC4122 UUID v4 using Web Crypto when available, with a Math.random fallback.
 */
export const generateUuid = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

/**
 * Extracts numeric date/time components in Asia/Kolkata IST (never UTC).
 */
export const getIstDateParts = (now = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  return {
    year: Number(parts.find((p) => p.type === 'year')?.value || now.getFullYear()),
    month: Number(parts.find((p) => p.type === 'month')?.value || now.getMonth() + 1),
    day: Number(parts.find((p) => p.type === 'day')?.value || now.getDate()),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(parts.find((p) => p.type === 'minute')?.value ?? 0),
  };
};

/**
 * Returns today's calendar date in IST (Asia/Kolkata) as strict YYYY-MM-DD.
 */
export const getTodayDateIST = (now = new Date()) => {
  const { year, month, day } = getIstDateParts(now);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

/**
 * Returns the current YYYY-MM billing month in Asia/Kolkata IST (never UTC).
 */
export const getDefaultBillingMonthIST = (now = new Date()) => {
  const { year, month } = getIstDateParts(now);
  return `${year}-${String(month).padStart(2, '0')}`;
};

/**
 * Splits a single CSV or TSV line, respecting quoted fields and escaped quotes in CSV
 * and stripping matching outer quotes from pasted TSV cells (e.g. Excel/Sheets `"1,250"`).
 */
export const splitDelimitedLine = (line = '', delimiter = null) => {
  const str = String(line ?? '');
  const resolvedDelimiter = delimiter ?? (str.includes('\t') ? '\t' : ',');
  if (resolvedDelimiter === '\t') {
    return str.split('\t').map((c) => c.trim().replace(/^"(.*)"$/, '$1'));
  }

  const cells = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === '"') {
      if (inQuotes && str[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === resolvedDelimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
};
