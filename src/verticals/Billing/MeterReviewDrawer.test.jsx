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

    fireEvent.click(screen.getByRole('button', { name: /^Approve$/i }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(mockReviewReading).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Correction Reason/i), {
      target: { value: 'Photo reads 14675' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Approve$/i }));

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
    expect(screen.getByRole('button', { name: /^Approve$/i })).toBeDisabled();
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

    const approveBtn = await screen.findByRole('button', { name: /^Approve$/i });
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

    fireEvent.click(await screen.findByRole('button', { name: /^Revise$/i }));
    fireEvent.change(screen.getByLabelText(/Revision Note/i), {
      target: { value: 'Glare on last 2 digits' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Request revision/i }));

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
    fireEvent.click(screen.getByRole('button', { name: /^Re-open$/i }));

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
    expect(screen.getByRole('button', { name: /^Approve$/i })).toBeInTheDocument();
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

    // Empty reason is blocked and Reject confirmation uses canonical .sys-btn-danger
    const rejectConfirmBtn = screen.getByRole('button', { name: /Reject reading/i });
    expect(rejectConfirmBtn).toHaveClass('sys-btn-danger');
    fireEvent.click(rejectConfirmBtn);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(mockReviewReading).not.toHaveBeenCalled();

    fireEvent.change(reason, { target: { value: 'Duplicate entry' } });
    fireEvent.click(rejectConfirmBtn);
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
    fireEvent.click(screen.getByRole('button', { name: /^Accept anomaly$/i }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(mockAcceptAnomalies).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Why is this anomaly acceptable/i), {
      target: { value: 'Idle meter over weekend' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Accept anomaly$/i }));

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

  it('keeps footer buttons on the unified ghost/halo contract with max 1 primary CTA', async () => {
    render(
      <MeterReviewDrawer
        reading={SAMPLE_PENDING}
        queue={[SAMPLE_PENDING]}
        partners={PARTNERS}
        user={{ id: 'editor-1', roleId: 'editor' }}
        onClose={vi.fn()}
      />
    );

    const approveBtn = await screen.findByRole('button', { name: /^Approve$/i });
    const rejectBtn = screen.getByRole('button', { name: /^Reject$/i });
    const revisionBtn = screen.getByRole('button', { name: /^Revise$/i });

    expect(approveBtn).toHaveClass('halo-button');
    expect(rejectBtn).toHaveClass('sys-btn-ghost', 'sys-btn-ghost--danger');
    expect(revisionBtn).toHaveClass('sys-btn-ghost');

    const footer = approveBtn.closest('.sys-modal-footer');
    expect(footer).toBeInTheDocument();
    expect(footer).toHaveClass('sys-modal-footer--equal', 'sys-action-bar');
    expect(footer.querySelectorAll('.halo-button')).toHaveLength(1);
  });

  it('hides Accept anomaly for unlisted_meter_flag, suggests matching active hub meter, and approves with meterId', async () => {
    mockGetPrior.mockResolvedValue(null);
    mockReviewReading.mockResolvedValue({
      id: 'r-unlisted',
      meter_id: 'm-bsm04',
      status: 'approved',
    });

    const unlistedReading = {
      ...SAMPLE_PENDING,
      id: 'r-unlisted',
      hub_id: 'h-ypr',
      meter_id: null,
      meter: null,
      entry_type: 'unlisted_meter_flag',
      submitted_reading: 0,
      previous_reading: null,
      units_consumed: null,
      anomaly_flags: ['unlisted_meter_flag'],
      accepted_anomaly_flags: [],
      extra_data: { unlisted_meter_number: '26179520' },
      hub: { id: 'h-ypr', name: 'Yeshwanthpur Hub', hub_code: 'YPR' },
    };

    const activeMeters = [
      {
        id: 'm-bsm04',
        hub_id: 'h-ypr',
        meter_code: '26179520',
        serial_number: '26179520',
        meter_label: 'BSM_04',
        unit: 'kWh',
        multiplier: 1,
        status: 'active',
        default_tentative_partner_id: 'p1',
        default_partner: { id: 'p1', partner_name: 'Battery Smart', partner_code: 'BSM' },
      },
      {
        id: 'm-other-hub',
        hub_id: 'h-other',
        meter_code: '26179520',
        meter_label: 'OTHER',
        status: 'active',
      },
    ];

    render(
      <MeterReviewDrawer
        reading={unlistedReading}
        queue={[unlistedReading]}
        partners={PARTNERS}
        activeMeters={activeMeters}
        user={{ id: 'editor-1', roleId: 'editor' }}
        onClose={vi.fn()}
        onReviewed={vi.fn()}
      />
    );

    // Structural blocker must NOT offer "Accept anomaly"
    expect(screen.queryByRole('button', { name: /Accept anomaly/i })).not.toBeInTheDocument();

    const readingInput = await screen.findByLabelText(/Verified reading/i);
    const approveBtn = screen.getByRole('button', { name: /^Approve$/i });
    expect(readingInput).toBeDisabled();
    expect(approveBtn).toBeDisabled();

    // 1-click match button appears for the exact active meter in YPR
    const matchBtn = screen.getByRole('button', {
      name: /Match found: Link to 26179520 · BSM_04 \(Battery Smart\)/i,
    });
    fireEvent.click(matchBtn);

    expect(readingInput).not.toBeDisabled();
    const linkApproveBtn = screen.getByRole('button', { name: /Link & Approve/i });
    expect(linkApproveBtn).not.toBeDisabled();

    fireEvent.click(linkApproveBtn);
    await waitFor(() => {
      expect(mockReviewReading).toHaveBeenCalledWith(
        expect.objectContaining({
          readingId: 'r-unlisted',
          decision: 'approved',
          approvedReading: 0,
          meterId: 'm-bsm04',
        })
      );
    });
  });

  it('hides Accept anomaly for unable_to_read and lets checker approve once verified reading + reason are entered', async () => {
    mockReviewReading.mockResolvedValue({ ...SAMPLE_PENDING, status: 'approved', approved_reading: 14700 });
    const unableReading = {
      ...SAMPLE_PENDING,
      entry_type: 'unable_to_read',
      submitted_reading: null,
      anomaly_flags: ['unable_to_read'],
    };

    render(
      <MeterReviewDrawer
        reading={unableReading}
        queue={[unableReading]}
        partners={PARTNERS}
        user={{ id: 'editor-1', roleId: 'editor' }}
        onClose={vi.fn()}
      />
    );

    expect(screen.queryByRole('button', { name: /Accept anomaly/i })).not.toBeInTheDocument();
    expect(await screen.findByText(/Marked Unable to Read by operator/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Verified reading/i), { target: { value: '14700' } });
    fireEvent.change(screen.getByLabelText(/Correction reason/i), { target: { value: 'Digits readable on zoom' } });
    fireEvent.click(screen.getByRole('button', { name: /^Approve$/i }));

    await waitFor(() => {
      expect(mockReviewReading).toHaveBeenCalledWith(
        expect.objectContaining({
          readingId: 'r1',
          decision: 'approved',
          approvedReading: 14700,
          reason: 'Digits readable on zoom',
        })
      );
    });
  });

  it('highlights Meter # + Verified reading in primary verify card, shows anomaly tag on top, and keeps Accept anomaly below', async () => {
    const anomalousReading = {
      ...SAMPLE_PENDING,
      anomaly_flags: ['high_spike'],
    };

    render(
      <MeterReviewDrawer
        reading={anomalousReading}
        queue={[anomalousReading]}
        partners={PARTNERS}
        user={{ id: 'editor-1', roleId: 'editor' }}
        onClose={vi.fn()}
      />
    );

    const verifyCard = await screen.findByLabelText(/Primary reading verification/i);
    const readingInput = screen.getByLabelText(/Verified reading/i);
    const meterLabel = screen.getByText(/^Meter #$/i);
    const operatorLabel = screen.getByText(/^Operator$/i);
    const readingLabel = screen.getByText(/Verified reading \(kWh\)/i);
    const meterValue = verifyCard.querySelector('strong');
    expect(meterLabel).toHaveClass('sys-field-label');
    expect(operatorLabel).toHaveClass('sys-field-label');
    expect(readingLabel).toHaveClass('sys-field-label');
    expect(meterValue).toHaveTextContent('MTR-01');
    expect(meterValue).toHaveClass('sys-field-value');
    expect(readingInput).toHaveClass('sys-chip-input');
    expect(verifyCard.contains(readingInput)).toBe(true);
    expect(readingInput).toHaveAttribute('inputmode', 'decimal');
    expect(readingInput).toHaveAttribute('enterkeyhint', 'done');

    // Operator name renders once inside the top 2-col chip without "Submitted by" prefix
    const submitters = document.querySelectorAll('.meter-review-submitter');
    expect(submitters).toHaveLength(1);
    expect(submitters[0]).toHaveTextContent(/^Riya Operator$/);
    expect(submitters[0]).toHaveClass('sys-field-value');

    // Units used & Tentative partner render as flat hairline rows aligned to the same rail
    const summaryRow = screen.getByLabelText(/Reading calculation summary/i);
    expect(summaryRow).toHaveClass('sys-flat-row');

    // Zero duplicate anomaly tags: status appears in top context strip while anomaly text lives once in the anomaly bar
    const metaStrip = document.querySelector('.meter-review-meta-strip');
    expect(metaStrip).not.toHaveTextContent(/High spike/i);
    const acceptBtn = screen.getByRole('button', { name: /Accept anomaly/i });
    expect(acceptBtn).toHaveClass('sys-btn-ghost', 'sys-btn-ghost--warn');
    const anomalyRow = acceptBtn.closest('.meter-review-anomaly-bar');
    expect(anomalyRow.querySelector('.meter-review-anomaly-text')).toHaveTextContent(/High spike/i);

    // Modifying reading surfaces Correction reason inside the same primary verify card directly after Verified reading
    fireEvent.change(readingInput, { target: { value: '14680' } });
    const reasonInput = screen.getByLabelText(/Correction reason/i);
    expect(reasonInput).toHaveAttribute('enterkeyhint', 'done');
    const editableChips = Array.from(verifyCard.querySelectorAll('.sys-chip--editable'));
    expect(editableChips[0].contains(readingInput)).toBe(true);
    expect(editableChips[1].contains(reasonInput)).toBe(true);
  });

  it('opens meter photo fullscreen on tap and closes cleanly via close button or Escape', async () => {
    render(
      <MeterReviewDrawer
        reading={SAMPLE_PENDING}
        queue={[SAMPLE_PENDING]}
        partners={PARTNERS}
        user={{ id: 'editor-1', roleId: 'editor' }}
        onClose={vi.fn()}
      />
    );

    const photoTrigger = await screen.findByRole('button', { name: /Open meter photo fullscreen/i });
    fireEvent.click(photoTrigger);

    const lightbox = screen.getByRole('dialog', { name: /Fullscreen meter photo/i });
    expect(lightbox).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Close fullscreen photo/i }));
    expect(screen.queryByRole('dialog', { name: /Fullscreen meter photo/i })).not.toBeInTheDocument();

    // Re-open and close with Escape
    fireEvent.click(photoTrigger);
    expect(screen.getByRole('dialog', { name: /Fullscreen meter photo/i })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /Fullscreen meter photo/i })).not.toBeInTheDocument();
  });

  it('renders hub code with canonical .hub-badge inside the right verification pane, falls back to em-dash instead of hardcoded Field Operator, and offers JPG download', async () => {
    const readingWithoutName = {
      ...SAMPLE_PENDING,
      submitted_by_name: null,
    };

    render(
      <MeterReviewDrawer
        reading={readingWithoutName}
        queue={[readingWithoutName]}
        partners={PARTNERS}
        user={{ id: 'editor-1', roleId: 'editor' }}
        onClose={vi.fn()}
      />
    );

    const formPane = await screen.findByLabelText(/Reading verification form/i);
    const hubBadge = formPane.querySelector('.meter-review-meta-strip .hub-badge');
    expect(hubBadge).toBeInTheDocument();
    expect(hubBadge).toHaveTextContent('ECT');

    const submitter = formPane.querySelector('.meter-review-submitter');
    expect(submitter).toHaveTextContent('—');
    expect(screen.queryByText(/Field Operator/i)).not.toBeInTheDocument();

    const downloadBtn = await screen.findByRole('button', { name: /Download meter photo as JPG/i });
    await waitFor(() => expect(downloadBtn).not.toBeDisabled());
  });
});
