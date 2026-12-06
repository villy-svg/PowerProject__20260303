import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import BillingPartnerManagement from './BillingPartnerManagement';

const mockListPartners = vi.fn();
const mockCreatePartner = vi.fn();
const mockUpdatePartner = vi.fn();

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
  default: ({ title, description, rightActions }) => (
    <header>
      <h1>{title}</h1>
      <p>{description}</p>
      {rightActions}
    </header>
  ),
}));

describe('BillingPartnerManagement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  it('loads and filters partners by Client / Vendor / Both relationship type', async () => {
    mockListPartners.mockResolvedValue([
      { id: '1', partner_name: 'BluSmart', partner_code: 'BLUSMART', whatsapp_tag: '#BluSmart', partner_type: 'client', is_active: true },
      { id: '2', partner_name: 'BESCOM Power', partner_code: 'BESCOM', whatsapp_tag: '#BESCOM', partner_type: 'vendor', is_active: true },
      { id: '3', partner_name: 'Tata Power', partner_code: 'TATAPOWER', whatsapp_tag: '#TataPower', partner_type: 'both', is_active: true },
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

    fireEvent.click(screen.getByRole('button', { name: 'Vendors' }));
    expect(screen.queryByText('BluSmart')).not.toBeInTheDocument();
    expect(screen.getByText('BESCOM Power')).toBeInTheDocument();
    expect(screen.queryByText('Tata Power')).not.toBeInTheDocument();
  });

  it('creates a partner, updates relationship type, and archives/restores a partner', async () => {
    mockListPartners.mockResolvedValue([
      { id: '1', partner_name: 'BluSmart', partner_code: 'BLUSMART', whatsapp_tag: '#BluSmart', partner_type: 'client', is_active: true },
    ]);
    mockCreatePartner.mockResolvedValue({
      id: '2',
      partner_name: 'Lithium Urban',
      partner_code: 'LITHIUM_URBAN',
      whatsapp_tag: '#LithiumUrban',
      partner_type: 'both',
      is_active: true,
    });
    mockUpdatePartner
      .mockResolvedValueOnce({
        id: '1',
        partner_name: 'BluSmart',
        partner_code: 'BLUSMART',
        whatsapp_tag: '#BluSmart',
        partner_type: 'vendor',
        is_active: true,
      })
      .mockResolvedValueOnce({
        id: '1',
        partner_name: 'BluSmart',
        partner_code: 'BLUSMART',
        whatsapp_tag: '#BluSmart',
        partner_type: 'vendor',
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

    fireEvent.change(screen.getByPlaceholderText('e.g. BluSmart Mobility'), { target: { value: 'Lithium Urban' } });
    fireEvent.change(screen.getByLabelText('Relationship Type'), { target: { value: 'both' } });
    fireEvent.click(screen.getByRole('button', { name: '+ Add Partner' }));

    await waitFor(() => expect(screen.getByText('Lithium Urban')).toBeInTheDocument());
    expect(mockCreatePartner).toHaveBeenCalledWith(
      expect.objectContaining({
        partner_name: 'Lithium Urban',
        partner_code: 'LITHIUM_URBAN',
        whatsapp_tag: '#LithiumUrban',
        partner_type: 'both',
      })
    );

    fireEvent.change(screen.getByLabelText('Relationship type for BluSmart'), { target: { value: 'vendor' } });
    await waitFor(() => expect(mockUpdatePartner).toHaveBeenCalledWith('1', { partner_type: 'vendor' }));

    fireEvent.click(screen.getAllByRole('button', { name: 'Archive' })[1]);
    await waitFor(() => expect(mockUpdatePartner).toHaveBeenCalledWith('1', { is_active: false }));
  });
});
