import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import MeterReadingsBulkImportModal from './MeterReadingsBulkImportModal';

const mockUseLayoutShell = vi.fn();
const mockListExistingApprovedKeys = vi.fn();
const mockListRecentImportBatches = vi.fn();
const mockBulkImportHistoricalReadings = vi.fn();
const mockUndoImportBatch = vi.fn();

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => mockUseLayoutShell(),
}));

vi.mock('../../services/billing/billingMeterReadingsService', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    billingMeterReadingsService: {
      ...actual.billingMeterReadingsService,
      listExistingApprovedKeys: (...args) => mockListExistingApprovedKeys(...args),
      listRecentImportBatches: (...args) => mockListRecentImportBatches(...args),
      bulkImportHistoricalReadings: (...args) => mockBulkImportHistoricalReadings(...args),
      undoImportBatch: (...args) => mockUndoImportBatch(...args),
    },
  };
});

const PARTNER = { id: 'p1', partner_name: 'Indofast Energy', partner_code: 'INF', is_active: true };
const METERS = [
  {
    id: 'm1',
    hub_id: 'h1',
    meter_code: '24086908',
    meter_label: 'INF_4',
    unit: 'kWh',
    multiplier: 1,
    hub: { id: 'h1', name: 'ECT Hub', hub_code: 'ECT' },
    default_partner: PARTNER,
  },
];

describe('MeterReadingsBulkImportModal (Master Admin)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseLayoutShell.mockReturnValue({ isMobile: false });
    mockListExistingApprovedKeys.mockResolvedValue(new Set());
    mockListRecentImportBatches.mockResolvedValue([
      {
        batchId: 'batch-1',
        batchLabel: 'Oct 2026 backfill',
        importedAt: '2026-12-14T10:00:00Z',
        rowCount: 12,
        meterCount: 4,
        minDate: '2026-10-01',
        maxDate: '2026-10-31',
      },
    ]);
    mockBulkImportHistoricalReadings.mockResolvedValue({
      batchId: 'batch-new',
      batchLabel: 'Nov backfill',
      insertedCount: 2,
      meterCount: 1,
    });
    mockUndoImportBatch.mockResolvedValue({ batchId: 'batch-1', deletedCount: 12 });
  });

  it('parses pasted historical rows, enforces 1 primary CTA, and submits bulk import', async () => {
    const onImported = vi.fn();
    const onClose = vi.fn();

    render(
      <MeterReadingsBulkImportModal
        isOpen={true}
        onClose={onClose}
        meters={METERS}
        partners={[PARTNER]}
        userId="admin-1"
        onImported={onImported}
      />
    );

    const dialog = screen.getByRole('dialog', { name: 'Bulk historical readings' });
    // 1-Primary-CTA rule: only the footer Import button uses .halo-button
    expect(dialog.querySelectorAll('.halo-button').length).toBe(1);

    const textarea = await screen.findByLabelText(/Reading rows/i);
    fireEvent.change(textarea, {
      target: {
        value: '24086908,2026-10-31,13400,INF,Oct\n24086908,2026-11-30,13825,INF,Nov',
      },
    });

    expect(screen.getByText(/2 Valid \(1 meter\)/i)).toBeInTheDocument();

    // Toggle inline segmented chips for Entry type & Import status
    fireEvent.click(screen.getByRole('button', { name: 'Baseline (opening)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pending approval' }));

    fireEvent.click(screen.getByRole('button', { name: /Import 2 readings/i }));

    await waitFor(() => {
      expect(mockBulkImportHistoricalReadings).toHaveBeenCalledWith(
        expect.objectContaining({
          entryType: 'baseline',
          status: 'pending_approval',
        })
      );
      expect(onImported).toHaveBeenCalledWith(
        expect.objectContaining({ batchId: 'batch-new', insertedCount: 2 })
      );
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('lists recent import batches and requires 2-step confirmation to undo a batch', async () => {
    const onUndone = vi.fn();

    render(
      <MeterReadingsBulkImportModal
        isOpen={true}
        onClose={vi.fn()}
        meters={METERS}
        partners={[PARTNER]}
        userId="admin-1"
        initialTab="batches"
        onUndone={onUndone}
      />
    );

    expect(await screen.findByText('Oct 2026 backfill')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo batch' }));

    const confirmBtn = screen.getByRole('button', { name: /Confirm delete \(12\)/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockUndoImportBatch).toHaveBeenCalledWith('batch-1');
      expect(onUndone).toHaveBeenCalledWith(
        expect.objectContaining({ batchId: 'batch-1', deletedCount: 12 })
      );
    });
  });

  it('renders adaptive stacked flat-list rows instead of tables on mobile viewports', async () => {
    mockUseLayoutShell.mockReturnValue({ isMobile: true });

    render(
      <MeterReadingsBulkImportModal
        isOpen={true}
        onClose={vi.fn()}
        meters={METERS}
        partners={[PARTNER]}
        userId="admin-1"
        initialTab="batches"
      />
    );

    expect(await screen.findByText('Oct 2026 backfill')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    fireEvent.change(screen.getByLabelText(/Reading rows/i), {
      target: { value: '24086908,2026-10-31,13400,INF,Oct' },
    });
    expect(screen.getByLabelText('Parsed readings preview')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
