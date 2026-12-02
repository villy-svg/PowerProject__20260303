import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  toISTDateString,
  buildDateRange,
  shiftDateString,
  buildDefaultShiftTimes,
  getDefaultWeekRange,
  getPresetDateRange,
  getWeekStringFromDate,
  getDatesFromWeekString,
  getEmployeeJoiningDate,
  getEmployeeExitDate,
  getEmployeeEffectiveStartDate,
  isBeforeJoiningDate,
  isAfterExitDate,
  isFutureDateIST,
  formatJoiningDateLabel,
} from './attendanceDateUtils';

describe('attendanceDateUtils', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Wednesday, 2026-04-15 11:30:00 IST (06:00:00 UTC)
    vi.setSystemTime(new Date('2026-04-15T06:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('converts UTC timestamps to IST YYYY-MM-DD including late-UTC midnight rollover', () => {
    expect(toISTDateString(new Date('2026-03-10T10:00:00.000Z'))).toBe('2026-03-10');
    // 19:00 UTC = 00:30 next day in IST (+05:30)
    expect(toISTDateString(new Date('2026-03-10T19:00:00.000Z'))).toBe('2026-03-11');
  });

  it('builds inclusive date ranges across month boundaries and guards empty inputs', () => {
    expect(buildDateRange('2026-01-30', '2026-02-02')).toEqual([
      '2026-01-30',
      '2026-01-31',
      '2026-02-01',
      '2026-02-02',
    ]);
    expect(buildDateRange('2026-04-15', '2026-04-15')).toEqual(['2026-04-15']);
    expect(buildDateRange('', '2026-04-15')).toEqual([]);
    expect(buildDateRange('2026-04-15', null)).toEqual([]);
  });

  it('shifts date strings forward and backward across boundaries', () => {
    expect(shiftDateString('2026-01-31', 1)).toBe('2026-02-01');
    expect(shiftDateString('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('computes default IST login/logout timestamps for day and night shifts', () => {
    expect(buildDefaultShiftTimes('2026-04-15', 'present', 'day')).toEqual({
      loginTime: '2026-04-15T10:00:00+05:30',
      logoutTime: '2026-04-15T20:00:00+05:30',
    });
    expect(buildDefaultShiftTimes('2026-04-30', 'present', 'night')).toEqual({
      loginTime: '2026-04-30T22:00:00+05:30',
      logoutTime: '2026-05-01T08:00:00+05:30',
    });
    expect(buildDefaultShiftTimes('2026-04-15', 'absent', 'day')).toEqual({
      loginTime: null,
      logoutTime: null,
    });
    expect(buildDefaultShiftTimes('2026-04-15', 'present', 'unknown')).toEqual({
      loginTime: null,
      logoutTime: null,
    });
  });

  it('resolves default Mon-Sun week range and preset date ranges deterministically', () => {
    expect(getDefaultWeekRange()).toEqual({
      startDate: '2026-04-13',
      endDate: '2026-04-19',
    });

    expect(getPresetDateRange('this-week')).toEqual({
      startDate: '2026-04-13',
      endDate: '2026-04-19',
    });
    expect(getPresetDateRange('last-14')).toEqual({
      startDate: '2026-04-02',
      endDate: '2026-04-15',
    });
    expect(getPresetDateRange('this-month')).toEqual({
      startDate: '2026-04-01',
      endDate: '2026-04-30',
    });
    expect(getPresetDateRange('last-month')).toEqual({
      startDate: '2026-03-01',
      endDate: '2026-03-31',
    });
    expect(getPresetDateRange('invalid')).toEqual({
      startDate: '',
      endDate: '',
    });
  });

  it('formats ISO week strings and resolves week bounds (including year-boundary ISO weeks)', () => {
    const weekStr = getWeekStringFromDate(new Date('2026-04-15T06:00:00.000Z'));
    expect(weekStr).toBe('2026-W16');
    expect(getDatesFromWeekString('2026-W16')).toEqual({
      from: '2026-04-13',
      to: '2026-04-19',
    });
    // Jan 1 2027 is Friday -> 2027-W01 starts Monday 2027-01-04
    expect(getDatesFromWeekString('2027-W01')).toEqual({
      from: '2027-01-04',
      to: '2027-01-10',
    });
    // 2025-12-29 is Monday of ISO week 2026-W01
    expect(getWeekStringFromDate(new Date('2025-12-29T12:00:00.000Z'))).toBe('2026-W01');
    expect(getDatesFromWeekString('')).toEqual({ from: '', to: '' });
  });

  it('resolves canonical joining date (hire_date > doj) and enforces pre-joining bound', () => {
    expect(getEmployeeJoiningDate({ hire_date: '2026-12-01', doj: '2026-11-15' })).toBe('2026-12-01');
    expect(getEmployeeJoiningDate({ hire_date: null, doj: '2026-11-15' })).toBe('2026-11-15');
    expect(getEmployeeJoiningDate({ hire_date: null, doj: null })).toBeNull();
    expect(getEmployeeJoiningDate(null)).toBeNull();

    // Strictly before joining date is blocked; ON and AFTER joining date are allowed
    expect(isBeforeJoiningDate('2026-11-30', '2026-12-01')).toBe(true);
    expect(isBeforeJoiningDate('2026-12-01', '2026-12-01')).toBe(false);
    expect(isBeforeJoiningDate('2026-12-02', '2026-12-01')).toBe(false);
    // Missing joining date is unconstrained
    expect(isBeforeJoiningDate('2026-11-30', null)).toBe(false);
    expect(isBeforeJoiningDate(null, '2026-12-01')).toBe(false);

    expect(formatJoiningDateLabel('2026-12-01')).toContain('2026');
  });

  it('resolves exit date, effective start date, post-exit bound, and future IST dates', () => {
    expect(getEmployeeExitDate({ exit_date: '2026-12-05' })).toBe('2026-12-05');
    expect(getEmployeeExitDate({ exit_date: null })).toBeNull();
    expect(getEmployeeEffectiveStartDate({ hire_date: '2026-01-01', rejoin_date: '2026-09-01' })).toBe('2026-09-01');
    expect(getEmployeeEffectiveStartDate({ hire_date: '2026-01-01' })).toBe('2026-01-01');

    // ON exit date (Last Working Day) is allowed; strictly AFTER exit date is blocked
    expect(isAfterExitDate('2026-12-05', '2026-12-05')).toBe(false);
    expect(isAfterExitDate('2026-12-04', '2026-12-05')).toBe(false);
    expect(isAfterExitDate('2026-12-06', '2026-12-05')).toBe(true);
    expect(isAfterExitDate('2026-12-06', null)).toBe(false);

    // Fixed IST date check: 2026-12-02T12:00:00Z is 2026-12-02 17:30 IST
    const refNow = new Date('2026-12-02T12:00:00.000Z');
    expect(isFutureDateIST('2026-12-03', refNow)).toBe(true);
    expect(isFutureDateIST('2026-12-02', refNow)).toBe(false);
    expect(isFutureDateIST('2026-12-01', refNow)).toBe(false);
  });
});
