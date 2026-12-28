import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import MeterHistoryModal from './MeterHistoryModal';

const mockGetHistory = vi.fn();
const mockGetEvents = vi.fn();
const mockRecalculate = vi.fn();

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => ({ isMobile: false }),
}));

vi.mock('./hooks/useSignedMeterPhoto', () => ({
  useSignedMeterPhoto: () => ({ url: null, loading: false, error: '' }),
}));

vi.mock('../../services/billing/billingMeterReadingsService', async () => {
  const actual = await vi.importActual('../../services/billing/billingMeterReadingsService');
  return {
    ...actual,
    billingMeterReadingsService: {
      ...actual.billingMeterReadingsService,
      listMeterHistory: (...args) => mockGetHistory(...args),
      listReadingEvents: (...args) => mockGetEvents(...args),
      recalculateMeterChain: (...args) => mockRecalculate(...args),
    },
  };
});

const SAMPLE_METER = {
  id: 'm1',
  meter_code: 'MTR-01',
  meter_label: 'Main LT',
  unit: 'kWh',
  multiplier: 1,
  hub: { hub_code: 'ECT', name: 'Electronic City' },
};

const SAMPLE_READING = {
  id: 'r1',
  reading_date: '2026-12-27',
  submitted_reading: 14671,
  approved_reading: 14671,
  units_consumed: 421,
  status: 'approved',
  links: [],
  partner: { partner_code: 'BLU', partner_name: 'BluSmart' },
};

describe('MeterHistoryModal footer actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetHistory.mockResolvedValue([SAMPLE_READING]);
    mockGetEvents.mockResolvedValue([]);
    mockRecalculate.mockResolvedValue({ updated_count: 1 });
  });

  it('renders Close (ghost) and Recalculate Units (single halo primary) in locked meter-history-footer for Master Admin', async () => {
    const onClose = vi.fn();
    render(
      <MeterHistoryModal
        meter={SAMPLE_METER}
        isMasterAdmin={true}
        onClose={onClose}
      />
    );

    const recalcBtn = await screen.findByRole('button', { name: /^Recalculate Units$/i });
    const closeBtn = screen.getByRole('button', { name: /^Close$/i });

    expect(closeBtn).toHaveClass('sys-btn-ghost');
    expect(recalcBtn).toHaveClass('halo-button');

    const footer = closeBtn.closest('.modal-footer.meter-history-footer.sys-action-bar');
    expect(footer).toBeInTheDocument();
    expect(footer.querySelectorAll('.halo-button')).toHaveLength(1);

    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('hides Recalculate Units for non-Master Admin and keeps Close as ghost', async () => {
    render(
      <MeterHistoryModal
        meter={SAMPLE_METER}
        isMasterAdmin={false}
        onClose={vi.fn()}
      />
    );

    await waitFor(() => expect(mockGetHistory).toHaveBeenCalledTimes(1));
    const closeBtn = screen.getByRole('button', { name: /^Close$/i });
    expect(closeBtn).toHaveClass('sys-btn-ghost');
    expect(screen.queryByRole('button', { name: /Recalculate Units/i })).not.toBeInTheDocument();
  });

  it('shows Review action for non-Master-Admin reviewers on approved readings with active anomalies', async () => {
    const onReviewReading = vi.fn();
    const anomalousApproved = {
      ...SAMPLE_READING,
      id: 'r-anom',
      anomaly_flags: ['meter_reset'],
    };
    mockGetHistory.mockResolvedValue([anomalousApproved]);

    render(
      <MeterHistoryModal
        meter={SAMPLE_METER}
        isMasterAdmin={false}
        canReview={true}
        onClose={vi.fn()}
        onReviewReading={onReviewReading}
      />
    );

    const reviewBtn = await screen.findByRole('button', { name: /^Review$/i });
    fireEvent.click(reviewBtn);
    expect(onReviewReading).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'r-anom', meter: SAMPLE_METER })
    );
  });
});
