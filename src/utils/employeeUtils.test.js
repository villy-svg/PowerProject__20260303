import { describe, it, expect, vi } from 'vitest';
import {
  isDecMissing,
  isBankMissing,
  isPanMissing,
  matchesMissingDocFilters,
} from './employeeUtils';

vi.mock('../services/core/supabaseClient', () => ({
  supabase: { from: vi.fn() },
}));

describe('employeeUtils — missing-docs compliance filters', () => {
  const completeEmp = {
    declaration_uploaded: true,
    account_number: '1234567890',
    ifsc_code: 'SBIN0001234',
    account_name: 'Priya Sharma',
    pan_number: 'ABCDE1234F',
  };

  it('detects DEC NA, BANK NA, and PAN NA accurately including whitespace-only strings', () => {
    expect(isDecMissing(completeEmp)).toBe(false);
    expect(isBankMissing(completeEmp)).toBe(false);
    expect(isPanMissing(completeEmp)).toBe(false);

    expect(isDecMissing({ declaration_uploaded: false })).toBe(true);
    expect(isDecMissing({ declaration_uploaded: null })).toBe(true);

    expect(isBankMissing({ ...completeEmp, account_number: '   ' })).toBe(true);
    expect(isBankMissing({ ...completeEmp, ifsc_code: '' })).toBe(true);
    expect(isBankMissing({ ...completeEmp, account_name: null })).toBe(true);

    expect(isPanMissing({ ...completeEmp, pan_number: '   ' })).toBe(true);
    expect(isPanMissing({ ...completeEmp, pan_number: null })).toBe(true);
  });

  it('applies AND semantics across multiple active filter toggles', () => {
    const missingDecAndPan = {
      ...completeEmp,
      declaration_uploaded: false,
      pan_number: '',
    };
    const missingOnlyDec = {
      ...completeEmp,
      declaration_uploaded: false,
    };

    // No filters active → all pass
    expect(matchesMissingDocFilters(completeEmp, {})).toBe(true);
    expect(matchesMissingDocFilters(completeEmp, { decNa: false, bankNa: false, panNa: false })).toBe(true);

    // Single filter
    expect(matchesMissingDocFilters(missingOnlyDec, { decNa: true })).toBe(true);
    expect(matchesMissingDocFilters(completeEmp, { decNa: true })).toBe(false);

    // Combined AND filter: DEC NA + PAN NA
    expect(matchesMissingDocFilters(missingDecAndPan, { decNa: true, panNa: true })).toBe(true);
    expect(matchesMissingDocFilters(missingOnlyDec, { decNa: true, panNa: true })).toBe(false);
    expect(matchesMissingDocFilters(missingDecAndPan, { decNa: true, bankNa: true })).toBe(false);
  });
});
