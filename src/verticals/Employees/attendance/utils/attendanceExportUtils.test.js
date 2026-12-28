import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  sanitizeSpreadsheetCell,
  formatMatrixDateHeader,
  formatISTTime,
  formatMatrixCellCode,
  buildAttendanceExportFilename,
  buildAttendanceMatrixData,
  buildAttendanceDetailedLogData,
  buildAttendanceLargeDistanceData,
  generateAttendanceWorkbookBuffer,
  exportAttendanceBoardToXlsx,
  LARGE_DISTANCE_SHEET_NAME,
} from './attendanceExportUtils';

describe('attendanceExportUtils', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('sanitizeSpreadsheetCell', () => {
    it('neutralizes leading formula characters while preserving safe values', () => {
      expect(sanitizeSpreadsheetCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
      expect(sanitizeSpreadsheetCell('+123456')).toBe("'+123456");
      expect(sanitizeSpreadsheetCell('-10')).toBe("'-10");
      expect(sanitizeSpreadsheetCell('@cmd')).toBe("'@cmd");
      expect(sanitizeSpreadsheetCell('—')).toBe('—');
      expect(sanitizeSpreadsheetCell(42)).toBe(42);
      expect(sanitizeSpreadsheetCell(null)).toBe('');
      expect(sanitizeSpreadsheetCell(undefined)).toBe('');
      expect(sanitizeSpreadsheetCell('Rahul Sharma')).toBe('Rahul Sharma');
    });
  });

  describe('formatMatrixDateHeader & formatISTTime', () => {
    it('formats ISO dates as deterministic DD MMM (ddd) headers', () => {
      expect(formatMatrixDateHeader('2026-12-16')).toBe('16 Dec (Wed)');
      expect(formatMatrixDateHeader('2026-01-04')).toBe('04 Jan (Sun)');
      expect(formatMatrixDateHeader('')).toBe('');
    });

    it('formats UTC ISO timestamps to IST HH:MM', () => {
      // 04:30 UTC -> 10:00 IST
      expect(formatISTTime('2026-12-16T04:30:00Z')).toBe('10:00');
      // 19:00 UTC -> 00:30 IST next day
      expect(formatISTTime('2026-12-16T19:00:00Z')).toBe('00:30');
      expect(formatISTTime(null)).toBe('');
      expect(formatISTTime('invalid-date')).toBe('');
    });
  });

  describe('formatMatrixCellCode', () => {
    it('formats statuses, shifts, and out-of-window cells accurately', () => {
      expect(formatMatrixCellCode({ attendance_status: 'present', shift_type: 'day' }, false)).toBe('P (Day)');
      expect(formatMatrixCellCode({ attendance_status: 'present', shift_type: 'night' }, false)).toBe('P (Night)');
      expect(formatMatrixCellCode({ attendance_status: 'present' }, false)).toBe('P');
      expect(formatMatrixCellCode({ attendance_status: 'week-off' }, false)).toBe('WO');
      expect(formatMatrixCellCode({ attendance_status: 'leave' }, false)).toBe('L');
      expect(formatMatrixCellCode({ attendance_status: 'absent' }, false)).toBe('ABS');
      expect(formatMatrixCellCode({ attendance_status: 'no-show' }, false)).toBe('X');
      expect(formatMatrixCellCode({ attendance_status: 'no-call-no-show' }, false)).toBe('XX');
      expect(formatMatrixCellCode({ attendance_status: 'null' }, false)).toBe('NULL');
      expect(formatMatrixCellCode({ attendance_status: 'null' }, true)).toBe('—');
      // Out-of-window with an explicit legacy record still displays status code
      expect(formatMatrixCellCode({ attendance_status: 'present', shift_type: 'day' }, true)).toBe('P (Day)');
      // Planned-only roster Day/Night shifts are NOT actual attendance — export as unmarked
      expect(
        formatMatrixCellCode({ attendance_status: 'present', shift_type: 'day', is_planned_shift: true }, false)
      ).toBe('NULL');
      expect(
        formatMatrixCellCode({ attendance_status: 'present', shift_type: 'night', is_planned_shift: true }, true)
      ).toBe('—');
    });

    it('never counts planned Day/Night shifts toward Present totals in matrix or detailed log exports', () => {
      const emp = {
        id: 'e-plan',
        emp_code: 'EMP555',
        full_name: 'Planned Worker',
        status: 'Active',
        hire_date: '2026-01-01',
        hub_id: 'h1',
        hubs: { id: 'h1', name: 'Indiranagar', hub_code: 'BLR-01' },
      };
      const getCellData = (_id, date) =>
        date === '2026-12-29'
          ? { attendance_status: 'present', shift_type: 'day', is_planned_shift: true, is_scheduled_only: true }
          : { attendance_status: 'week-off', is_scheduled_only: true };

      const { rows: matrixRows } = buildAttendanceMatrixData({
        employees: [emp],
        dateRange: ['2026-12-29', '2026-12-30'],
        getCellData,
      });
      expect(matrixRows[0]['d_2026-12-29']).toBe('NULL');
      expect(matrixRows[0]['d_2026-12-30']).toBe('WO');
      expect(matrixRows[0].sum_present).toBe(0);
      expect(matrixRows[0].sum_present_day).toBe(0);
      expect(matrixRows[0].sum_unmarked).toBe(1);
      expect(matrixRows[0].sum_week_off).toBe(1);

      const { rows: logRows } = buildAttendanceDetailedLogData({
        employees: [emp],
        dateRange: ['2026-12-29', '2026-12-30'],
        getCellData,
        hubMap: new Map(),
      });
      expect(logRows[0]).toMatchObject({ status_label: 'Not Marked', shift_type: '', source: '' });
      expect(logRows[1]).toMatchObject({ status_label: 'Week-Off', source: 'Scheduled' });
    });
  });

  describe('buildAttendanceExportFilename', () => {
    it('builds clean filenames for range, hub filter, and searched employee', () => {
      expect(
        buildAttendanceExportFilename({ startDate: '2026-12-01', endDate: '2026-12-31' })
      ).toBe('attendance_2026-12-01_to_2026-12-31.xlsx');

      expect(
        buildAttendanceExportFilename({
          startDate: '2026-12-01',
          endDate: '2026-12-31',
          hubLabel: 'BLR-01',
        })
      ).toBe('attendance_BLR-01_2026-12-01_to_2026-12-31.xlsx');

      expect(
        buildAttendanceExportFilename({
          startDate: '2026-12-01',
          endDate: '2026-12-31',
          hubLabel: 'All Hubs',
        })
      ).toBe('attendance_2026-12-01_to_2026-12-31.xlsx');

      expect(
        buildAttendanceExportFilename({
          startDate: '2026-12-01',
          endDate: '2026-12-07',
          employeeName: 'Asha / Verma',
        })
      ).toBe('attendance_Asha_Verma_2026-12-01_to_2026-12-07.xlsx');
    });
  });

  describe('buildAttendanceMatrixData & buildAttendanceDetailedLogData', () => {
    const employees = [
      {
        id: 'e1',
        emp_code: 'EMP001',
        full_name: 'Asha Rao',
        status: 'Active',
        hire_date: '2026-12-02',
        exit_date: '2026-12-04',
        hub_id: 'h1',
        hubs: { id: 'h1', name: 'Koramangala', hub_code: 'BLR-01' },
        departments: { id: 'd1', name: 'Operations', dept_code: 'OPS' },
      },
      {
        id: 'e2',
        emp_code: 'EMP002',
        full_name: '=Malicious Name',
        status: 'Active',
        hire_date: '2026-01-01',
        hub_id: 'h2',
        hubs: { id: 'h2', name: 'Andheri', hub_code: 'MUM-01' },
        departments: { id: 'd1', name: 'Operations', dept_code: 'OPS' },
      },
    ];

    const dateRange = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'];

    const hubMap = new Map([
      ['h1', { id: 'h1', hub_code: 'BLR-01', name: 'Koramangala', lat: 12.9352, lng: 77.6245 }],
      ['h2', { id: 'h2', hub_code: 'MUM-01', name: 'Andheri', lat: 19.1136, lng: 72.8697 }],
      ['h3', { id: 'h3', hub_code: 'BLR-02', name: 'Indiranagar', lat: 12.9784, lng: 77.6408 }],
    ]);

    const geoRecordsMap = new Map([
      [
        'e1_2026-12-02',
        {
          employee_id: 'e1',
          shift_date: '2026-12-02',
          session_logs_data: [
            {
              hub_id: 'h1',
              login_time: '2026-12-02T04:30:00Z',
              logout_time: '2026-12-02T14:30:00Z',
              // Both login (~2224m) and logout (~3336m) exceed 1000m from h1
              login_geolocation: { lat: 12.9552, lng: 77.6245 },
              logout_geolocation: { lat: 12.9652, lng: 77.6245 },
            },
          ],
        },
      ],
      [
        'e2_2026-12-05',
        {
          employee_id: 'e2',
          shift_date: '2026-12-05',
          session_logs_data: [
            {
              hub_id: 'h2',
              login_time: '2026-12-05T16:30:00Z',
              logout_time: null,
              // Close to h2 (~111m — must NOT appear in Large Distance sheet)
              login_geolocation: { lat: 19.1146, lng: 72.8697 },
              logout_geolocation: null,
            },
          ],
        },
      ],
    ]);

    const records = {
      'e1_2026-12-02': {
        attendance_status: 'present',
        shift_type: 'day',
        first_login_time: '2026-12-02T04:30:00Z',
        logout_time: '2026-12-02T14:30:00Z',
        worked_hub_ids: ['h1', 'h3'],
        has_pending_edit: true,
      },
      'e1_2026-12-03': {
        attendance_status: 'week-off',
        is_scheduled_only: true,
        has_pending_edit: false,
      },
      'e1_2026-12-04': {
        attendance_status: 'null',
        has_pending_edit: false,
      },
      'e2_2026-12-01': {
        attendance_status: 'leave',
        marked_source: 'manager_edit',
        has_pending_edit: false,
      },
      'e2_2026-12-02': {
        attendance_status: 'no-show',
        has_pending_edit: false,
      },
      'e2_2026-12-03': {
        attendance_status: 'absent',
        has_pending_edit: false,
      },
      'e2_2026-12-04': {
        attendance_status: 'no-call-no-show',
        has_pending_edit: false,
      },
      'e2_2026-12-05': {
        attendance_status: 'present',
        shift_type: 'night',
        first_login_time: '2026-12-05T16:30:00Z',
        has_pending_edit: false,
      },
    };

    const getCellData = (empId, date) =>
      records[`${empId}_${date}`] || { attendance_status: 'null', has_pending_edit: false };

    it('builds Matrix rows with accurate out-of-window dashes and summary totals', () => {
      const { columns, rows } = buildAttendanceMatrixData({ employees, dateRange, getCellData });

      const headers = columns.map((c) => c.header);
      expect(headers).toContain('02 Dec (Wed)');
      // Verify Present (Day) and Present (Night) appear immediately to the left of Present (Total)
      const totalIdx = headers.indexOf('Present (Total)');
      expect(totalIdx).toBeGreaterThan(1);
      expect(headers.slice(totalIdx - 2, totalIdx + 1)).toEqual([
        'Present (Day)',
        'Present (Night)',
        'Present (Total)',
      ]);
      expect(rows).toHaveLength(2);

      // Employee 1: pre-join Dec 1 = '—', Dec 2 = P (Day), Dec 3 = WO, Dec 4 = NULL, post-exit Dec 5 = '—'
      expect(rows[0]['d_2026-12-01']).toBe('—');
      expect(rows[0]['d_2026-12-02']).toBe('P (Day)');
      expect(rows[0]['d_2026-12-03']).toBe('WO');
      expect(rows[0]['d_2026-12-04']).toBe('NULL');
      expect(rows[0]['d_2026-12-05']).toBe('—');
      expect(rows[0].sum_present_day).toBe(1);
      expect(rows[0].sum_present_night).toBe(0);
      expect(rows[0].sum_present).toBe(1);
      expect(rows[0].sum_week_off).toBe(1);
      expect(rows[0].sum_leave).toBe(0);
      expect(rows[0].sum_absent).toBe(0);
      expect(rows[0].sum_unmarked).toBe(1); // Out-of-window Dec 1 & Dec 5 excluded
      expect(rows[0].sum_pending).toBe(1);

      // Employee 2: formula injection sanitized, 1 night shift present, 3 absent-family statuses aggregated
      expect(rows[1].full_name).toBe("'=Malicious Name");
      expect(rows[1].sum_present_day).toBe(0);
      expect(rows[1].sum_present_night).toBe(1);
      expect(rows[1].sum_present).toBe(1);
      expect(rows[1].sum_leave).toBe(1);
      expect(rows[1].sum_absent).toBe(3);
      expect(rows[1].sum_unmarked).toBe(0);
    });

    it('counts shift-unspecified present records in Present (Total) without inflating Day or Night counts', () => {
      const { rows } = buildAttendanceMatrixData({
        employees: [employees[1]],
        dateRange: ['2026-12-01', '2026-12-02', '2026-12-03'],
        getCellData: (_empId, date) => {
          if (date === '2026-12-01') return { attendance_status: 'present', shift_type: 'day' };
          if (date === '2026-12-02') return { attendance_status: 'present', shift_type: 'night' };
          return { attendance_status: 'present' };
        },
      });

      expect(rows[0].sum_present_day).toBe(1);
      expect(rows[0].sum_present_night).toBe(1);
      expect(rows[0].sum_present).toBe(3);
    });

    it('builds Detailed Log skipping out-of-window unmarked dates and resolving worked hubs, coords, distances & IST times', () => {
      const { rows } = buildAttendanceDetailedLogData({
        employees,
        dateRange,
        getCellData,
        hubMap,
        geoRecordsMap,
      });

      // Employee 1 has 3 in-window dates (Dec 2, 3, 4); Employee 2 has 5 dates -> 8 total rows
      expect(rows).toHaveLength(8);

      const e1Dec2 = rows.find((r) => r.emp_code === 'EMP001' && r.shift_date === '2026-12-02');
      expect(e1Dec2).toMatchObject({
        status_label: 'Present (Day)',
        shift_type: 'Day',
        worked_hubs: 'BLR-01, BLR-02',
        check_in: '10:00',
        check_out: '20:00',
        check_in_coords: '12.95520, 77.62450',
        check_out_coords: '12.96520, 77.62450',
        source: 'Self Check-In',
        pending_edit: 'Yes',
      });
      expect(e1Dec2.check_in_distance_m).toBeGreaterThan(2000);
      expect(e1Dec2.check_out_distance_m).toBeGreaterThan(3000);

      const e1Dec3 = rows.find((r) => r.emp_code === 'EMP001' && r.shift_date === '2026-12-03');
      expect(e1Dec3.source).toBe('Scheduled');
      expect(e1Dec3.check_in_coords).toBe('');
      expect(e1Dec3.check_in_distance_m).toBe('');

      const e1Dec4 = rows.find((r) => r.emp_code === 'EMP001' && r.shift_date === '2026-12-04');
      expect(e1Dec4.status_label).toBe('Not Marked');
      expect(e1Dec4.worked_hubs).toBe('');
    });

    it('builds Large Distance (>1000m) sheet emitting 2 rows when both Log In and Log Out exceed 1000m on same day', () => {
      const { columns, rows } = buildAttendanceLargeDistanceData({
        employees,
        dateRange,
        getCellData,
        hubMap,
        geoRecordsMap,
      });

      expect(columns.map((c) => c.header)).toEqual([
        'Emp Code',
        'Employee Name',
        'Date',
        'Attendance Hub',
        'Log In / Log Out',
        'Distance from Hub (m)',
        'Time (IST)',
        'Coordinates (Lat, Lng)',
      ]);

      // Only e1 Dec 2 has >1000m events (both Log In & Log Out = 2 rows); e2 Dec 5 (~111m) is excluded
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        emp_code: 'EMP001',
        full_name: 'Asha Rao',
        shift_date: '2026-12-02',
        attendance_hub: 'BLR-01',
        event_type: 'Log In',
        event_time: '10:00',
        coordinates: '12.95520, 77.62450',
      });
      expect(rows[0].distance_from_hub_m).toBeGreaterThan(2000);

      expect(rows[1]).toMatchObject({
        emp_code: 'EMP001',
        full_name: 'Asha Rao',
        shift_date: '2026-12-02',
        attendance_hub: 'BLR-01',
        event_type: 'Log Out',
        event_time: '20:00',
        coordinates: '12.96520, 77.62450',
      });
      expect(rows[1].distance_from_hub_m).toBeGreaterThan(3000);
    });

    it('generates a valid three-sheet .xlsx buffer and triggers browser download', async () => {
      const { buffer, largeDistanceCount } = await generateAttendanceWorkbookBuffer({
        employees,
        dateRange,
        getCellData,
        hubMap,
        geoRecordsMap,
      });
      expect(buffer).toBeTruthy();
      expect(buffer.byteLength || buffer.length).toBeGreaterThan(0);
      expect(largeDistanceCount).toBe(2);

      // Verify ExcelJS workbook structure by reading it back
      const excelMod = await import('exceljs');
      const ExcelJS = excelMod.default || excelMod;
      const parsed = new ExcelJS.Workbook();
      await parsed.xlsx.load(buffer);

      expect(parsed.worksheets.map((ws) => ws.name)).toEqual([
        'Attendance Matrix',
        'Detailed Log',
        LARGE_DISTANCE_SHEET_NAME,
      ]);
      expect(parsed.getWorksheet('Attendance Matrix').rowCount).toBe(3); // 1 header + 2 employees
      expect(parsed.getWorksheet('Detailed Log').rowCount).toBe(9); // 1 header + 8 log rows
      expect(parsed.getWorksheet(LARGE_DISTANCE_SHEET_NAME).rowCount).toBe(3); // 1 header + 2 large-distance rows
    });

    it('triggers anchor download with expected filename and guards empty inputs', async () => {
      await expect(
        exportAttendanceBoardToXlsx({
          employees: [],
          dateRange,
          getCellData,
          startDate: '2026-12-01',
          endDate: '2026-12-05',
        })
      ).rejects.toThrow('No employees available to export.');

      const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-url');
      const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      const result = await exportAttendanceBoardToXlsx({
        employees,
        dateRange,
        getCellData,
        hubMap,
        startDate: '2026-12-01',
        endDate: '2026-12-05',
        hubLabel: 'BLR-01',
      });

      expect(result.filename).toBe('attendance_BLR-01_2026-12-01_to_2026-12-05.xlsx');
      expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:mock-url');
    });
  });
});
