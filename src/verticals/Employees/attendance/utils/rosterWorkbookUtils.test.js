import { describe, it, expect } from 'vitest';
import {
  MAX_ROSTER_DAYS,
  ROSTER_SHEET_NAME,
  LEGEND_SHEET_NAME,
  SHIFT_DROPDOWN_CODES,
  extractShiftTimingLabel,
  normalizeRosterCode,
  mapRosterRecordToCode,
  isVirtualHub,
  buildRosterDisplayGroups,
  groupEmployeesByHubSections,
  buildRosterTemplateWorkbook,
  parseRosterWorkbook,
} from './rosterWorkbookUtils';

const HUB_MAP = new Map([
  ['hub-hdi', { id: 'hub-hdi', hub_code: 'HDI', name: 'Hoodi' }],
  ['hub-kb', { id: 'hub-kb', hub_code: 'KB', name: 'Kanakapura' }],
  ['hub-ypr', { id: 'hub-ypr', hub_code: 'YPR', name: 'Yeshwantpur' }],
  ['hub-multi', { id: 'hub-multi', hub_code: 'MULTI-BLR', name: 'MULTI' }],
]);

const SAMPLE_EMPLOYEES = [
  {
    id: 'emp-1',
    emp_code: 'PP-101',
    full_name: 'Rahul Sharma',
    hub_id: 'hub-hdi',
    hubs: { id: 'hub-hdi', hub_code: 'HDI', name: 'Hoodi' },
    hire_date: '2026-01-01',
    exit_date: null,
    is_attendance_exempt: false,
  },
  {
    id: 'emp-2',
    emp_code: 'PP-102',
    full_name: 'Anil Verma',
    hub_id: 'hub-kb',
    hubs: { id: 'hub-kb', hub_code: 'KB', name: 'Kanakapura' },
    hire_date: '2026-12-30',
    exit_date: null,
    is_attendance_exempt: false,
  },
  {
    id: 'emp-3',
    emp_code: 'PP-103',
    full_name: 'Exempt Exec',
    hub_id: 'hub-hdi',
    hubs: { id: 'hub-hdi', hub_code: 'HDI', name: 'Hoodi' },
    hire_date: '2025-01-01',
    exit_date: null,
    is_attendance_exempt: true,
  },
  {
    id: 'emp-4',
    emp_code: 'PP-104',
    full_name: 'Exited Staff',
    hub_id: 'hub-hdi',
    hubs: { id: 'hub-hdi', hub_code: 'HDI', name: 'Hoodi' },
    hire_date: '2025-01-01',
    exit_date: '2026-12-20',
    is_attendance_exempt: false,
  },
  {
    id: 'emp-jm2',
    emp_code: 'PP-202',
    full_name: 'Vikram Rao',
    hub_id: 'hub-hdi',
    hubs: { id: 'hub-hdi', hub_code: 'HDI', name: 'Hoodi' },
    employee_roles: { role_code: 'JM2' },
    hire_date: '2025-01-01',
    exit_date: null,
    is_attendance_exempt: false,
  },
];

describe('rosterWorkbookUtils', () => {
  it('normalizes 10-hour timed shifts, manual variants, legacy codes, and flags invalid entries', () => {
    expect(SHIFT_DROPDOWN_CODES).toEqual([
      'D 8-18', 'D 9-19', 'D 10-20', 'D 11-21', 'D 12-22',
      'N 19-5M', 'N 20-6M', 'N 21-7M', 'N 22-8M', 'N 23-9M',
      'WO', 'L',
    ]);

    expect(normalizeRosterCode('D 8-18')).toMatchObject({
      valid: true,
      code: 'D 8-18',
      baseCode: 'D',
      def: expect.objectContaining({ attendance_status: 'present', shift_type: 'day' }),
      shift_meta: { slot: 'D 8-18', start: '08:00', end: '18:00' },
    });
    expect(normalizeRosterCode('D 0800-1800')).toMatchObject({ valid: true, code: 'D 8-18', baseCode: 'D' });
    expect(normalizeRosterCode('D 11 to 21')).toMatchObject({ valid: true, code: 'D 11-21', baseCode: 'D' });
    expect(normalizeRosterCode('n 21-7m')).toMatchObject({
      valid: true,
      code: 'N 21-7M',
      baseCode: 'N',
      def: expect.objectContaining({ attendance_status: 'present', shift_type: 'night' }),
      shift_meta: { slot: 'N 21-7M', start: '21:00', end: '07:00' },
    });
    expect(normalizeRosterCode('N 1900-0500')).toMatchObject({ valid: true, code: 'N 19-5M', baseCode: 'N' });
    expect(normalizeRosterCode('d')).toMatchObject({ valid: true, code: 'D', baseCode: 'D', shift_meta: {} });
    expect(normalizeRosterCode('Night Shift')).toMatchObject({ valid: true, code: 'N', baseCode: 'N', shift_meta: {} });
    expect(normalizeRosterCode('w/o')).toMatchObject({ valid: true, code: 'WO', baseCode: 'WO' });
    expect(normalizeRosterCode('Leave')).toMatchObject({ valid: true, code: 'L', baseCode: 'L' });
    expect(normalizeRosterCode('')).toBeNull();
    expect(normalizeRosterCode('—')).toBeNull();
    expect(normalizeRosterCode('D 5-15')).toEqual({ valid: false, raw: 'D 5-15' });
    expect(normalizeRosterCode('HALF DAY')).toEqual({ valid: false, raw: 'HALF DAY' });
    expect(extractShiftTimingLabel({ slot: 'N 21-7M' })).toBe('21-7M');
    expect(extractShiftTimingLabel({})).toBe('');
  });

  it('maps stored roster entries (with or without shift_meta) back to Excel shift codes', () => {
    expect(
      mapRosterRecordToCode({ attendance_status: 'present', shift_type: 'day', shift_meta: { slot: 'D 10-20' } })
    ).toBe('D 10-20');
    expect(
      mapRosterRecordToCode({ attendance_status: 'present', shift_type: 'night', shift_meta: { slot: 'N 23-9M' } })
    ).toBe('N 23-9M');
    expect(mapRosterRecordToCode({ attendance_status: 'present', shift_type: 'day' })).toBe('D');
    expect(mapRosterRecordToCode({ attendance_status: 'present', shift_type: 'night' })).toBe('N');
    expect(mapRosterRecordToCode({ attendance_status: 'week-off', shift_type: null })).toBe('WO');
    expect(mapRosterRecordToCode({ attendance_status: 'leave', shift_type: null })).toBe('L');
    expect(mapRosterRecordToCode(null)).toBe('');
  });

  it('groups employees into hub-wise sections, excludes exempt/exited, and keeps JM2/JM3 home hubs', () => {
    const sections = groupEmployeesByHubSections(SAMPLE_EMPLOYEES, '2026-12-29');
    expect(sections).toHaveLength(2);
    expect(sections[0].hubCode).toBe('HDI');
    expect(sections[0].employees.map((e) => e.id)).toEqual(['emp-1']);
    expect(sections[1].hubCode).toBe('KB');
    expect(sections[1].employees.map((e) => e.id)).toEqual(['emp-2']);

    expect(isVirtualHub('MULTI', 'Multi Hub')).toBe(true);
    expect(isVirtualHub('MULTI-BLR', 'Multi BLR')).toBe(true);
    expect(isVirtualHub('ALL', 'All Hubs')).toBe(true);
    expect(isVirtualHub('YPR', 'Yeshwantpur')).toBe(false);

    const { seniorEmployees } = buildRosterDisplayGroups(SAMPLE_EMPLOYEES, '2026-12-29');
    expect(seniorEmployees).toHaveLength(1);
    expect(seniorEmployees[0]._hubCode).toBe('HDI');
  });

  it('enforces the 15-day maximum template window', async () => {
    await expect(
      buildRosterTemplateWorkbook({
        employees: SAMPLE_EMPLOYEES,
        hubMap: HUB_MAP,
        startDate: '2026-12-29',
        endDate: '2027-01-14',
      })
    ).rejects.toThrow(`at most ${MAX_ROSTER_DAYS} days`);
  });

  it('generates paired Hub|Shift columns, JM2 home hub, Effective Hub Coverage footer, and round-trip parses cross-hub shifts', async () => {
    const existingRosterMap = new Map([
      ['emp-1_2026-12-29', { attendance_status: 'present', shift_type: 'day', hub_id: 'hub-hdi', shift_meta: { slot: 'D 8-18', start: '08:00', end: '18:00' } }],
      ['emp-1_2026-12-30', { attendance_status: 'present', shift_type: 'day', hub_id: 'hub-kb', shift_meta: { slot: 'D 10-20', start: '10:00', end: '20:00' } }],
      ['emp-1_2026-12-31', { attendance_status: 'week-off', shift_type: null, hub_id: 'hub-hdi', shift_meta: {} }],
      ['emp-2_2026-12-30', { attendance_status: 'present', shift_type: 'night', hub_id: 'hub-kb', shift_meta: { slot: 'N 21-7M', start: '21:00', end: '07:00' } }],
      ['emp-2_2026-12-31', { attendance_status: 'leave', shift_type: null, hub_id: 'hub-kb', shift_meta: {} }],
      ['emp-jm2_2026-12-30', { attendance_status: 'present', shift_type: 'day', hub_id: 'hub-ypr', shift_meta: { slot: 'D 11-21', start: '11:00', end: '21:00' } }],
    ]);

    const { workbook, sections, dates } = await buildRosterTemplateWorkbook({
      employees: SAMPLE_EMPLOYEES,
      hubMap: HUB_MAP,
      startDate: '2026-12-29',
      endDate: '2026-12-31',
      existingRosterMap,
    });

    expect(sections).toHaveLength(2);
    expect(dates).toEqual(['2026-12-29', '2026-12-30', '2026-12-31']);

    const ws = workbook.getWorksheet(ROSTER_SHEET_NAME);
    const legendWs = workbook.getWorksheet(LEGEND_SHEET_NAME);
    expect(ws).toBeTruthy();
    expect(legendWs).toBeTruthy();

    // Row 3 = main headers; Row 4 = Hub | Shift sub-headers; Col 10 = Work Days; Col 11 = hidden Emp Code
    expect(ws.getRow(3).getCell(1).value).toBe('SL NO');
    expect(ws.getRow(3).getCell(2).value).toBe('Name');
    expect(ws.getRow(3).getCell(3).value).toBe('Home');
    expect(ws.getRow(4).getCell(4).value).toBe('Hub');
    expect(ws.getRow(4).getCell(5).value).toBe('Shift');
    expect(ws.getColumn(11).hidden).toBe(true);

    // Verify Rahul (HDI) has cross-hub KB on 2026-12-30 (Col 6 = Hub, Col 7 = Shift)
    let rahulRow = null;
    let jm2Row = null;
    let anilRow = null;
    let hdiEffectiveRow = null;
    ws.eachRow((row) => {
      const name = row.getCell(2).value;
      if (name === 'Rahul Sharma') rahulRow = row;
      if (name === 'Vikram Rao') jm2Row = row;
      if (name === 'Anil Verma') anilRow = row;
      if (row.getCell(1).value === 'HDI Effective') hdiEffectiveRow = row;
    });

    expect(rahulRow.getCell(6).value).toBe('KB');
    expect(rahulRow.getCell(7).value).toBe('D 10-20');
    expect(rahulRow.getCell(6).dataValidation.formulae[0]).toContain(`'${LEGEND_SHEET_NAME}'!$F$2:`);
    expect(rahulRow.getCell(7).dataValidation.formulae[0]).toBe(`'${LEGEND_SHEET_NAME}'!$E$2:$E$13`);

    // Verify JM2 has home hub pre-populated on 2026-12-29 (Col 4) and cross-hub YPR on 2026-12-30 (Col 6)
    expect(jm2Row.getCell(3).value).toBe('HDI');
    expect(jm2Row.getCell(4).value).toBe('HDI');
    expect(jm2Row.getCell(6).value).toBe('YPR');

    // Verify Anil (hire_date 2026-12-30) has '—' in both Hub & Shift cols on 2026-12-29
    expect(anilRow.getCell(4).value).toBe('—');
    expect(anilRow.getCell(5).value).toBe('—');

    // Verify Effective Hub Coverage footer uses COUNTIFS formulas
    expect(hdiEffectiveRow).toBeTruthy();
    expect(hdiEffectiveRow.getCell(4).value.formula).toContain('COUNTIFS(');
    expect(hdiEffectiveRow.getCell(4).value.formula).toContain('"HDI"');

    // Round-trip parse via writeBuffer -> parseRosterWorkbook
    const buffer = await workbook.xlsx.writeBuffer();
    const parsed = await parseRosterWorkbook({
      arrayBuffer: buffer,
      employees: SAMPLE_EMPLOYEES,
      hubMap: HUB_MAP,
      todayStr: '2026-12-28',
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.counts).toMatchObject({
      total: 6,
      day: 3,
      night: 1,
      weekOff: 1,
      leave: 1,
      crossHub: 2,
      employeesCovered: 3,
      hubsCovered: 3,
    });
    expect(parsed.crossHubShifts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          employeeId: 'emp-1',
          date: '2026-12-30',
          slot: 'D 10-20',
          fromHubCode: 'HDI',
          toHubCode: 'KB',
        }),
        expect.objectContaining({
          employeeId: 'emp-jm2',
          date: '2026-12-30',
          slot: 'D 11-21',
          fromHubCode: 'HDI',
          toHubCode: 'YPR',
        }),
      ])
    );
    expect(parsed.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          employee_id: 'emp-1',
          shift_date: '2026-12-30',
          attendance_status: 'present',
          shift_type: 'day',
          hub_id: 'hub-kb',
          shift_meta: { slot: 'D 10-20', start: '10:00', end: '20:00' },
        }),
        expect.objectContaining({
          employee_id: 'emp-2',
          shift_date: '2026-12-30',
          attendance_status: 'present',
          shift_type: 'night',
          hub_id: 'hub-kb',
          shift_meta: { slot: 'N 21-7M', start: '21:00', end: '07:00' },
        }),
      ])
    );
  });

  it('reports invalid shift values and unknown hub codes as blocking errors, and skips unknown employees', async () => {
    const { workbook } = await buildRosterTemplateWorkbook({
      employees: SAMPLE_EMPLOYEES,
      hubMap: HUB_MAP,
      startDate: '2026-12-29',
      endDate: '2026-12-30',
    });

    const ws = workbook.getWorksheet(ROSTER_SHEET_NAME);
    ws.eachRow((row) => {
      if (row.getCell(2).value === 'Rahul Sharma') {
        row.getCell(4).value = 'UNKNOWN_HUB';
        row.getCell(5).value = 'D 8-18';
        row.getCell(6).value = 'HDI';
        row.getCell(7).value = 'INVALID_CODE';
      }
      if (row.getCell(2).value === 'Vikram Rao') {
        // WO ignores hub cell even if it were changed
        row.getCell(4).value = 'KB';
        row.getCell(5).value = 'WO';
      }
    });
    // 2 dates -> Col 8 = Work Days, Col 9 = hidden Emp Code
    ws.addRow([2, 'Ghost Person', 'HDI', 'HDI', 'D 8-18', 'HDI', 'WO', null, 'PP-999']);

    const buffer = await workbook.xlsx.writeBuffer();
    const parsed = await parseRosterWorkbook({
      arrayBuffer: buffer,
      employees: SAMPLE_EMPLOYEES,
      hubMap: HUB_MAP,
      todayStr: '2026-12-28',
    });

    expect(parsed.errors).toHaveLength(2);
    expect(parsed.errors.map((e) => e.rawValue)).toEqual(['UNKNOWN_HUB', 'INVALID_CODE']);
    expect(parsed.warnings).toHaveLength(1);
    expect(parsed.warnings[0].empCode).toBe('PP-999');
    expect(parsed.counts.weekOff).toBe(1);
    expect(parsed.counts.crossHub).toBe(0);
  });

  it('excludes inactive hubs from dropdowns/coverage and deduplicates crossHubShifts on duplicate employee rows', async () => {
    const hubMapWithInactive = new Map([
      ...HUB_MAP.entries(),
      ['hub-old', { id: 'hub-old', hub_code: 'OLD', name: 'Closed Hub', status: 'inactive' }],
    ]);
    const { workbook } = await buildRosterTemplateWorkbook({
      employees: SAMPLE_EMPLOYEES,
      hubMap: hubMapWithInactive,
      startDate: '2026-12-29',
      endDate: '2026-12-29',
    });

    const legendWs = workbook.getWorksheet(LEGEND_SHEET_NAME);
    const hubCodesInLegend = [];
    for (let r = 2; r <= legendWs.rowCount; r += 1) {
      const val = legendWs.getRow(r).getCell(6).value;
      if (val) hubCodesInLegend.push(val);
    }
    expect(hubCodesInLegend).not.toContain('OLD');

    // Duplicate employee row: first row assigns cross-hub KB, second row reverts to native HDI
    const ws = workbook.getWorksheet(ROSTER_SHEET_NAME);
    ws.eachRow((row) => {
      if (row.getCell(2).value === 'Rahul Sharma') {
        row.getCell(4).value = 'KB';
        row.getCell(5).value = 'D 8-18';
      }
    });
    // 1 date -> Col 6 = Work Days, Col 7 = hidden Emp Code
    ws.addRow([99, 'Rahul Sharma', 'HDI', 'HDI', 'D 9-19', null, 'PP-101']);

    const buffer = await workbook.xlsx.writeBuffer();
    const parsed = await parseRosterWorkbook({
      arrayBuffer: buffer,
      employees: SAMPLE_EMPLOYEES,
      hubMap: hubMapWithInactive,
      todayStr: '2026-12-28',
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.counts.total).toBe(1);
    expect(parsed.counts.crossHub).toBe(0);
    expect(parsed.crossHubShifts).toEqual([]);
    expect(parsed.entries[0]).toMatchObject({
      employee_id: 'emp-1',
      hub_id: 'hub-hdi',
      shift_meta: { slot: 'D 9-19', start: '09:00', end: '19:00' },
    });
  });
});
