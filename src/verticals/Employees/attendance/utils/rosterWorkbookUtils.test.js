import { describe, it, expect } from 'vitest';
import {
  MAX_ROSTER_DAYS,
  ROSTER_SHEET_NAME,
  LEGEND_SHEET_NAME,
  normalizeRosterCode,
  mapRosterRecordToCode,
  isVirtualHub,
  buildRosterDisplayGroups,
  groupEmployeesByHubSections,
  buildRosterTemplateWorkbook,
  parseRosterWorkbook,
} from './rosterWorkbookUtils';

const SAMPLE_EMPLOYEES = [
  {
    id: 'emp-1',
    emp_code: 'PP-101',
    full_name: 'Rahul Sharma',
    hub_id: 'hub-blr',
    hubs: { id: 'hub-blr', hub_code: 'BLR-01', name: 'Indiranagar' },
    hire_date: '2026-01-01',
    exit_date: null,
    is_attendance_exempt: false,
  },
  {
    id: 'emp-2',
    emp_code: 'PP-102',
    full_name: 'Anil Verma',
    hub_id: 'hub-hyd',
    hubs: { id: 'hub-hyd', hub_code: 'HYD-01', name: 'Madhapur' },
    hire_date: '2026-12-30',
    exit_date: null,
    is_attendance_exempt: false,
  },
  {
    id: 'emp-3',
    emp_code: 'PP-103',
    full_name: 'Exempt Exec',
    hub_id: 'hub-blr',
    hubs: { id: 'hub-blr', hub_code: 'BLR-01', name: 'Indiranagar' },
    hire_date: '2025-01-01',
    exit_date: null,
    is_attendance_exempt: true,
  },
  {
    id: 'emp-4',
    emp_code: 'PP-104',
    full_name: 'Exited Staff',
    hub_id: 'hub-blr',
    hubs: { id: 'hub-blr', hub_code: 'BLR-01', name: 'Indiranagar' },
    hire_date: '2025-01-01',
    exit_date: '2026-12-20',
    is_attendance_exempt: false,
  },
];

describe('rosterWorkbookUtils', () => {
  it('normalizes canonical and friendly roster codes and flags invalid entries', () => {
    expect(normalizeRosterCode('d')).toMatchObject({ valid: true, code: 'D' });
    expect(normalizeRosterCode('Night Shift')).toMatchObject({ valid: true, code: 'N' });
    expect(normalizeRosterCode('w/o')).toMatchObject({ valid: true, code: 'WO' });
    expect(normalizeRosterCode('Leave')).toMatchObject({ valid: true, code: 'L' });
    expect(normalizeRosterCode('')).toBeNull();
    expect(normalizeRosterCode('—')).toBeNull();
    expect(normalizeRosterCode('HALF DAY')).toEqual({ valid: false, raw: 'HALF DAY' });
  });

  it('maps stored roster entries back to Excel short codes', () => {
    expect(mapRosterRecordToCode({ attendance_status: 'present', shift_type: 'day' })).toBe('D');
    expect(mapRosterRecordToCode({ attendance_status: 'present', shift_type: 'night' })).toBe('N');
    expect(mapRosterRecordToCode({ attendance_status: 'week-off', shift_type: null })).toBe('WO');
    expect(mapRosterRecordToCode({ attendance_status: 'leave', shift_type: null })).toBe('L');
    expect(mapRosterRecordToCode(null)).toBe('');
  });

  it('groups employees into hub-wise sections for ALL hubs, excluding exempt & previously exited staff', () => {
    const sections = groupEmployeesByHubSections(SAMPLE_EMPLOYEES, '2026-12-29');
    expect(sections).toHaveLength(2);
    expect(sections[0].hubCode).toBe('BLR-01');
    expect(sections[0].employees.map((e) => e.id)).toEqual(['emp-1']);
    expect(sections[1].hubCode).toBe('HYD-01');
    expect(sections[1].employees.map((e) => e.id)).toEqual(['emp-2']);
  });

  it('excludes virtual hubs (MULTI, MULTI-BLR, ALL), flags JM1 rows, and separates JM2/JM3', () => {
    expect(isVirtualHub('MULTI', 'Multi Hub')).toBe(true);
    expect(isVirtualHub('MULTI-BLR', 'Multi BLR')).toBe(true);
    expect(isVirtualHub('ALL', 'All Hubs')).toBe(true);
    expect(isVirtualHub('YPR', 'Yeshwantpur')).toBe(false);

    const mixed = [
      ...SAMPLE_EMPLOYEES,
      { id: 'emp-jm1', emp_code: 'PP-201', full_name: 'JM1 Lead', hub_id: 'hub-blr', hubs: { id: 'hub-blr', hub_code: 'BLR-01', name: 'Indiranagar' }, employee_roles: { role_code: 'JM1' } },
      { id: 'emp-jm2', emp_code: 'PP-202', full_name: 'JM2 Mgr', hub_id: 'hub-multi', hubs: { id: 'hub-multi', hub_code: 'MULTI-BLR', name: 'Multi BLR' }, employee_roles: { role_code: 'JM2' } },
      { id: 'emp-jm3', emp_code: 'PP-203', full_name: 'JM3 Mgr', hub_id: 'hub-all', hubs: { id: 'hub-all', hub_code: 'ALL', name: 'All' }, employee_roles: { role_code: 'JM3' } },
      { id: 'emp-multi', emp_code: 'PP-204', full_name: 'Floater', hub_id: 'hub-multi', hubs: { id: 'hub-multi', hub_code: 'MULTI', name: 'Multi' }, employee_roles: { role_code: 'OP' } },
    ];

    const { hubSections, seniorEmployees } = buildRosterDisplayGroups(mixed, '2026-12-29');
    expect(hubSections.map((s) => s.hubCode)).toEqual(['BLR-01', 'HYD-01']);
    const jm1 = hubSections[0].employees.find((e) => e.id === 'emp-jm1');
    expect(jm1?._isJm1).toBe(true);
    expect(seniorEmployees.map((e) => e.id)).toEqual(['emp-jm2', 'emp-jm3']);
  });

  it('enforces the 15-day maximum template window', async () => {
    await expect(
      buildRosterTemplateWorkbook({
        employees: SAMPLE_EMPLOYEES,
        startDate: '2026-12-29',
        endDate: '2027-01-14', // 17 days
      })
    ).rejects.toThrow(`at most ${MAX_ROSTER_DAYS} days`);
  });

  it('generates an all-hubs sectioned workbook with dropdowns and round-trip parses it cleanly', async () => {
    const existingRosterMap = new Map([
      ['emp-1_2026-12-29', { attendance_status: 'present', shift_type: 'day' }],
      ['emp-1_2026-12-30', { attendance_status: 'week-off', shift_type: null }],
      ['emp-2_2026-12-30', { attendance_status: 'present', shift_type: 'night' }],
      ['emp-2_2026-12-31', { attendance_status: 'leave', shift_type: null }],
    ]);

    const { workbook, sections, dates } = await buildRosterTemplateWorkbook({
      employees: SAMPLE_EMPLOYEES,
      startDate: '2026-12-29',
      endDate: '2026-12-31',
      existingRosterMap,
    });

    expect(sections).toHaveLength(2);
    expect(dates).toEqual(['2026-12-29', '2026-12-30', '2026-12-31']);
    expect(workbook.getWorksheet(ROSTER_SHEET_NAME)).toBeTruthy();
    expect(workbook.getWorksheet(LEGEND_SHEET_NAME)).toBeTruthy();

    // Verify visual layout matches online Roster View: SL NO | Name | Hub | Dates... | Work Days | hidden Emp Code
    const ws = workbook.getWorksheet(ROSTER_SHEET_NAME);
    const headerRow = ws.getRow(3);
    expect(headerRow.getCell(1).value).toBe('SL NO');
    expect(headerRow.getCell(2).value).toBe('Name');
    expect(headerRow.getCell(3).value).toBe('Hub');
    expect(ws.getColumn(8).hidden).toBe(true); // Hidden Emp Code column

    // Verify emp-2 has SL NO = 1 in its hub, '—' on 2026-12-29 (before hire_date 2026-12-30), and dropdown on 2026-12-30
    let emp2Row = null;
    ws.eachRow((row) => {
      if (row.getCell(2).value === 'Anil Verma') emp2Row = row;
    });
    expect(emp2Row).toBeTruthy();
    expect(emp2Row.getCell(1).value).toBe(1);
    expect(emp2Row.getCell(8).value).toBe('PP-102');
    expect(emp2Row.getCell(4).value).toBe('—');
    expect(emp2Row.getCell(5).dataValidation).toMatchObject({
      type: 'list',
      formulae: ['"D,N,WO,L"'],
    });

    // Round-trip parse via writeBuffer -> parseRosterWorkbook
    const buffer = await workbook.xlsx.writeBuffer();
    const parsed = await parseRosterWorkbook({
      arrayBuffer: buffer,
      employees: SAMPLE_EMPLOYEES,
      todayStr: '2026-12-28',
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.dateFrom).toBe('2026-12-29');
    expect(parsed.dateTo).toBe('2026-12-31');
    expect(parsed.counts).toMatchObject({
      total: 4,
      day: 1,
      night: 1,
      weekOff: 1,
      leave: 1,
      employeesCovered: 2,
      hubsCovered: 2,
    });
    expect(parsed.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          employee_id: 'emp-1',
          shift_date: '2026-12-29',
          attendance_status: 'present',
          shift_type: 'day',
        }),
        expect.objectContaining({
          employee_id: 'emp-1',
          shift_date: '2026-12-30',
          attendance_status: 'week-off',
          shift_type: null,
        }),
        expect.objectContaining({
          employee_id: 'emp-2',
          shift_date: '2026-12-30',
          attendance_status: 'present',
          shift_type: 'night',
        }),
        expect.objectContaining({
          employee_id: 'emp-2',
          shift_date: '2026-12-31',
          attendance_status: 'leave',
          shift_type: null,
        }),
      ])
    );
  });

  it('reports invalid cell values as errors and unknown employees as warnings', async () => {
    const { workbook } = await buildRosterTemplateWorkbook({
      employees: SAMPLE_EMPLOYEES,
      startDate: '2026-12-29',
      endDate: '2026-12-30',
    });

    const ws = workbook.getWorksheet(ROSTER_SHEET_NAME);
    ws.eachRow((row) => {
      if (row.getCell(2).value === 'Rahul Sharma') {
        row.getCell(4).value = 'D';
        row.getCell(5).value = 'INVALID_CODE';
      }
    });
    // Row 3 has 2 dates -> Col 6 = Work Days, Col 7 = Emp Code
    ws.addRow([2, 'Ghost Person', 'BLR-01', 'D', 'WO', null, 'PP-999']);

    const buffer = await workbook.xlsx.writeBuffer();
    const parsed = await parseRosterWorkbook({
      arrayBuffer: buffer,
      employees: SAMPLE_EMPLOYEES,
      todayStr: '2026-12-28',
    });

    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0].rawValue).toBe('INVALID_CODE');
    expect(parsed.warnings).toHaveLength(1);
    expect(parsed.warnings[0].empCode).toBe('PP-999');
    expect(parsed.counts.day).toBe(1);
  });
});
