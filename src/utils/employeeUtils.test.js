import { describe, it, expect, vi } from 'vitest';
import {
  isDecMissing,
  isBankMissing,
  isPanMissing,
  isProMissing,
  matchesMissingDocFilters,
  formatEmployeeNamesForCopy,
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
    avatar_url: 'https://example.com/avatar.jpg',
  };

  it('detects DEC NA, BANK NA, PAN NA, and PRO NA accurately including whitespace-only strings', () => {
    expect(isDecMissing(completeEmp)).toBe(false);
    expect(isBankMissing(completeEmp)).toBe(false);
    expect(isPanMissing(completeEmp)).toBe(false);
    expect(isProMissing(completeEmp)).toBe(false);

    expect(isDecMissing({ declaration_uploaded: false })).toBe(true);
    expect(isDecMissing({ declaration_uploaded: null })).toBe(true);

    expect(isBankMissing({ ...completeEmp, account_number: '   ' })).toBe(true);
    expect(isBankMissing({ ...completeEmp, ifsc_code: '' })).toBe(true);
    expect(isBankMissing({ ...completeEmp, account_name: null })).toBe(true);

    expect(isPanMissing({ ...completeEmp, pan_number: '   ' })).toBe(true);
    expect(isPanMissing({ ...completeEmp, pan_number: null })).toBe(true);

    expect(isProMissing({ ...completeEmp, avatar_url: '   ' })).toBe(true);
    expect(isProMissing({ ...completeEmp, avatar_url: null })).toBe(true);
    expect(matchesMissingDocFilters({ ...completeEmp, avatar_url: '' }, { proNa: true })).toBe(true);
    expect(matchesMissingDocFilters(completeEmp, { proNa: true })).toBe(false);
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

describe('employeeUtils — formatEmployeeNamesForCopy', () => {
  const list = [
    { id: '1', full_name: '  Meera Nair  ', status: 'Active', hub_code: 'BLR-01' },
    { id: '2', full_name: 'Ravi Kumar', status: 'Inactive', hub_code: 'DEL-02' },
    { id: '3', full_name: '', status: 'Active', hub_code: 'BLR-01' },
    { id: '4', full_name: 'Asha Rao', status: 'Active', hub_code: 'BLR-01' },
    { id: '5', full_name: 'Vikram Singh', status: 'Active', hub_code: 'ALL' },
  ];

  it('groups non-empty filtered names by hub code alphabetically with ALL/Unassigned last', () => {
    const result = formatEmployeeNamesForCopy(list, { viewMode: 'list' });
    expect(result).toEqual({
      text: [
        'BLR-01 (2)\n1. Asha Rao\n2. Meera Nair',
        'DEL-02 (1)\n1. Ravi Kumar',
        'ALL (1)\n1. Vikram Singh',
      ].join('\n\n'),
      count: 4,
    });
  });

  it('excludes non-default-visible employees in tree view to match what EmployeeTree displays', () => {
    const result = formatEmployeeNamesForCopy(list, { viewMode: 'tree' });
    expect(result).toEqual({
      text: [
        'BLR-01 (2)\n1. Asha Rao\n2. Meera Nair',
        'ALL (1)\n1. Vikram Singh',
      ].join('\n\n'),
      count: 3,
    });
  });

  it('falls back to Unassigned when hub_code is missing and returns empty when given no employees', () => {
    expect(formatEmployeeNamesForCopy([{ id: '9', full_name: 'Kiran', status: 'Active' }])).toEqual({
      text: 'Unassigned (1)\n1. Kiran',
      count: 1,
    });
    expect(formatEmployeeNamesForCopy([])).toEqual({ text: '', count: 0 });
  });
});
