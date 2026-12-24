import { describe, it, expect, vi } from 'vitest';
import {
  BILLING_PHOTOS_BUCKET,
  round3,
  generateUuid,
  getIstDateParts,
  getTodayDateIST,
  getDefaultBillingMonthIST,
  splitDelimitedLine,
} from './billingUtils';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('billingUtils', () => {
  it('exposes the canonical meter photos storage bucket name', () => {
    expect(BILLING_PHOTOS_BUCKET).toBe('billing-meter-photos');
  });

  it('rounds finite numeric values to 3 decimals and returns null for empty or non-finite inputs', () => {
    expect(round3(12.3456)).toBe(12.346);
    expect(round3(0.1 + 0.2)).toBe(0.3);
    expect(round3('14671.5004')).toBe(14671.5);
    expect(round3(0)).toBe(0);
    expect(round3(-0.0001)).toBe(0);
    expect(round3(-12.3456)).toBe(-12.346);
    expect(round3(null)).toBeNull();
    expect(round3(undefined)).toBeNull();
    expect(round3('')).toBeNull();
    expect(round3('   ')).toBeNull();
    expect(round3('abc')).toBeNull();
    expect(round3(Number.NaN)).toBeNull();
    expect(round3(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('generates unique UUID v4 values using Web Crypto and fallback paths', () => {
    const first = generateUuid();
    const second = generateUuid();
    expect(first).toMatch(UUID_V4_RE);
    expect(second).toMatch(UUID_V4_RE);
    expect(first).not.toBe(second);

    // Verify fallback path when crypto.randomUUID is unavailable
    const originalCrypto = globalThis.crypto;
    vi.stubGlobal('crypto', {});
    try {
      const fallback = generateUuid();
      expect(fallback).toMatch(UUID_V4_RE);
    } finally {
      vi.stubGlobal('crypto', originalCrypto);
    }
  });

  it('computes IST date parts, YYYY-MM-DD, and YYYY-MM across UTC midnight rollovers', () => {
    // 2026-12-31T18:35:00Z === 2027-01-01 00:05 IST
    const jan1MidnightIST = new Date('2026-12-31T18:35:00Z');
    expect(getIstDateParts(jan1MidnightIST)).toEqual({
      year: 2027,
      month: 1,
      day: 1,
      hour: 0,
      minute: 5,
    });
    expect(getTodayDateIST(jan1MidnightIST)).toBe('2027-01-01');
    expect(getDefaultBillingMonthIST(jan1MidnightIST)).toBe('2027-01');

    // 2026-12-31T18:15:00Z === 2026-12-31 23:45 IST
    const lateDec31IST = new Date('2026-12-31T18:15:00Z');
    expect(getIstDateParts(lateDec31IST)).toEqual({
      year: 2026,
      month: 12,
      day: 31,
      hour: 23,
      minute: 45,
    });
    expect(getTodayDateIST(lateDec31IST)).toBe('2026-12-31');
    expect(getDefaultBillingMonthIST(lateDec31IST)).toBe('2026-12');
  });

  it('splits CSV and TSV lines accurately including quoted commas, escaped quotes, and TSV outer quotes', () => {
    expect(splitDelimitedLine('MTR01,30/11/2026,"1,250",BESCOM,Nov closing')).toEqual([
      'MTR01',
      '30/11/2026',
      '1,250',
      'BESCOM',
      'Nov closing',
    ]);
    expect(splitDelimitedLine('MTR01,"Bay ""A"", Main",100')).toEqual([
      'MTR01',
      'Bay "A", Main',
      '100',
    ]);
    expect(splitDelimitedLine('MTR01\t2026-11-30\t"1,250"\tINF\t24" Screen')).toEqual([
      'MTR01',
      '2026-11-30',
      '1,250',
      'INF',
      '24" Screen',
    ]);
    expect(splitDelimitedLine('MTR02\tSN-02\t\tkVAh\t1.5', '\t')).toEqual([
      'MTR02',
      'SN-02',
      '',
      'kVAh',
      '1.5',
    ]);
    expect(splitDelimitedLine('')).toEqual(['']);
  });
});
