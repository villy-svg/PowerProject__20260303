import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import MeterReadingsNavigator from './MeterReadingsNavigator';

const mockListAllActiveMeters = vi.fn();
const mockListReadings = vi.fn();
const mockListMeterHistory = vi.fn();
const mockListReadingEvents = vi.fn();
const mockListPartners = vi.fn();

const mockUseLayoutShell = vi.fn(() => ({ isMobile: false }));

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => mockUseLayoutShell(),
}));

vi.mock('../../services/billing/billingPartnerService', () => ({
  billingPartnerService: {
    listPartners: (...args) => mockListPartners(...args),
  },
}));

const mockListExistingApprovedKeys = vi.fn();
const mockListRecentImportBatches = vi.fn();
const mockBulkImportHistoricalReadings = vi.fn();
const mockUndoImportBatch = vi.fn();
const mockReviewReading = vi.fn();

vi.mock('../../services/billing/billingMeterApprovalService', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    billingMeterApprovalService: {
      ...actual.billingMeterApprovalService,
      reviewReading: (...args) => mockReviewReading(...args),
    },
  };
});

vi.mock('../../services/billing/billingMeterReadingsService', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    billingMeterReadingsService: {
      listAllActiveMeters: (...args) => mockListAllActiveMeters(...args),
      listReadings: (...args) => mockListReadings(...args),
      listMeterHistory: (...args) => mockListMeterHistory(...args),
      listReadingEvents: (...args) => mockListReadingEvents(...args),
      listExistingApprovedKeys: (...args) => mockListExistingApprovedKeys(...args),
      listRecentImportBatches: (...args) => mockListRecentImportBatches(...args),
      bulkImportHistoricalReadings: (...args) => mockBulkImportHistoricalReadings(...args),
      undoImportBatch: (...args) => mockUndoImportBatch(...args),
      resolvePhotoUrl: vi.fn().mockResolvedValue('https://example.com/signed.jpg'),
    },
  };
});

const HUB_A = { id: 'h1', name: 'Whitefield Hub', hub_code: 'BLR01' };
const PARTNER_1 = { id: 'p1', partner_name: 'BluSmart', partner_code: 'BLUSMART', whatsapp_tag: '#BluSmart', partner_type: 'client', is_active: true };

const METERS = [
  { id: 'm1', hub_id: 'h1', meter_code: 'MTR01', meter_label: 'Bay 01 Charger', unit: 'kWh', multiplier: 1, hub: HUB_A, default_partner: PARTNER_1 },
  { id: 'm2', hub_id: 'h1', meter_code: 'MTR02', meter_label: 'Bay 02 Charger', unit: 'kWh', multiplier: 1, hub: HUB_A, default_partner: PARTNER_1 },
];

const READINGS = [
  {
    id: 'r1',
    hub_id: 'h1',
    meter_id: 'm1',
    reading_date: '2026-12-05',
    submitted_at: '2026-12-05T10:00:00Z',
    previous_reading: 1000,
    submitted_reading: 1250,
    approved_reading: 1250,
    units_consumed: 250,
    status: 'approved',
    anomaly_flags: [],
    shared_to_whatsapp_at: '2026-12-05T10:01:00Z',
    links: [{ url: 'h1/m1/2026-12/r1_0.jpg', tier: 'hot', role: 'primary' }],
    hub: HUB_A,
    meter: METERS[0],
    tentative_partner_id: 'p1',
    tentative_partner: PARTNER_1,
  },
];

describe('MeterReadingsNavigator (Sub-Runbook 1E)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseLayoutShell.mockReturnValue({ isMobile: false });
    localStorage.removeItem('powerpod_billing_cycle_mode');
    mockListAllActiveMeters.mockResolvedValue(METERS);
    mockListPartners.mockResolvedValue([PARTNER_1]);
    mockListReadings.mockResolvedValue(READINGS);
    mockListMeterHistory.mockResolvedValue(READINGS);
    mockListReadingEvents.mockResolvedValue([
      { id: 'e1', reading_id: 'r1', action: 'approved', from_status: 'pending_approval', to_status: 'approved', created_at: '2026-12-05T10:05:00Z' },
    ]);
    mockListExistingApprovedKeys.mockResolvedValue(new Set());
    mockListRecentImportBatches.mockResolvedValue([]);
    mockBulkImportHistoricalReadings.mockResolvedValue({
      batchId: 'batch-xyz',
      batchLabel: 'Nov backfill',
      insertedCount: 1,
      meterCount: 1,
    });
    mockUndoImportBatch.mockResolvedValue({ batchId: 'batch-xyz', deletedCount: 1 });
  });

  it('renders KPI strip, switches across By Hub, By Partner, All Readings, and inspects Missing Meters', async () => {
    render(<MeterReadingsNavigator defaultLens="by_hub" />);

    await waitFor(() => {
      expect(screen.getByText('1 / 2')).toBeInTheDocument();
      expect(screen.getAllByText('250 kWh')).toHaveLength(2);
      expect(screen.getByText('Whitefield Hub')).toBeInTheDocument();
    });

    // Click Coverage KPI to inspect Missing / Uncaptured Meters
    fireEvent.click(screen.getByRole('button', { name: /Coverage/i }));
    expect(screen.getByText(/Missing \/ Uncaptured Meters/i)).toBeInTheDocument();
    expect(screen.getByText('MTR02')).toBeInTheDocument();

    // Switch to By Partner lens (auto-applies immediately — no Apply button)
    fireEvent.click(screen.getByRole('button', { name: 'By Partner' }));
    expect(await screen.findByText('BluSmart')).toBeInTheDocument();

    // Switch to All Readings Ledger (auto-applies immediately) and open Meter History modal
    fireEvent.click(screen.getByRole('button', { name: 'All Readings' }));
    expect(await screen.findByText('2026-12-05')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'History' }));

    const dialog = await screen.findByRole('dialog', { name: 'Meter History' });
    await waitFor(() => {
      expect(within(dialog).getByText(/Audit Trail \(1\)/i)).toBeInTheDocument();
    });
  });

  it('hides Bulk Import for non-master_admin users and enables Bulk Import + Undo banner for master_admin', async () => {
    const { rerender } = render(
      <MeterReadingsNavigator user={{ id: 'u1', roleId: 'hub_manager' }} defaultLens="by_hub" />
    );

    await waitFor(() => {
      expect(screen.getByText('Whitefield Hub')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Bulk Import' })).not.toBeInTheDocument();

    rerender(
      <MeterReadingsNavigator user={{ id: 'admin-1', roleId: 'master_admin' }} defaultLens="by_hub" />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Bulk Import' }));
    const modal = await screen.findByRole('dialog', { name: 'Bulk Historical Readings' });
    fireEvent.change(within(modal).getByLabelText(/Paste Historical Reading Rows/i), {
      target: { value: 'MTR02,2026-11-30,500' },
    });
    fireEvent.click(within(modal).getByRole('button', { name: /Import 1 Reading/i }));

    // Immediate Undo banner appears and undoes the imported batch on click
    const undoBtn = await screen.findByRole('button', { name: 'Undo Import' });
    fireEvent.click(undoBtn);

    await waitFor(() => {
      expect(mockUndoImportBatch).toHaveBeenCalledWith('batch-xyz');
      expect(screen.getByText(/removed 1 reading/i)).toBeInTheDocument();
    });
  });

  it('tucks period & scope filters behind Filters toggle on desktop and auto-applies billing month changes with 1st-to-1st bounds', async () => {
    render(<MeterReadingsNavigator defaultLens="by_hub" />);

    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
    // Filter wall is collapsed by default on desktop
    expect(screen.queryByLabelText('Billing Month')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Filters/i }));
    const monthInput = await screen.findByLabelText('Billing Month');
    fireEvent.change(monthInput, { target: { value: '2026-11' } });

    await waitFor(() => {
      // Fetches buffered window (-1 day / +2 days) to resolve 1st-to-3rd grace anchors cleanly
      expect(mockListReadings).toHaveBeenLastCalledWith(
        expect.objectContaining({
          fromDate: '2026-11-01',
          toDate: '2026-12-03',
        })
      );
      expect(screen.getByText('2026-11-02 → 2026-12-01')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Nov 2026' })).toBeInTheDocument();
    });
  });

  it('switches to By Month, auto-selects All Time, and loads month buckets immediately', async () => {
    mockListReadings.mockResolvedValue([
      { ...READINGS[0], id: 'r-nov', reading_date: '2026-12-01', units_consumed: 310 },
      { ...READINGS[0], id: 'r-oct', reading_date: '2026-11-01', units_consumed: 190 },
    ]);

    render(<MeterReadingsNavigator defaultLens="by_hub" />);
    await waitFor(() => expect(screen.getByText('Whitefield Hub')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'By Month' }));

    await waitFor(() => {
      expect(mockListReadings).toHaveBeenLastCalledWith(
        expect.objectContaining({ fromDate: null, toDate: null })
      );
      expect(screen.getByText('2026-11')).toBeInTheDocument();
      expect(screen.getByText('2026-10')).toBeInTheDocument();
    });
  });

  it('renders blended 4-lens InlineNavTray and bottom Search & Filters sheet on mobile', async () => {
    mockUseLayoutShell.mockReturnValue({ isMobile: true });
    render(<MeterReadingsNavigator user={{ roleId: 'master_admin' }} defaultLens="by_hub" />);

    await waitFor(() => expect(screen.getByText('Whitefield Hub')).toBeInTheDocument());

    // Filter controls & bulk actions are tucked away in the bottom sheet by default on phone
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bulk Import' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();

    // Compact 1-tap blended tray lens switching without opening Filters
    fireEvent.click(screen.getByRole('tab', { name: 'Partner' }));
    expect(await screen.findByText('BluSmart')).toBeInTheDocument();

    // Tapping Filters opens the bottom Search & Filters sheet with Search, Export CSV, and Bulk Import
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const sheet = screen.getByRole('dialog', { name: 'Search & Filters' });
    expect(within(sheet).getByLabelText('Search meter readings')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Bulk Import' })).toBeInTheDocument();

    // Pending Approvals & Anomalies render as Attendance-style icon buttons
    const pendingBtn = screen.getByRole('button', { name: /Pending Approvals/i });
    const anomalyBtn = screen.getByRole('button', { name: /Anomalies Flagged/i });
    fireEvent.click(pendingBtn);
    expect(pendingBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(anomalyBtn);
    expect(anomalyBtn).toHaveAttribute('aria-pressed', 'true');
  });

  it('supports bulk-selecting and approving multiple pending readings from All Readings table', async () => {
    const pendingRows = [
      { ...READINGS[0], id: 'p-1', status: 'pending_approval', submitted_by: 'op-1', approved_reading: null },
      { ...READINGS[0], id: 'p-2', meter_id: 'm2', meter: METERS[1], status: 'pending_approval', submitted_by: 'op-1', approved_reading: null },
    ];
    mockListReadings.mockResolvedValue(pendingRows);
    mockReviewReading.mockResolvedValue({ status: 'approved' });

    render(
      <MeterReadingsNavigator
        user={{ id: 'checker-1', roleId: 'vertical_editor' }}
        canReview={true}
        defaultLens="ledger"
      />
    );

    const selectAll = await screen.findByRole('checkbox', { name: /Select all pending readings/i });
    fireEvent.click(selectAll);

    const approveBtn = await screen.findByRole('button', { name: /Approve 2/i });
    fireEvent.click(approveBtn);

    await waitFor(() => {
      expect(mockReviewReading).toHaveBeenCalledTimes(2);
      expect(screen.getByText(/Approved 2 meter readings\./i)).toBeInTheDocument();
    });
  });

  it('excludes rejected readings from the Anomalies Flagged counter, queue, and row badge', async () => {
    mockListReadings.mockResolvedValue([
      {
        ...READINGS[0],
        id: 'r-rejected-anom',
        meter_id: 'm1',
        meter: METERS[0],
        status: 'rejected',
        anomaly_flags: ['lower_than_previous'],
      },
      {
        ...READINGS[0],
        id: 'r-pending-anom',
        meter_id: 'm2',
        meter: METERS[1],
        status: 'pending_approval',
        approved_reading: null,
        anomaly_flags: ['high_spike'],
      },
    ]);

    render(<MeterReadingsNavigator defaultLens="ledger" />);

    // Only the active pending anomaly is counted; the rejected anomaly is excluded
    const anomalyBtn = await screen.findByRole('button', { name: 'Anomalies Flagged (1)' });
    expect(anomalyBtn).toBeInTheDocument();

    // Ledger shows only one inline anomaly flag (for the pending row, not the rejected row)
    expect(screen.getAllByText('anomaly')).toHaveLength(1);

    // Clicking the Anomalies Flagged queue hides the rejected reading and shows only the active one
    fireEvent.click(anomalyBtn);
    await waitFor(() => {
      expect(screen.queryByText('MTR01')).not.toBeInTheDocument();
      expect(screen.getByText('MTR02')).toBeInTheDocument();
    });
  });

  it('shows Review action for approved readings with active anomalies so reviewers can accept them', async () => {
    mockListReadings.mockResolvedValue([
      {
        ...READINGS[0],
        id: 'r-approved-anom',
        meter_id: 'm1',
        meter: METERS[0],
        status: 'approved',
        anomaly_flags: ['meter_reset'],
        accepted_anomaly_flags: [],
        submitted_by: 'op-1',
      },
    ]);

    render(
      <MeterReadingsNavigator
        user={{ id: 'checker-1', roleId: 'vertical_editor' }}
        canReview={true}
        defaultLens="ledger"
      />
    );

    const reviewBtn = await screen.findByRole('button', { name: 'Review' });
    expect(reviewBtn).toHaveAttribute('title', 'Review anomaly');
    fireEvent.click(reviewBtn);

    const drawer = await screen.findByRole('dialog', { name: 'Meter Reading Review Workbench' });
    expect(within(drawer).getByRole('button', { name: /Accept anomaly/i })).toBeInTheDocument();
  });

  it('hides rejected readings in Navigator and collapses multiple mid-month readings into 1 meter-wise row with opening -> latest', async () => {
    mockListReadings.mockResolvedValue([
      {
        ...READINGS[0],
        id: 'r-dec10',
        reading_date: '2026-12-10',
        previous_reading: 1000,
        submitted_reading: 1150,
        approved_reading: 1150,
        units_consumed: 150,
        status: 'approved',
      },
      {
        ...READINGS[0],
        id: 'r-dec20',
        reading_date: '2026-12-20',
        previous_reading: 1150,
        submitted_reading: 1300,
        approved_reading: 1300,
        units_consumed: 150,
        status: 'approved',
      },
      {
        ...READINGS[0],
        id: 'r-dec25-rej',
        meter_id: 'm2',
        meter: METERS[1],
        reading_date: '2026-12-25',
        previous_reading: 500,
        submitted_reading: 9999,
        approved_reading: null,
        units_consumed: null,
        status: 'rejected',
      },
    ]);

    render(<MeterReadingsNavigator defaultLens="ledger" />);

    // Rejected reading on MTR02 is completely excluded from Navigator
    await waitFor(() => {
      expect(screen.getByText('MTR01')).toBeInTheDocument();
    });
    expect(screen.queryByText('MTR02')).not.toBeInTheDocument();

    // Multiple readings for MTR01 collapse to 1 row showing total units (300 kWh) & opening -> latest (1000 -> 1300)
    expect(screen.getAllByText('MTR01')).toHaveLength(1);
    expect(screen.getByText('1000 → 1300')).toBeInTheDocument();
    expect(screen.getAllByText('300 kWh')).toHaveLength(2); // KPI + row
  });
});
