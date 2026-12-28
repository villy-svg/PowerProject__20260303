import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ANOMALY_FLAG_LABELS,
  BLOCKING_EXCEPTION_FLAGS,
  isBlockingExceptionFlag,
  splitAnomalyFlags,
  findHubMeterByNumber,
  isSelfSubmission,
  hasCheckerModification,
  computePreviewUnits,
  parseApprovalRpcError,
  billingMeterApprovalService,
} from './billingMeterApprovalService';
import {
  clearBillingOfflineCaches,
  getOfflineReadingsRaw,
  setOfflineReadingsRaw,
} from './billingOfflineStore';

const mockRpc = vi.fn();
const mockFrom = vi.fn();
let mockOffline = false;

vi.mock('../core/supabaseClient', () => ({
  supabase: {
    rpc: (...args) => mockRpc(...args),
    from: (...args) => mockFrom(...args),
  },
}));

vi.mock('../core/offlineSnapshotService', () => ({
  isOfflineBypassEnv: () => mockOffline,
}));

describe('billingMeterApprovalService — pure helpers', () => {
  it('detects self-submissions accurately', () => {
    expect(isSelfSubmission({ submitted_by: 'u1' }, 'u1')).toBe(true);
    expect(isSelfSubmission({ submitted_by: 'u1' }, 'u2')).toBe(false);
    expect(isSelfSubmission({ submitted_by: null }, 'u1')).toBe(false);
  });

  it('detects checker modifications on reading value or partner', () => {
    const base = { submitted_reading: 14671, tentative_partner_id: 'p1' };
    expect(hasCheckerModification(base, { approvedReading: 14671, approvedPartnerId: 'p1' })).toBe(false);
    expect(hasCheckerModification(base, { approvedReading: '14671', approvedPartnerId: 'p1' })).toBe(false);
    expect(hasCheckerModification(base, { approvedReading: 14761, approvedPartnerId: 'p1' })).toBe(true);
    expect(hasCheckerModification(base, { approvedReading: 14671, approvedPartnerId: 'p2' })).toBe(true);
  });

  it('computes preview units with multiplier and meter reset handling', () => {
    expect(computePreviewUnits({ approvedReading: 14671, previousReading: 14250, multiplier: 1 })).toBe(421);
    expect(computePreviewUnits({ approvedReading: 100.5, previousReading: 90, multiplier: 2 })).toBe(21);
    expect(computePreviewUnits({ approvedReading: 50, previousReading: 9000, multiplier: 1, isMeterReset: true })).toBeNull();
    expect(computePreviewUnits({ approvedReading: 500, previousReading: null, multiplier: 1 })).toBeNull();
  });

  it('maps all emitted anomaly flags to human-readable labels', () => {
    expect(ANOMALY_FLAG_LABELS.meter_reset).toBe('Meter reset / replaced');
    expect(ANOMALY_FLAG_LABELS.backdated_entry).toBe('Backdated (>7d)');
    expect(ANOMALY_FLAG_LABELS.unable_to_read).toBe('Unable to read');
    expect(ANOMALY_FLAG_LABELS.unlisted_meter_flag).toBe('Unlisted meter');
    expect(ANOMALY_FLAG_LABELS.high_spike).toBeTruthy();
  });

  it('maps Postgres RPC error markers to clean user-facing codes', () => {
    expect(parseApprovalRpcError(new Error('MAKER_CHECKER_BLOCKED: nope')).code).toBe('MAKER_CHECKER_BLOCKED');
    expect(parseApprovalRpcError(new Error('ALREADY_PROCESSED: This reading is already approved (by Riya).'))).toEqual({
      code: 'ALREADY_PROCESSED',
      message: 'This reading is already approved (by Riya).',
    });
    expect(parseApprovalRpcError(new Error('DUPLICATE_APPROVED_DATE: Duplicate on 2026-12-01')).code).toBe(
      'DUPLICATE_APPROVED_DATE'
    );
    expect(parseApprovalRpcError(new Error('BLOCKING_EXCEPTION_NOT_ACCEPTABLE: blocked')).code).toBe(
      'BLOCKING_EXCEPTION_NOT_ACCEPTABLE'
    );
  });

  it('splits data anomalies from structural blocking exceptions and matches active hub meters by code or serial', () => {
    expect(BLOCKING_EXCEPTION_FLAGS.has('unlisted_meter_flag')).toBe(true);
    expect(isBlockingExceptionFlag('unable_to_read')).toBe(true);
    expect(isBlockingExceptionFlag('high_spike')).toBe(false);

    expect(splitAnomalyFlags(['unlisted_meter_flag', 'high_spike', 'unable_to_read', 'zero_consumption'])).toEqual({
      dataAnomalies: ['high_spike', 'zero_consumption'],
      blockingExceptions: ['unlisted_meter_flag', 'unable_to_read'],
    });

    const meters = [
      { id: 'm-ret', meter_code: '26179520', serial_number: '26179520', status: 'spoilt_retired' },
      { id: 'm-act', meter_code: '26179520', serial_number: 'SN-26179520', status: 'active' },
    ];
    expect(findHubMeterByNumber(meters, ' 26179520 ')?.id).toBe('m-act');
    expect(findHubMeterByNumber(meters, 'sn-26179520')?.id).toBe('m-act');
    expect(findHubMeterByNumber(meters, '99999999')).toBeNull();
  });
});

describe('billingMeterApprovalService — RPC integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOffline = false;
  });

  it('calls review_billing_meter_reading RPC with normalized params', async () => {
    mockRpc.mockResolvedValue({ data: { id: 'r1', status: 'approved' }, error: null });

    const res = await billingMeterApprovalService.reviewReading({
      readingId: 'r1',
      decision: 'approved',
      approvedReading: '14675',
      approvedPartnerId: 'p2',
      reason: 'Fixed typo from photo',
      isMeterReset: false,
      allowSelfOverride: false,
    });

    expect(mockRpc).toHaveBeenCalledWith('review_billing_meter_reading', {
      p_reading_id: 'r1',
      p_decision: 'approved',
      p_approved_reading: 14675,
      p_approved_tentative_partner_id: 'p2',
      p_reason: 'Fixed typo from photo',
      p_is_meter_reset: false,
      p_allow_self_override: false,
      p_meter_id: null,
    });
    expect(res.status).toBe('approved');
  });

  it('passes p_meter_id when linking and approving an unlisted meter reading', async () => {
    mockRpc.mockResolvedValue({ data: { id: 'r-unlisted', meter_id: 'm-bsm04', status: 'approved' }, error: null });

    await billingMeterApprovalService.reviewReading({
      readingId: 'r-unlisted',
      decision: 'approved',
      approvedReading: 0,
      approvedPartnerId: 'p-bsm',
      meterId: 'm-bsm04',
    });

    expect(mockRpc).toHaveBeenCalledWith('review_billing_meter_reading', {
      p_reading_id: 'r-unlisted',
      p_decision: 'approved',
      p_approved_reading: 0,
      p_approved_tentative_partner_id: 'p-bsm',
      p_reason: null,
      p_is_meter_reset: null,
      p_allow_self_override: false,
      p_meter_id: 'm-bsm04',
    });
  });

  it('surfaces MAKER_CHECKER_BLOCKED cleanly when RPC rejects self-approval', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'MAKER_CHECKER_BLOCKED: You cannot approve your own meter reading submission.', code: '42501' },
    });

    await expect(
      billingMeterApprovalService.reviewReading({
        readingId: 'r1',
        decision: 'approved',
      })
    ).rejects.toMatchObject({ code: 'MAKER_CHECKER_BLOCKED' });
  });

  it('calls reopen_billing_meter_reading RPC for Master Admin re-open', async () => {
    mockRpc.mockResolvedValue({ data: { id: 'r1', status: 'pending_approval' }, error: null });

    const res = await billingMeterApprovalService.reopenReading({
      readingId: 'r1',
      reason: 'Wrong multiplier applied',
    });

    expect(mockRpc).toHaveBeenCalledWith('reopen_billing_meter_reading', {
      p_reading_id: 'r1',
      p_reason: 'Wrong multiplier applied',
    });
    expect(res.status).toBe('pending_approval');
  });

  it('rejects non-numeric approvedReading strings without calling RPC', async () => {
    await expect(
      billingMeterApprovalService.reviewReading({
        readingId: 'r1',
        decision: 'approved',
        approvedReading: 'abc',
      })
    ).rejects.toThrow('Approved reading must be a valid number.');

    expect(mockRpc).not.toHaveBeenCalled();
  });
});

describe('billingMeterApprovalService — offline reopen & chain refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearBillingOfflineCaches();
    mockOffline = true;
  });

  it('refreshes the following approved reading delta pointer when reopening an approved reading', async () => {
    setOfflineReadingsRaw([
      {
        id: 'rdg-1',
        hub_id: 'offline-hub-ect',
        meter_id: 'offline-meter-1',
        reading_date: '2026-10-01',
        submitted_reading: 1000,
        approved_reading: 1000,
        previous_reading: null,
        units_consumed: null,
        is_meter_reset: false,
        status: 'approved',
        submitted_at: '2026-10-01T10:00:00Z',
      },
      {
        id: 'rdg-2',
        hub_id: 'offline-hub-ect',
        meter_id: 'offline-meter-1',
        reading_date: '2026-11-01',
        submitted_reading: 1300,
        approved_reading: 1300,
        previous_reading: 1000,
        units_consumed: 300,
        is_meter_reset: false,
        status: 'approved',
        submitted_at: '2026-11-01T10:00:00Z',
      },
      {
        id: 'rdg-3',
        hub_id: 'offline-hub-ect',
        meter_id: 'offline-meter-1',
        reading_date: '2026-12-01',
        submitted_reading: 1750,
        approved_reading: 1750,
        previous_reading: 1300,
        units_consumed: 450,
        is_meter_reset: false,
        status: 'approved',
        submitted_at: '2026-12-01T10:00:00Z',
      },
    ]);

    const reopened = await billingMeterApprovalService.reopenReading({
      readingId: 'rdg-2',
      reason: 'Re-checking photo',
      actorUser: { id: 'admin-1', roleId: 'master_admin' },
    });

    expect(reopened.status).toBe('pending_approval');

    const rows = getOfflineReadingsRaw();
    const nextRow = rows.find((r) => r.id === 'rdg-3');
    expect(nextRow.previous_reading).toBe(1000);
    expect(nextRow.units_consumed).toBe(750);
  });

  it('keeps units_consumed null on a following meter-reset reading after reopen', async () => {
    setOfflineReadingsRaw([
      {
        id: 'rdg-a',
        hub_id: 'offline-hub-ect',
        meter_id: 'offline-meter-1',
        reading_date: '2026-10-01',
        submitted_reading: 1000,
        approved_reading: 1000,
        previous_reading: null,
        units_consumed: null,
        is_meter_reset: false,
        status: 'approved',
        submitted_at: '2026-10-01T10:00:00Z',
      },
      {
        id: 'rdg-b',
        hub_id: 'offline-hub-ect',
        meter_id: 'offline-meter-1',
        reading_date: '2026-11-01',
        submitted_reading: 1200,
        approved_reading: 1200,
        previous_reading: 1000,
        units_consumed: 200,
        is_meter_reset: false,
        status: 'approved',
        submitted_at: '2026-11-01T10:00:00Z',
      },
      {
        id: 'rdg-c',
        hub_id: 'offline-hub-ect',
        meter_id: 'offline-meter-1',
        reading_date: '2026-12-01',
        submitted_reading: 50,
        approved_reading: 50,
        previous_reading: 1200,
        units_consumed: null,
        is_meter_reset: true,
        status: 'approved',
        submitted_at: '2026-12-01T10:00:00Z',
      },
    ]);

    await billingMeterApprovalService.reopenReading({
      readingId: 'rdg-b',
      reason: 'Correction needed',
      actorUser: { id: 'admin-1', roleId: 'master_admin' },
    });

    const rows = getOfflineReadingsRaw();
    const resetRow = rows.find((r) => r.id === 'rdg-c');
    expect(resetRow.previous_reading).toBe(1000);
    expect(resetRow.units_consumed).toBeNull();
  });

  it('links an unlisted reading to an active hub meter offline and strips legacy blocking flags', async () => {
    setOfflineReadingsRaw([
      {
        id: 'rdg-unlisted',
        hub_id: 'offline-hub-ect',
        meter_id: null,
        tentative_partner_id: 'offline-partner-inf',
        reading_date: '2026-12-26',
        entry_type: 'unlisted_meter_flag',
        submitted_reading: 0,
        previous_reading: null,
        units_consumed: null,
        is_meter_reset: false,
        anomaly_flags: ['unlisted_meter_flag'],
        accepted_anomaly_flags: ['unlisted_meter_flag'],
        extra_data: { unlisted_meter_number: '24086908' },
        status: 'pending_approval',
        submitted_by: 'op-1',
        submitted_at: '2026-12-26T12:15:00Z',
      },
    ]);

    await expect(
      billingMeterApprovalService.acceptAnomalies({
        readingId: 'rdg-unlisted',
        reason: 'Start reading',
        actorUser: { id: 'ed-1', roleId: 'editor' },
      })
    ).rejects.toThrow(/BLOCKING_EXCEPTION_NOT_ACCEPTABLE/);

    await expect(
      billingMeterApprovalService.reviewReading({
        readingId: 'rdg-unlisted',
        decision: 'approved',
        approvedReading: 0,
        meterId: 'offline-meter-3', // wrong hub (HDI)
        actorUser: { id: 'ed-1', roleId: 'editor' },
      })
    ).rejects.toThrow(/different hub/i);

    const approved = await billingMeterApprovalService.reviewReading({
      readingId: 'rdg-unlisted',
      decision: 'approved',
      approvedReading: 0,
      meterId: 'offline-meter-1',
      actorUser: { id: 'ed-1', roleId: 'editor' },
    });

    expect(approved.status).toBe('approved');
    expect(approved.meter_id).toBe('offline-meter-1');
    expect(approved.entry_type).toBe('standard');
    expect(approved.anomaly_flags).toEqual([]);
    expect(approved.accepted_anomaly_flags).toEqual([]);
  });

  it('preserves blocking exceptions in anomaly_flags when accepting mixed data anomalies offline', async () => {
    setOfflineReadingsRaw([
      {
        id: 'rdg-mixed',
        hub_id: 'offline-hub-ect',
        meter_id: null,
        tentative_partner_id: 'offline-partner-inf',
        reading_date: '2026-12-10',
        entry_type: 'unlisted_meter_flag',
        submitted_reading: 500,
        anomaly_flags: ['unlisted_meter_flag', 'backdated_entry'],
        accepted_anomaly_flags: [],
        status: 'pending_approval',
        submitted_by: 'op-1',
        submitted_at: '2026-12-26T12:15:00Z',
      },
    ]);

    const updated = await billingMeterApprovalService.acceptAnomalies({
      readingId: 'rdg-mixed',
      reason: 'Backdated entry verified',
      actorUser: { id: 'ed-1', roleId: 'editor' },
    });

    expect(updated.accepted_anomaly_flags).toEqual(['backdated_entry']);
    expect(updated.anomaly_flags).toEqual(['unlisted_meter_flag']);
  });

  it('clears stale meter_reset flag when reviewer disables isMeterReset on approval and adds it when enabled', async () => {
    setOfflineReadingsRaw([
      {
        id: 'rdg-prev',
        hub_id: 'offline-hub-ect',
        meter_id: 'offline-meter-1',
        tentative_partner_id: 'offline-partner-inf',
        reading_date: '2026-12-01',
        submitted_reading: 13.8,
        approved_reading: 13.8,
        previous_reading: 0,
        units_consumed: 13.8,
        is_meter_reset: false,
        anomaly_flags: [],
        accepted_anomaly_flags: [],
        status: 'approved',
        submitted_at: '2026-12-01T10:00:00Z',
      },
      {
        id: 'rdg-reset-off',
        hub_id: 'offline-hub-ect',
        meter_id: 'offline-meter-1',
        tentative_partner_id: 'offline-partner-inf',
        reading_date: '2026-12-28',
        submitted_reading: 165,
        previous_reading: 13.8,
        units_consumed: null,
        is_meter_reset: true,
        anomaly_flags: ['meter_reset'],
        accepted_anomaly_flags: [],
        status: 'pending_approval',
        submitted_by: 'op-1',
        submitted_at: '2026-12-28T07:13:00Z',
      },
      {
        id: 'rdg-reset-on',
        hub_id: 'offline-hub-ect',
        meter_id: 'offline-meter-1',
        tentative_partner_id: 'offline-partner-inf',
        reading_date: '2026-12-29',
        submitted_reading: 10,
        previous_reading: 165,
        units_consumed: -155,
        is_meter_reset: false,
        anomaly_flags: ['lower_than_previous'],
        accepted_anomaly_flags: [],
        status: 'pending_approval',
        submitted_by: 'op-1',
        submitted_at: '2026-12-29T07:13:00Z',
      },
    ]);

    const approvedNormal = await billingMeterApprovalService.reviewReading({
      readingId: 'rdg-reset-off',
      decision: 'approved',
      approvedReading: 165,
      isMeterReset: false,
      actorUser: { id: 'ed-1', roleId: 'editor' },
    });

    expect(approvedNormal.is_meter_reset).toBe(false);
    expect(approvedNormal.anomaly_flags).toEqual([]);
    expect(approvedNormal.units_consumed).toBeGreaterThan(0);

    const approvedReset = await billingMeterApprovalService.reviewReading({
      readingId: 'rdg-reset-on',
      decision: 'approved',
      approvedReading: 10,
      isMeterReset: true,
      actorUser: { id: 'ed-1', roleId: 'editor' },
    });

    expect(approvedReset.is_meter_reset).toBe(true);
    expect(approvedReset.units_consumed).toBeNull();
    expect(approvedReset.anomaly_flags).toEqual(['meter_reset']);
  });
});
