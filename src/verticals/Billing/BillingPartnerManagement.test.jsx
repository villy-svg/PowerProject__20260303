import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import BillingPartnerManagement from './BillingPartnerManagement';

const mockListPartners = vi.fn();
const mockCreatePartner = vi.fn();
const mockUpdatePartner = vi.fn();

const mockUseLayoutShell = vi.fn(() => ({ isMobile: false }));

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => mockUseLayoutShell(),
}));

vi.mock('../../services/billing/billingPartnerService', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    billingPartnerService: {
      listPartners: (...args) => mockListPartners(...args),
      createPartner: (...args) => mockCreatePartner(...args),
      updatePartner: (...args) => mockUpdatePartner(...args),
    },
  };
});

vi.mock('../../components/layout/MasterPageHeader', () => ({
  default: ({ title, description, rightActions, canAdd, onAddClick, addLabel }) => (
    <header>
      <h1>{title}</h1>
      <p>{description}</p>
      {canAdd && (
        <button type="button" onClick={onAddClick}>
          {addLabel || 'Add'}
        </button>
      )}
      {rightActions}
    </header>
  ),
}));

describe('BillingPartnerManagement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseLayoutShell.mockReturnValue({ isMobile: false });
  });

  it('blocks users without config or master_admin access', () => {
    render(
      <BillingPartnerManagement
        user={{ roleId: 'vertical_contributor' }}
        permissions={{ canAccessConfig: false }}
        setActiveVertical={vi.fn()}
      />
    );
    expect(screen.getByText('Access Restricted')).toBeInTheDocument();
  });

  it('loads and filters partners via BoardViewToggle, Search, and Show archived BoardFilterPill', async () => {
    mockListPartners.mockResolvedValue([
      { id: '1', partner_name: 'BluSmart', partner_code: 'BLUSMART', whatsapp_tag: '#BluSmart', partner_type: 'client', is_active: true },
      { id: '2', partner_name: 'BESCOM Power', partner_code: 'BESCOM', whatsapp_tag: '#BESCOM', partner_type: 'vendor', is_active: true },
      { id: '3', partner_name: 'Tata Power', partner_code: 'TATAPOWER', whatsapp_tag: '#TataPower', partner_type: 'both', is_active: true },
      { id: '4', partner_name: 'Legacy Fleet', partner_code: 'LEGACY', whatsapp_tag: '#Legacy', partner_type: 'client', is_active: false },
    ]);

    render(
      <BillingPartnerManagement
        user={{ id: 'u1', roleId: 'master_admin' }}
        permissions={{ canAccessConfig: true }}
        setActiveVertical={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('BluSmart')).toBeInTheDocument();
      expect(screen.getByText('BESCOM Power')).toBeInTheDocument();
      expect(screen.getByText('Tata Power')).toBeInTheDocument();
    });
    expect(screen.queryByText('Legacy Fleet')).not.toBeInTheDocument();

    // Filter via BoardViewToggle
    fireEvent.click(screen.getByRole('button', { name: 'Vendors' }));
    expect(screen.queryByText('BluSmart')).not.toBeInTheDocument();
    expect(screen.getByText('BESCOM Power')).toBeInTheDocument();
    expect(screen.queryByText('Tata Power')).not.toBeInTheDocument();

    // Reset to All and toggle Show archived pill
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    const archivedPill = screen.getByRole('button', { name: /Show archived/i });
    expect(archivedPill).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(archivedPill);
    expect(archivedPill).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Legacy Fleet')).toBeInTheDocument();

    // Search + clear button
    const searchInput = screen.getByLabelText('Search partners');
    fireEvent.change(searchInput, { target: { value: 'BESCOM' } });
    expect(screen.getByText('BESCOM Power')).toBeInTheDocument();
    expect(screen.queryByText('BluSmart')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByText('BluSmart')).toBeInTheDocument();
  });

  it('creates a partner via FormModalShell, toggles Count in totals, updates relationship type, and archives quietly', async () => {
    mockListPartners.mockResolvedValue([
      { id: '1', partner_name: 'BluSmart', partner_code: 'BLUSMART', whatsapp_tag: '#BluSmart', partner_type: 'client', extra_data: {}, is_active: true },
    ]);
    mockCreatePartner.mockResolvedValue({
      id: '2',
      partner_name: 'Lithium Urban',
      partner_code: 'LITHIUM_URBAN',
      whatsapp_tag: '#LithiumUrban',
      partner_type: 'both',
      extra_data: {},
      is_active: true,
    });
    mockUpdatePartner
      .mockResolvedValueOnce({
        id: '1',
        partner_name: 'BluSmart',
        partner_code: 'BLUSMART',
        whatsapp_tag: '#BluSmart',
        partner_type: 'client',
        extra_data: { exclude_from_unit_totals: true },
        is_active: true,
      })
      .mockResolvedValueOnce({
        id: '1',
        partner_name: 'BluSmart',
        partner_code: 'BLUSMART',
        whatsapp_tag: '#BluSmart',
        partner_type: 'vendor',
        extra_data: { exclude_from_unit_totals: true },
        is_active: true,
      })
      .mockResolvedValueOnce({
        id: '1',
        partner_name: 'BluSmart',
        partner_code: 'BLUSMART',
        whatsapp_tag: '#BluSmart',
        partner_type: 'vendor',
        extra_data: { exclude_from_unit_totals: true },
        is_active: false,
      });

    render(
      <BillingPartnerManagement
        user={{ id: 'u1', roleId: 'master_admin' }}
        permissions={{ canAccessConfig: true }}
        setActiveVertical={vi.fn()}
      />
    );

    await waitFor(() => expect(screen.getByText('BluSmart')).toBeInTheDocument());

    // Open Add Partner modal via header button and submit
    fireEvent.click(screen.getByRole('button', { name: 'Add Partner' }));
    fireEvent.change(screen.getByPlaceholderText('e.g. BluSmart Mobility'), { target: { value: 'Lithium Urban' } });
    fireEvent.click(screen.getByLabelText('Relationship type'));
    const formListbox = screen.getByRole('listbox');
    fireEvent.click(within(formListbox).getByText('Both (Client & Vendor)'));
    fireEvent.click(screen.getByRole('button', { name: 'Add partner' }));

    await waitFor(() => expect(screen.getByText('Lithium Urban')).toBeInTheDocument());
    expect(mockCreatePartner).toHaveBeenCalledWith(
      expect.objectContaining({
        partner_name: 'Lithium Urban',
        partner_code: 'LITHIUM_URBAN',
        whatsapp_tag: '#LithiumUrban',
        partner_type: 'both',
        exclude_from_unit_totals: false,
      })
    );

    // Toggle Count in totals switch off for BluSmart
    const bluSmartRow = screen.getByText('BluSmart').closest('tr');
    const totalsSwitch = within(bluSmartRow).getByRole('switch', { name: /Count BluSmart in total units/i });
    expect(totalsSwitch).toBeChecked();
    fireEvent.click(totalsSwitch);
    await waitFor(() =>
      expect(mockUpdatePartner).toHaveBeenCalledWith('1', {
        extra_data: { exclude_from_unit_totals: true },
      })
    );

    // Update BluSmart relationship type via inline BaseDropdown
    fireEvent.click(within(bluSmartRow).getByRole('button', { expanded: false }));
    const rowListbox = screen.getByRole('listbox');
    fireEvent.click(within(rowListbox).getByText('Vendor'));
    await waitFor(() => expect(mockUpdatePartner).toHaveBeenCalledWith('1', { partner_type: 'vendor' }));

    // Archive BluSmart uses quiet borderless .sys-inline-action (never .halo-button)
    const archiveBtn = within(bluSmartRow).getByRole('button', { name: 'Archive' });
    expect(archiveBtn).toHaveClass('sys-inline-action');
    expect(archiveBtn).not.toHaveClass('halo-button');
    fireEvent.click(archiveBtn);
    await waitFor(() => expect(mockUpdatePartner).toHaveBeenCalledWith('1', { is_active: false }));
  });

  it('renders read-only Accounts directory when embedded for non-admin Billing users on phone', async () => {
    mockUseLayoutShell.mockReturnValue({ isMobile: true });
    mockListPartners.mockResolvedValue([
      { id: '1', partner_name: 'BluSmart', partner_code: 'BLUSMART', whatsapp_tag: '#BluSmart', partner_type: 'client', extra_data: { exclude_from_unit_totals: true }, is_active: true },
    ]);

    render(
      <BillingPartnerManagement
        embedded={true}
        user={{ id: 'u2', roleId: 'vertical_viewer' }}
        permissions={{ canAccessMeterReadings: true, canRead: true, canAccessConfig: false }}
        setActiveVertical={vi.fn()}
      />
    );

    await waitFor(() => expect(screen.getByText('BluSmart')).toBeInTheDocument());
    expect(screen.getByText(/#BluSmart/)).toBeInTheDocument();
    expect(screen.getByText('Excluded')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
  });
});
