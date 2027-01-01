import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import MeterHistoryModal from './MeterHistoryModal';

const mockGetHistory = vi.fn();
const mockGetEvents = vi.fn();
const mockRecalculate = vi.fn();

const mockUseLayoutShell = vi.fn(() => ({ isMobile: false }));
const mockUseSignedMeterPhoto = vi.fn(() => ({ url: null, loading: false, error: '' }));
const mockDownloadMeterPhotoAsJpg = vi.fn(async () => '2612_BLU_MTR-01_MTR-01.jpg');

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => mockUseLayoutShell(),
}));

vi.mock('./hooks/useSignedMeterPhoto', () => ({
  useSignedMeterPhoto: (...args) => mockUseSignedMeterPhoto(...args),
}));

vi.mock('./utils/meterPhotoDownload', () => ({
  downloadMeterPhotoAsJpg: (...args) => mockDownloadMeterPhotoAsJpg(...args),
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
    mockUseLayoutShell.mockReturnValue({ isMobile: false });
    mockGetHistory.mockResolvedValue([SAMPLE_READING]);
    mockGetEvents.mockResolvedValue([]);
    mockRecalculate.mockResolvedValue({ updated_count: 1 });
  });

  it('renders quiet Recalculate units action below Audit Trail for Master Admin with top-row close button and no bottom footer', async () => {
    const onClose = vi.fn();
    render(
      <MeterHistoryModal
        meter={SAMPLE_METER}
        isMasterAdmin={true}
        onClose={onClose}
      />
    );

    const recalcBtn = await screen.findByRole('button', { name: /^Recalculate units$/i });
    const closeBtn = screen.getByRole('button', { name: /^Close Meter History$/i });

    expect(recalcBtn).toHaveClass('sys-inline-action');
    expect(document.querySelector('.meter-history-footer')).not.toBeInTheDocument();

    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('hides Recalculate units for non-Master Admin and keeps top-row close button', async () => {
    render(
      <MeterHistoryModal
        meter={SAMPLE_METER}
        isMasterAdmin={false}
        onClose={vi.fn()}
      />
    );

    await waitFor(() => expect(mockGetHistory).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: /^Close Meter History$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Recalculate units/i })).not.toBeInTheDocument();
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

  it('renders compact 4-col mobile table immediately without blocking on audit events, collapses rejected rows (1st tap expand, 2nd tap detail card), and collapses Audit Trail', async () => {
    mockUseLayoutShell.mockReturnValue({ isMobile: true });
    let resolveEvents;
    mockGetEvents.mockReturnValue(new Promise((res) => { resolveEvents = res; }));
    mockGetHistory.mockResolvedValue([
      {
        ...SAMPLE_READING,
        id: 'r-ok',
        reading_date: '2026-12-27',
        previous_reading: 14250,
        approved_reading: 14671,
        units_consumed: 421,
        status: 'approved',
      },
      {
        ...SAMPLE_READING,
        id: 'r-rej',
        reading_date: '2026-12-20',
        previous_reading: 13800,
        submitted_reading: 99999,
        approved_reading: null,
        units_consumed: null,
        status: 'rejected',
        rejection_reason: 'Blurry photo',
      },
    ]);

    render(
      <MeterHistoryModal
        meter={SAMPLE_METER}
        isMasterAdmin={false}
        onClose={vi.fn()}
      />
    );

    // Compact 4-column table renders immediately even while audit events are pending
    const table = await screen.findByRole('table', { name: /Meter reading timeline/i });
    expect(table).toBeInTheDocument();
    expect(screen.getByText('14,671')).toBeInTheDocument();
    expect(screen.getByText('14,250')).toBeInTheDocument();
    expect(screen.getByText('421')).toBeInTheDocument();

    // Rejected row starts thin & collapsed (prev hidden): 1st tap expands, 2nd tap opens detail card
    const rejRow = screen.getByText('99,999').closest('tr');
    expect(rejRow).toHaveAttribute('data-collapsed', 'true');
    expect(screen.queryByText('13,800')).not.toBeInTheDocument();

    fireEvent.click(rejRow);
    expect(rejRow).toHaveAttribute('data-collapsed', 'false');
    expect(screen.getByText('13,800')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /Reading detail card/i })).not.toBeInTheDocument();

    fireEvent.click(rejRow);
    const detailCard = screen.getByRole('region', { name: /Reading detail card/i });
    expect(detailCard).toHaveTextContent('Blurry photo');

    // Once audit events resolve, Audit Trail starts collapsed behind a toggle button
    resolveEvents([
      { id: 'ev1', action: 'whatsapp_shared', created_at: '2026-12-28T05:00:00Z' },
    ]);
    const toggleBtn = await screen.findByRole('button', { name: /Audit Trail \(1\)/i });
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('whatsapp_shared')).not.toBeInTheDocument();

    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('whatsapp_shared')).toBeInTheDocument();
  });

  it('offers Download JPG button when opening a meter photo in MeterHistoryModal', async () => {
    mockUseSignedMeterPhoto.mockReturnValue({
      url: 'https://example.test/meter-photo.webp',
      loading: false,
      error: '',
    });
    mockGetHistory.mockResolvedValue([
      {
        ...SAMPLE_READING,
        links: [{ url: 'h1/m1/photo.webp', tier: 'hot' }],
      },
    ]);

    render(
      <MeterHistoryModal
        meter={SAMPLE_METER}
        isMasterAdmin={false}
        onClose={vi.fn()}
      />
    );

    const photoBtn = await screen.findByRole('button', { name: /^Photo$/i });
    fireEvent.click(photoBtn);

    const downloadBtn = await screen.findByRole('button', { name: /Download meter photo as JPG/i });
    fireEvent.click(downloadBtn);

    await waitFor(() => {
      expect(mockDownloadMeterPhotoAsJpg).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://example.test/meter-photo.webp',
          meter: SAMPLE_METER,
          photoIndex: 0,
        })
      );
    });
  });
});
