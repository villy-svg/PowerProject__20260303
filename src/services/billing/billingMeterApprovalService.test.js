import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  isSelfSubmission,
  hasCheckerModification,
  computePreviewUnits,
  parseApprovalRpcError,
  billingMeterApprovalService,
} from './billingMeterApprovalService';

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

  it('maps Postgres RPC error markers to clean user-facing codes', () => {
    expect(parseApprovalRpcError(new Error('MAKER_CHECKER_BLOCKED: nope')).code).toBe('MAKER_CHECKER_BLOCKED');
    expect(parseApprovalRpcError(new Error('ALREADY_PROCESSED: This reading is already approved (by Riya).'))).toEqual({
      code: 'ALREADY_PROCESSED',
      message: 'This reading is already approved (by Riya).',
    });
    expect(parseApprovalRpcError(new Error('DUPLICATE_APPROVED_DATE: Duplicate on 2026-12-01')).code).toBe(
      'DUPLICATE_APPROVED_DATE'
    );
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
    });
    expect(res.status).toBe('approved');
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
});
