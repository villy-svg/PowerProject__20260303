import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import HubMetersSetup from './HubMetersSetup';

const mockUseLayoutShell = vi.fn();
const mockListPhysicalHubs = vi.fn();
const mockListMeters = vi.fn();
const mockCreateMeter = vi.fn();
const mockUpdateMeter = vi.fn();
const mockBulkImportMeters = vi.fn();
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
      getPendingReadingsCount: (...args) => mockGetPendingReadingsCount(...args),
      retireSpoiltMeter: (...args) => mockRetireSpoiltMeter(...args),
      updateMeter: (...args) => mockUpdateMeter(...args),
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
    hub: SAMPLE_HUBS[0],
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
    hub: SAMPLE_HUBS[0],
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
    mockUpdateMeter.mockResolvedValue(SAMPLE_METERS[0]);
    mockGetPendingReadingsCount.mockResolvedValue(0);
  });

  it('blocks users without Meter Setup access and enforces Viewer read-only vs Contributor create-only RBAC', async () => {
    const { rerender } = render(
      <HubMetersSetup
        user={{ id: 'u2', roleId: 'vertical_contributor' }}
        permissions={{
          canAccessMeterSetup: false,
          canReadMeterSetup: false,
          canCreateMeterSetup: false,
          canUpdateMeterSetup: false,
        }}
      />
    );
    expect(screen.getByText('Access Restricted')).toBeInTheDocument();

    rerender(
      <HubMetersSetup
        user={{ id: 'u3', roleId: 'vertical_viewer' }}
        permissions={{
          canAccessMeterSetup: true,
          canReadMeterSetup: true,
          canCreateMeterSetup: false,
          canUpdateMeterSetup: false,
        }}
      />
    );
    await waitFor(() => expect(screen.getByText('SN-1001')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Add Meter/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Bulk Import/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Duplicate SN-1001/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /History SN-1001/i })).toBeInTheDocument();

    rerender(
      <HubMetersSetup
        user={{ id: 'u4', roleId: 'vertical_contributor' }}
        permissions={{
          canAccessMeterSetup: true,
          canReadMeterSetup: true,
          canCreateMeterSetup: true,
          canUpdateMeterSetup: false,
        }}
      />
    );
    expect(screen.getByRole('button', { name: /Add Meter/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Duplicate SN-1001/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /History SN-1001/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Manage SN-1001/i })).not.toBeInTheDocument();
  });

  it('defaults to All Hubs view, supports Add Meter, and edits code/label/zone with serial locked', async () => {
    mockCreateMeter.mockResolvedValue({
      id: 'm3',
      hub_id: 'h1',
      hub: SAMPLE_HUBS[0],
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
        permissions={{ canAccessMeterSetup: true, canReadMeterSetup: true, canCreateMeterSetup: true, canUpdateMeterSetup: true }}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('SN-1001')).toBeInTheDocument();
      expect(screen.getByText('SN-1002')).toBeInTheDocument();
    });

    // Defaults to All Hubs (hubId: null), shows Hub column, and inline partner shows partner_code only
    expect(mockListMeters).toHaveBeenCalledWith({ hubId: null, status: 'active' });
    expect(screen.getAllByText('BLR01').length).toBeGreaterThan(0);
    expect(screen.getByText('BLUSMART')).toBeInTheDocument();

    // Toggle Meter column sort ascending -> descending
    const meterSortBtn = screen.getByRole('button', { name: 'Meter' });
    fireEvent.click(meterSortBtn);
    const bodyRows = screen.getAllByRole('row').slice(1);
    expect(within(bodyRows[0]).getByText('SN-1002')).toBeInTheDocument();
    expect(within(bodyRows[1]).getByText('SN-1001')).toBeInTheDocument();

    // Open unified Add Meter modal on desktop and create a meter
    fireEvent.click(screen.getByRole('button', { name: /Add meter/i }));
    const dialog = screen.getByRole('dialog', { name: 'Add meter' });
    fireEvent.change(within(dialog).getByLabelText('Meter code *'), { target: { value: 'mtr03' } });
    fireEvent.change(within(dialog).getByLabelText('Meter label *'), { target: { value: 'Main LT Meter' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add meter' }));

    await waitFor(() => expect(screen.getByText('SN-1003')).toBeInTheDocument());
    expect(mockCreateMeter).toHaveBeenCalledWith(
      expect.objectContaining({
        hub_id: 'h1',
        meter_code: 'MTR03',
        meter_label: 'Main LT Meter',
        status: 'active',
      })
    );

    // Edit meter code, label, and zone while serial number stays locked
    const row = screen.getByText('SN-1001').closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'Manage SN-1001' }));
    const editDialog = screen.getByRole('dialog');
    expect(within(editDialog).getByLabelText('Serial number (locked)')).toBeDisabled();

    fireEvent.change(within(editDialog).getByLabelText('Meter code *'), { target: { value: 'mtr01_new' } });
    fireEvent.change(within(editDialog).getByLabelText('Meter label *'), { target: { value: 'Bay 01 Updated' } });
    fireEvent.change(within(editDialog).getByLabelText('Zone / group'), { target: { value: 'Zone Z' } });
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(mockUpdateMeter).toHaveBeenCalledWith(
        'm1',
        expect.objectContaining({
          meter_code: 'MTR01_NEW',
          meter_label: 'Bay 01 Updated',
          meter_group: 'Zone Z',
        })
      )
    );
  });

  it('validates and imports meters across multiple hubs by Partner directly from All Hubs', async () => {
    mockBulkImportMeters.mockResolvedValue([
      {
        id: 'm10',
        hub_id: 'h1',
        hub: SAMPLE_HUBS[0],
        meter_code: 'MTR10',
        serial_number: 'SN-1010',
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
        permissions={{ canAccessMeterSetup: true, canReadMeterSetup: true, canCreateMeterSetup: true, canUpdateMeterSetup: true, canDeleteMeterSetup: true }}
      />
    );

    await waitFor(() => expect(screen.getByText('SN-1001')).toBeInTheDocument());

    // Bulk Import is immediately available from All Hubs
    fireEvent.click(screen.getByRole('button', { name: /Bulk import/i }));
    const dialog = screen.getByRole('dialog');

    // Select Default Partner inside the modal and paste multi-hub rows with hub_code
    fireEvent.click(within(dialog).getByLabelText('Default Partner'));
    fireEvent.click(screen.getByRole('option', { name: 'BluSmart Mobility (BLUSMART)' }));

    fireEvent.change(within(dialog).getByLabelText('Paste Meter Rows'), {
      target: {
        value: 'hub_code,meter_code,serial_number,meter_label,meter_group,default_partner_code,unit,multiplier\nBLR01,MTR10,SN-1010,Bay 10 Charger,Zone B,,kWh,1',
      },
    });

    expect(within(dialog).getByText('1 Valid')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 1 Meter' }));

    await waitFor(() =>
      expect(mockBulkImportMeters).toHaveBeenCalledWith(
        expect.objectContaining({
          hubId: null,
          validRows: [
            expect.objectContaining({
              data: expect.objectContaining({
                hub_id: 'h1',
                meter_code: 'MTR10',
                default_tentative_partner_id: 'p1',
              }),
            }),
          ],
        })
      )
    );
  });

  it('surfaces Pending-Reading Guard warning and permanently retires a spoilt meter', async () => {
    mockGetPendingReadingsCount.mockResolvedValue(2);
    mockRetireSpoiltMeter.mockResolvedValue({ ...SAMPLE_METERS[0], status: 'spoilt_retired' });

    render(
      <HubMetersSetup
        user={{ id: 'u1', roleId: 'vertical_editor' }}
        permissions={{ canAccessMeterSetup: true, canReadMeterSetup: true, canCreateMeterSetup: true, canUpdateMeterSetup: true }}
      />
    );

    await waitFor(() => expect(screen.getByText('SN-1001')).toBeInTheDocument());

    const row = screen.getByText('SN-1001').closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'Manage SN-1001' }));

    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retire' }));

    await waitFor(() => {
      expect(within(dialog).getByText(/2 pending readings exist for this meter/i)).toBeInTheDocument();
    });

    fireEvent.change(within(dialog).getByLabelText('Retirement reason *'), {
      target: { value: 'Display burnt out' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retire meter' }));

    await waitFor(() =>
      expect(mockRetireSpoiltMeter).toHaveBeenCalledWith(
        expect.objectContaining({
          meter: expect.objectContaining({ id: 'm1' }),
          retiredReason: 'Display burnt out',
        })
      )
    );
  });

  it('duplicates an existing meter into Add Meter with unique code and serial cleared', async () => {
    render(
      <HubMetersSetup
        user={{ id: 'u1', roleId: 'vertical_editor' }}
        permissions={{ canAccessMeterSetup: true, canReadMeterSetup: true, canCreateMeterSetup: true, canUpdateMeterSetup: true }}
      />
    );

    await waitFor(() => expect(screen.getByText('SN-1001')).toBeInTheDocument());

    const row = screen.getByText('SN-1001').closest('tr');
    // Quick-duplicate icon button outside next to settings
    fireEvent.click(within(row).getByRole('button', { name: 'Duplicate SN-1001' }));

    const addDialog = screen.getByRole('dialog', { name: 'Add meter' });
    expect(within(addDialog).getByLabelText('Meter label *')).toHaveValue('Bay 01 Charger');
    expect(within(addDialog).getByLabelText('Zone / group')).toHaveValue('Zone A');
    expect(within(addDialog).getByLabelText('Meter code *')).toHaveValue('');
    expect(within(addDialog).getByLabelText('Serial number')).toHaveValue('');
  });

  it('renders mobile card stack and mobile Add Meter bottom sheet on phone viewports', async () => {
    mockUseLayoutShell.mockReturnValue({ isMobile: true });

    render(
      <HubMetersSetup
        user={{ id: 'u1', roleId: 'master_admin' }}
        permissions={{ canAccessMeterSetup: true, canReadMeterSetup: true, canCreateMeterSetup: true, canUpdateMeterSetup: true, canDeleteMeterSetup: true }}
      />
    );

    await waitFor(() => expect(screen.getByText('SN-1001')).toBeInTheDocument());
    // Mobile renders cards instead of a table
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    // Open mobile quick-add modal
    fireEvent.click(screen.getByRole('button', { name: /Add meter/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText('Meter code *')).toBeInTheDocument();
  });

  it('orders by meter_code while keeping serial_number as the primary display text, and omits duplicate mobile Add button when hosted in MasterPageHeader', async () => {
    mockListMeters.mockResolvedValue([
      { ...SAMPLE_METERS[0], id: 'm-a', meter_code: 'MTR01', serial_number: 'SN-9999' },
      { ...SAMPLE_METERS[1], id: 'm-b', meter_code: 'MTR02', serial_number: 'SN-1000' },
    ]);

    const { rerender } = render(
      <HubMetersSetup
        user={{ id: 'u1', roleId: 'vertical_editor' }}
        permissions={{ canAccessMeterSetup: true, canReadMeterSetup: true, canCreateMeterSetup: true, canUpdateMeterSetup: true }}
      />
    );

    await waitFor(() => expect(screen.getByText('SN-9999')).toBeInTheDocument());

    // Ascending order by meter_code puts MTR01 (SN-9999) before MTR02 (SN-1000), despite SN-9999 > SN-1000
    const ascRows = screen.getAllByRole('row').slice(1);
    expect(within(ascRows[0]).getByText('SN-9999')).toBeInTheDocument();
    expect(within(ascRows[1]).getByText('SN-1000')).toBeInTheDocument();

    // When hosted inside MeterSetupBoard (hideDesktopHeaderActions), mobile toolbar does not duplicate Add meter
    mockUseLayoutShell.mockReturnValue({ isMobile: true });
    rerender(
      <HubMetersSetup
        user={{ id: 'u1', roleId: 'vertical_editor' }}
        permissions={{ canAccessMeterSetup: true, canReadMeterSetup: true, canCreateMeterSetup: true, canUpdateMeterSetup: true }}
        hideDesktopHeaderActions={true}
      />
    );
    expect(screen.getByRole('button', { name: 'Bulk import' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add meter/i })).not.toBeInTheDocument();
  });

  it('supports grouping By Hub and By Partner with expandable accordions and Expand All', async () => {
    const multiHubMeters = [
      ...SAMPLE_METERS,
      {
        id: 'm3',
        hub_id: 'h2',
        hub: SAMPLE_HUBS[1],
        meter_code: 'MTR03',
        meter_label: 'Indiranagar Bay 1',
        meter_group: 'Zone B',
        serial_number: 'SN-2001',
        unit: 'kWh',
        multiplier: 1,
        display_order: 0,
        status: 'active',
        default_tentative_partner_id: 'p1',
        default_partner: SAMPLE_PARTNERS[0],
      },
    ];
    mockListMeters.mockResolvedValue(multiHubMeters);

    render(
      <HubMetersSetup
        user={{ id: 'u1', roleId: 'vertical_editor' }}
        permissions={{ canAccessMeterSetup: true, canReadMeterSetup: true, canCreateMeterSetup: true, canUpdateMeterSetup: true }}
      />
    );

    await waitFor(() => expect(screen.getByText('SN-1001')).toBeInTheDocument());

    // Switch to By Hub grouping
    fireEvent.click(screen.getByRole('button', { name: 'By Hub' }));
    const indiranagarBtn = screen.getByRole('button', { name: /Indiranagar Hub/i });
    const whitefieldBtn = screen.getByRole('button', { name: /Whitefield Hub/i });
    expect(indiranagarBtn).toHaveAttribute('aria-expanded', 'false');
    expect(whitefieldBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('SN-2001')).not.toBeInTheDocument();

    // Expand Indiranagar Hub group
    fireEvent.click(indiranagarBtn);
    expect(indiranagarBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('SN-2001')).toBeInTheDocument();

    // Expand All expands remaining groups
    fireEvent.click(screen.getByRole('button', { name: 'Expand All' }));
    expect(whitefieldBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('SN-1001')).toBeInTheDocument();

    // Switch to By Partner grouping
    fireEvent.click(screen.getByRole('button', { name: 'By Partner' }));
    const bluSmartBtn = screen.getByRole('button', { name: /BluSmart Mobility/i });
    const unassignedBtn = screen.getByRole('button', { name: /Unassigned Partner/i });
    expect(bluSmartBtn).toHaveTextContent('2 meters');
    expect(unassignedBtn).toHaveTextContent('1 meter');

    fireEvent.click(bluSmartBtn);
    expect(screen.getByText('SN-1001')).toBeInTheDocument();
    expect(screen.getByText('SN-2001')).toBeInTheDocument();
    expect(screen.queryByText('SN-1002')).not.toBeInTheDocument();
  });

  it('filters meters by Partner (including Unassigned), resets filters, and pre-fills partner on Add Meter', async () => {
    render(
      <HubMetersSetup
        user={{ id: 'u1', roleId: 'vertical_editor' }}
        permissions={{ canAccessMeterSetup: true, canReadMeterSetup: true, canCreateMeterSetup: true, canUpdateMeterSetup: true }}
      />
    );

    await waitFor(() => expect(screen.getByText('SN-1001')).toBeInTheDocument());
    expect(screen.getByText('SN-1002')).toBeInTheDocument();

    // Filter to BluSmart Mobility
    const partnerTrigger = document.getElementById('hub-meters-partner-select');
    fireEvent.click(partnerTrigger);
    fireEvent.click(screen.getByRole('option', { name: 'BluSmart Mobility' }));

    expect(screen.getByText('SN-1001')).toBeInTheDocument();
    expect(screen.queryByText('SN-1002')).not.toBeInTheDocument();

    // Add Meter pre-fills the active partner filter
    fireEvent.click(screen.getByRole('button', { name: /Add meter/i }));
    const dialog = screen.getByRole('dialog', { name: 'Add meter' });
    expect(within(dialog).getByLabelText('Default partner')).toHaveTextContent('BluSmart Mobility (BLUSMART)');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    // Filter to Unassigned (re-query trigger since BaseDropdown remounts trigger after closing searchable menu)
    fireEvent.click(document.getElementById('hub-meters-partner-select'));
    fireEvent.click(screen.getByRole('option', { name: 'Unassigned' }));
    expect(screen.queryByText('SN-1001')).not.toBeInTheDocument();
    expect(screen.getByText('SN-1002')).toBeInTheDocument();

    // Reset Filters restores all meters
    fireEvent.click(screen.getByRole('button', { name: 'Reset Filters' }));
    expect(screen.getByText('SN-1001')).toBeInTheDocument();
    expect(screen.getByText('SN-1002')).toBeInTheDocument();
  });
});
