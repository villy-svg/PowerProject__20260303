import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import HubMetersSetup from './HubMetersSetup';

const mockUseLayoutShell = vi.fn();
const mockListPhysicalHubs = vi.fn();
const mockListMeters = vi.fn();
const mockCreateMeter = vi.fn();
const mockBulkImportMeters = vi.fn();
const mockReorderMeters = vi.fn();
const mockGetPendingReadingsCount = vi.fn();
const mockRetireSpoiltMeter = vi.fn();
const mockListPartners = vi.fn();

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => mockUseLayoutShell(),
}));

vi.mock('../../services/billing/billingPartnerService', () => ({
  billingPartnerService: {
    listPartners: (...args) => mockListPartners(...args),
  },
}));

vi.mock('../../services/billing/billingMeterService', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    billingMeterService: {
      listPhysicalHubs: (...args) => mockListPhysicalHubs(...args),
      listMeters: (...args) => mockListMeters(...args),
      createMeter: (...args) => mockCreateMeter(...args),
      bulkImportMeters: (...args) => mockBulkImportMeters(...args),
      reorderMeters: (...args) => mockReorderMeters(...args),
      getPendingReadingsCount: (...args) => mockGetPendingReadingsCount(...args),
      retireSpoiltMeter: (...args) => mockRetireSpoiltMeter(...args),
      updateMeter: vi.fn(),
      moveMeter: vi.fn(),
      moveToSparePool: vi.fn(),
      listAssignmentHistory: vi.fn().mockResolvedValue([]),
    },
  };
});

const SAMPLE_HUBS = [
  { id: 'h1', name: 'Whitefield Hub', hub_code: 'BLR01', city: 'Bengaluru' },
  { id: 'h2', name: 'Indiranagar Hub', hub_code: 'BLR02', city: 'Bengaluru' },
];

const SAMPLE_PARTNERS = [
  { id: 'p1', partner_name: 'BluSmart Mobility', partner_code: 'BLUSMART', whatsapp_tag: '#BluSmart', is_active: true },
];

const SAMPLE_METERS = [
  {
    id: 'm1',
    hub_id: 'h1',
    meter_code: 'MTR01',
    meter_label: 'Bay 01 Charger',
    meter_group: 'Zone A',
    serial_number: 'SN-1001',
    unit: 'kWh',
    multiplier: 1,
    display_order: 0,
    status: 'active',
    default_tentative_partner_id: 'p1',
    default_partner: SAMPLE_PARTNERS[0],
  },
  {
    id: 'm2',
    hub_id: 'h1',
    meter_code: 'MTR02',
    meter_label: 'Bay 02 Charger',
    meter_group: 'Zone A',
    serial_number: 'SN-1002',
    unit: 'kWh',
    multiplier: 1,
    display_order: 1,
    status: 'active',
    default_tentative_partner_id: null,
    default_partner: null,
  },
];

describe('HubMetersSetup (Sub-Runbook 1B Part 2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseLayoutShell.mockReturnValue({ isMobile: false });
    mockListPhysicalHubs.mockResolvedValue(SAMPLE_HUBS);
    mockListPartners.mockResolvedValue(SAMPLE_PARTNERS);
    mockListMeters.mockResolvedValue(SAMPLE_METERS);
    mockReorderMeters.mockResolvedValue(undefined);
    mockGetPendingReadingsCount.mockResolvedValue(0);
  });

  it('blocks Contributor and Viewer users via RBAC guard', () => {
    render(
      <HubMetersSetup
        user={{ id: 'u2', roleId: 'vertical_contributor' }}
        permissions={{ canCreateMeterReadings: true, canUpdateMeterReadings: false, canDeleteMeterReadings: false }}
      />
    );
    expect(screen.getByText('Access Restricted')).toBeInTheDocument();
  });

  it('loads hub meters, supports quick-add, and reorders physical walking order on desktop', async () => {
    mockCreateMeter.mockResolvedValue({
      id: 'm3',
      hub_id: 'h1',
      meter_code: 'MTR03',
      meter_label: 'Main LT Meter',
      meter_group: 'Main LT',
      serial_number: 'SN-1003',
      unit: 'kWh',
      multiplier: 1,
      display_order: 2,
      status: 'active',
    });

    render(
      <HubMetersSetup
        user={{ id: 'u1', roleId: 'vertical_editor' }}
        permissions={{ canUpdateMeterReadings: true }}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Bay 01 Charger')).toBeInTheDocument();
      expect(screen.getByText('Bay 02 Charger')).toBeInTheDocument();
    });

    // Open unified Add Meter modal on desktop and create a meter
    fireEvent.click(screen.getByRole('button', { name: /Add Meter/i }));
    const dialog = screen.getByRole('dialog', { name: 'Add Meter' });
    fireEvent.change(within(dialog).getByLabelText('Meter Code *'), { target: { value: 'mtr03' } });
    fireEvent.change(within(dialog).getByLabelText('Meter Label *'), { target: { value: 'Main LT Meter' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '+ Add Meter' }));

    await waitFor(() => expect(screen.getByText('Main LT Meter')).toBeInTheDocument());
    expect(mockCreateMeter).toHaveBeenCalledWith(
      expect.objectContaining({
        hub_id: 'h1',
        meter_code: 'MTR03',
        meter_label: 'Main LT Meter',
        status: 'active',
      })
    );

    // Reorder walking order (move MTR02 up)
    fireEvent.click(screen.getByRole('button', { name: 'Move MTR02 up' }));
    await waitFor(() => expect(mockReorderMeters).toHaveBeenCalledTimes(1));
  });

  it('validates and imports meters via Bulk Paste / CSV modal', async () => {
    mockBulkImportMeters.mockResolvedValue([
      {
        id: 'm10',
        hub_id: 'h1',
        meter_code: 'MTR10',
        meter_label: 'Bay 10 Charger',
        unit: 'kWh',
        multiplier: 1,
        display_order: 2,
        status: 'active',
      },
    ]);

    render(
      <HubMetersSetup
        user={{ id: 'u1', roleId: 'master_admin' }}
        permissions={{ canDeleteMeterReadings: true }}
      />
    );

    await waitFor(() => expect(screen.getByText('Bay 01 Charger')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Bulk Import' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Paste Meter Rows'), {
      target: {
        value: 'meter_code,serial_number,meter_label,meter_group,default_partner_code,unit,multiplier\nMTR10,SN-1010,Bay 10 Charger,Zone B,BLUSMART,kWh,1',
      },
    });

    expect(within(dialog).getByText('1 Valid')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 1 Meter' }));

    await waitFor(() => expect(mockBulkImportMeters).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Bay 10 Charger')).toBeInTheDocument();
  });

  it('surfaces Pending-Reading Guard warning and permanently retires a spoilt meter', async () => {
    mockGetPendingReadingsCount.mockResolvedValue(2);
    mockRetireSpoiltMeter.mockResolvedValue({ ...SAMPLE_METERS[0], status: 'spoilt_retired' });

    render(
      <HubMetersSetup
        user={{ id: 'u1', roleId: 'vertical_editor' }}
        permissions={{ canUpdateMeterReadings: true }}
      />
    );

    await waitFor(() => expect(screen.getByText('Bay 01 Charger')).toBeInTheDocument());

    const row = screen.getByText('Bay 01 Charger').closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'Retire' }));

    const dialog = screen.getByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByText(/2 pending readings exist for this meter/i)).toBeInTheDocument();
    });

    fireEvent.change(within(dialog).getByLabelText('Retirement Reason *'), {
      target: { value: 'Display burnt out' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Permanently Retire Meter' }));

    await waitFor(() =>
      expect(mockRetireSpoiltMeter).toHaveBeenCalledWith(
        expect.objectContaining({
          meter: expect.objectContaining({ id: 'm1' }),
          retiredReason: 'Display burnt out',
        })
      )
    );
  });

  it('renders mobile card stack and mobile Add Meter bottom sheet on phone viewports', async () => {
    mockUseLayoutShell.mockReturnValue({ isMobile: true });

    render(
      <HubMetersSetup
        user={{ id: 'u1', roleId: 'master_admin' }}
        permissions={{ canDeleteMeterReadings: true }}
      />
    );

    await waitFor(() => expect(screen.getByText('Bay 01 Charger')).toBeInTheDocument());
    // Mobile renders cards instead of a table
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    // Open mobile quick-add modal
    fireEvent.click(screen.getByRole('button', { name: /Add Meter/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText('Meter Code *')).toBeInTheDocument();
  });
});
