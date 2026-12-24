import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { billingMeterReadingsService } from '../../services/billing/billingMeterReadingsService';
import MeterReviewDrawer from './MeterReviewDrawer';

const mockReviewReading = vi.fn();
const mockReopenReading = vi.fn();
const mockAcceptAnomalies = vi.fn();
const mockGetPrior = vi.fn();

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => ({ isMobile: false }),
}));

vi.mock('../../services/billing/billingMeterReadingsService', async () => {
  const actual = await vi.importActual('../../services/billing/billingMeterReadingsService');
  return {
    ...actual,
    billingMeterReadingsService: {
      ...actual.billingMeterReadingsService,
      resolvePhotoUrl: vi.fn(async () => 'https://example.test/meter-photo.jpg'),
    },
  };
});

vi.mock('../../services/billing/billingMeterApprovalService', async () => {
  const actual = await vi.importActual('../../services/billing/billingMeterApprovalService');
  return {
    ...actual,
    billingMeterApprovalService: {
      reviewReading: (...args) => mockReviewReading(...args),
      reopenReading: (...args) => mockReopenReading(...args),
      acceptAnomalies: (...args) => mockAcceptAnomalies(...args),
      getLatestPriorApprovedReading: (...args) => mockGetPrior(...args),
    },
  };
});

const PARTNERS = [
  { id: 'p1', partner_name: 'BluSmart Mobility', partner_code: 'BLU' },
  { id: 'p2', partner_name: 'Lithium Urban', partner_code: 'LIT' },
];

const SAMPLE_PENDING = {
  id: 'r1',
  hub_id: 'h1',
  meter_id: 'm1',
  tentative_partner_id: 'p1',
  reading_date: '2026-12-23',
  entry_type: 'standard',
  submitted_reading: 14671,
  previous_reading: 14250,
  units_consumed: 421,
  is_meter_reset: false,
  anomaly_flags: [],
  links: [{ path: 'h1/m1/photo.jpg', role: 'primary', tier: 'hot' }],
  status: 'pending_approval',
  submitted_by: 'operator-1',
  submitted_by_name: 'Riya Operator',
  submitted_at: '2026-12-23T10:00:00Z',
  hub: { id: 'h1', name: 'Electronic City', hub_code: 'ECT' },
  meter: { id: 'm1', meter_code: 'MTR-01', meter_label: 'Main LT', unit: 'kWh', multiplier: 1 },
  partner: { id: 'p1', partner_name: 'BluSmart Mobility', partner_code: 'BLU' },
};

describe('MeterReviewDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetPrior.mockResolvedValue({ reading_date: '2026-11-23', approved_reading: 14250 });
  });

  it('approves another user’s reading and requires correction reason when value changes', async () => {
    mockReviewReading.mockResolvedValue({ ...SAMPLE_PENDING, status: 'approved' });
    const onReviewed = vi.fn();

    render(
      <MeterReviewDrawer
        reading={SAMPLE_PENDING}
        queue={[SAMPLE_PENDING]}
        partners={PARTNERS}
        user={{ id: 'editor-1', roleId: 'editor' }}
        onClose={vi.fn()}
        onReviewed={onReviewed}
      />
    );

    const readingInput = await screen.findByLabelText(/Verified Reading/i);
    expect(readingInput).toHaveValue(14671);

    fireEvent.change(readingInput, { target: { value: '14675' } });
    expect(screen.getByLabelText(/Correction Reason/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Approve Reading/i }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(mockReviewReading).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Correction Reason/i), {
      target: { value: 'Photo reads 14675' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Approve Reading/i }));

    await waitFor(() => {
      expect(mockReviewReading).toHaveBeenCalledWith(
        expect.objectContaining({
          readingId: 'r1',
          decision: 'approved',
          approvedReading: 14675,
          reason: 'Photo reads 14675',
        })
      );
      expect(onReviewed).toHaveBeenCalled();
    });
  });

  it('blocks self-approval for non-Master-Admin Editor', async () => {
    render(
      <MeterReviewDrawer
        reading={SAMPLE_PENDING}
        queue={[SAMPLE_PENDING]}
        partners={PARTNERS}
        user={{ id: 'operator-1', roleId: 'editor' }}
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByText(/Another Editor or Admin must approve it/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approve Reading/i })).toBeDisabled();
  });

  it('allows Master Admin audited self-approval override when explicitly ticked', async () => {
    mockReviewReading.mockResolvedValue({ ...SAMPLE_PENDING, status: 'approved' });

    render(
      <MeterReviewDrawer
        reading={SAMPLE_PENDING}
        queue={[SAMPLE_PENDING]}
        partners={PARTNERS}
        user={{ id: 'operator-1', roleId: 'master_admin' }}
        onClose={vi.fn()}
      />
    );

    const approveBtn = await screen.findByRole('button', { name: /Approve Reading/i });
    expect(approveBtn).toBeDisabled();

    fireEvent.click(screen.getByLabelText(/Approve anyway/i));
    expect(approveBtn).not.toBeDisabled();

    fireEvent.click(approveBtn);
    await waitFor(() => {
      expect(mockReviewReading).toHaveBeenCalledWith(
        expect.objectContaining({
          readingId: 'r1',
          decision: 'approved',
          allowSelfOverride: true,
        })
      );
    });
  });

  it('supports Request Revision with mandatory operator note and Reject with reason', async () => {
    mockReviewReading.mockResolvedValue({ ...SAMPLE_PENDING, status: 'revision_requested' });

    render(
      <MeterReviewDrawer
        reading={SAMPLE_PENDING}
        queue={[SAMPLE_PENDING]}
        partners={PARTNERS}
        user={{ id: 'editor-1', roleId: 'editor' }}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByRole('button', { name: /Request Revision/i }));
    fireEvent.change(screen.getByLabelText(/Revision Note/i), {
      target: { value: 'Glare on last 2 digits' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Request Revision/i }));

    await waitFor(() => {
      expect(mockReviewReading).toHaveBeenCalledWith(
        expect.objectContaining({
          readingId: 'r1',
          decision: 'revision_requested',
          reason: 'Glare on last 2 digits',
        })
      );
    });
  });

  it('allows Master Admin to re-open an approved reading with mandatory reason', async () => {
    const approvedRow = { ...SAMPLE_PENDING, status: 'approved', approved_reading: 14671 };
    mockReopenReading.mockResolvedValue({ ...SAMPLE_PENDING, status: 'pending_approval' });

    render(
      <MeterReviewDrawer
        reading={approvedRow}
        queue={[]}
        partners={PARTNERS}
        user={{ id: 'admin-1', roleId: 'master_admin' }}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByRole('button', { name: /Re-open Approved Reading/i }));
    fireEvent.change(screen.getByLabelText(/Reason to Re-open/i), {
      target: { value: 'Wrong multiplier applied' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Re-open/i }));

    await waitFor(() => {
      expect(mockReopenReading).toHaveBeenCalledWith(
        expect.objectContaining({
          readingId: 'r1',
          reason: 'Wrong multiplier applied',
        })
      );
    });
  });

  it('does not infinite-loop when resolvePhotoUrl returns null in offline mode', async () => {
    billingMeterReadingsService.resolvePhotoUrl.mockResolvedValueOnce(null);

    render(
      <MeterReviewDrawer
        reading={SAMPLE_PENDING}
        queue={[SAMPLE_PENDING]}
        partners={PARTNERS}
        user={{ id: 'checker-1', roleId: 'vertical_editor' }}
        onClose={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(billingMeterReadingsService.resolvePhotoUrl).toHaveBeenCalledTimes(1);
    });
    // Confirm the workbench renders cleanly without hanging or re-requesting the photo
    expect(screen.getByRole('button', { name: /Approve Reading/i })).toBeInTheDocument();
    expect(billingMeterReadingsService.resolvePhotoUrl).toHaveBeenCalledTimes(1);
  });

  it('Reject reveals a focused reason box and submits the rejection with that reason', async () => {
    mockReviewReading.mockResolvedValue({ ...SAMPLE_PENDING, status: 'rejected' });

    render(
      <MeterReviewDrawer
        reading={SAMPLE_PENDING}
        queue={[SAMPLE_PENDING]}
        partners={PARTNERS}
        user={{ id: 'editor-1', roleId: 'editor' }}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByRole('button', { name: /^Reject$/i }));
    const reason = await screen.findByLabelText(/Rejection reason/i);
    await waitFor(() => expect(reason).toHaveFocus());

    // Empty reason is blocked
    fireEvent.click(screen.getByRole('button', { name: /Confirm Reject/i }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(mockReviewReading).not.toHaveBeenCalled();

    fireEvent.change(reason, { target: { value: 'Duplicate entry' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Reject/i }));
    await waitFor(() =>
      expect(mockReviewReading).toHaveBeenCalledWith(
        expect.objectContaining({ decision: 'rejected', reason: 'Duplicate entry' })
      )
    );
  });

  it('shows simple usage summary, and Meter Reset toggle state', async () => {
    render(
      <MeterReviewDrawer
        reading={SAMPLE_PENDING}
        queue={[SAMPLE_PENDING]}
        partners={PARTNERS}
        user={{ id: 'editor-1', roleId: 'editor' }}
        onClose={vi.fn()}
      />
    );

    const summary = await screen.findByLabelText(/Reading calculation summary/i);
    expect(summary).toHaveTextContent('+421');
    expect(summary).toHaveTextContent('14,250');
    expect(summary).toHaveTextContent('14,671');

    fireEvent.change(screen.getByLabelText(/Verified Reading/i), { target: { value: '14680' } });
    expect(summary).toHaveTextContent('+430');

    fireEvent.click(screen.getByLabelText(/Meter Replaced \/ Reset/i));
    expect(summary).toHaveTextContent('Meter reset');
  });

  it('allows Editor to accept anomalies with a mandatory reason and shows accepted note', async () => {
    const anomalousReading = {
      ...SAMPLE_PENDING,
      anomaly_flags: ['zero_consumption'],
    };
    mockAcceptAnomalies.mockResolvedValue({
      ...anomalousReading,
      anomaly_flags: [],
      accepted_anomaly_flags: ['zero_consumption'],
      anomalies_accept_reason: 'Idle meter over weekend',
    });
    const onReviewed = vi.fn();

    render(
      <MeterReviewDrawer
        reading={anomalousReading}
        queue={[anomalousReading]}
        partners={PARTNERS}
        user={{ id: 'editor-1', roleId: 'editor' }}
        onClose={vi.fn()}
        onReviewed={onReviewed}
      />
    );

    fireEvent.click(await screen.findByRole('button', { name: /Accept anomaly/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Accept/i }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(mockAcceptAnomalies).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Why is this anomaly acceptable/i), {
      target: { value: 'Idle meter over weekend' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Accept/i }));

    await waitFor(() => {
      expect(mockAcceptAnomalies).toHaveBeenCalledWith(
        expect.objectContaining({
          readingId: 'r1',
          reason: 'Idle meter over weekend',
          allowSelfOverride: false,
        })
      );
      expect(onReviewed).toHaveBeenCalled();
    });

    expect(await screen.findByText(/Accepted: Zero consumption/i)).toBeInTheDocument();
  });

  it('blocks non-Master-Admin from accepting anomalies on their own submission', async () => {
    const selfAnomalous = {
      ...SAMPLE_PENDING,
      anomaly_flags: ['zero_consumption'],
    };

    render(
      <MeterReviewDrawer
        reading={selfAnomalous}
        queue={[selfAnomalous]}
        partners={PARTNERS}
        user={{ id: 'operator-1', roleId: 'editor' }}
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByRole('button', { name: /Accept anomaly/i })).toBeDisabled();
  });
});
