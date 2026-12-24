import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockGetCachedCatalog = vi.fn();
const mockListDraftInvoices = vi.fn();
const mockSyncCatalog = vi.fn();
const mockCreateDraftInvoice = vi.fn();
const mockDeleteDraftHistoryEntry = vi.fn();
const mockUseLayoutShell = vi.fn(() => ({ isMobile: false, isDesktop: true }));

vi.mock('../../services/core/zohoBooksService', () => ({
  zohoBooksService: {
    getCachedCatalog: (...args) => mockGetCachedCatalog(...args),
    listDraftInvoices: (...args) => mockListDraftInvoices(...args),
    syncCatalog: (...args) => mockSyncCatalog(...args),
    createDraftInvoice: (...args) => mockCreateDraftInvoice(...args),
    deleteDraftHistoryEntry: (...args) => mockDeleteDraftHistoryEntry(...args),
  },
}));

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => mockUseLayoutShell(),
}));

vi.mock('../../components/layout/MasterPageHeader', () => ({
  default: ({ title, description, rightActions }) => (
    <header>
      <h1>{title}</h1>
      <p>{description}</p>
      <div>{rightActions}</div>
    </header>
  ),
}));

import ZohoInvoicingBoard from './ZohoInvoicingBoard';
import { normalizeContextName, resolveTooltipContent } from '../../constants/rbacCatalog';

const SAMPLE_CATALOG = {
  customers: [
    {
      contact_id: 'cust_1',
      contact_name: 'PowerPod Fleet Pvt Ltd',
      company_name: 'PowerPod Fleet',
      gst_no: '29ABCDE1234F1Z5',
      place_of_contact: 'KA',
      currency_code: 'INR',
      payment_terms: 15,
    },
  ],
  items: [
    {
      item_id: 'item_1',
      name: 'Hub Charging Subscription',
      description: 'Monthly EV charging hub plan',
      rate: 1000,
      tax_id: 'tax_18',
      tax_name: 'GST 18%',
      tax_percentage: 18,
    },
  ],
  taxes: [
    {
      tax_id: 'tax_18',
      tax_name: 'GST 18%',
      tax_percentage: 18,
    },
  ],
  syncedAt: {
    customers: '2026-12-01T06:00:00Z',
    items: '2026-12-01T06:00:00Z',
    taxes: '2026-12-01T06:00:00Z',
  },
};

const SAMPLE_DRAFTS = [
  {
    id: 'row-1',
    zoho_invoice_id: 'zoho-inv-1',
    zoho_invoice_number: 'INV-2026-001',
    customer_name: 'PowerPod Fleet Pvt Ltd',
    invoice_date: '2026-12-01',
    due_date: '2026-12-16',
    total_amount: 1180,
    currency_code: 'INR',
    status: 'draft',
    created_by_name: 'Villy',
    zoho_invoice_url: 'https://books.zoho.in/app/123#/invoices/zoho-inv-1',
  },
];

describe('ZohoInvoicingBoard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseLayoutShell.mockReturnValue({ isMobile: false, isDesktop: true });
    mockGetCachedCatalog.mockResolvedValue(SAMPLE_CATALOG);
    mockListDraftInvoices.mockResolvedValue(SAMPLE_DRAFTS);
  });

  it('blocks access when canAccessZohoInvoicing is false', () => {
    render(
      <ZohoInvoicingBoard
        permissions={{ canAccessZohoInvoicing: false, canRead: false, canCreate: false }}
      />
    );

    expect(screen.getByText(/Access Restricted/i)).toBeInTheDocument();
    expect(mockGetCachedCatalog).not.toHaveBeenCalled();
  });

  it('renders read-only view for Viewer role without create/sync/delete controls', async () => {
    render(
      <ZohoInvoicingBoard
        permissions={{
          canAccessZohoInvoicing: true,
          canReadZohoInvoicing: true,
          canCreateZohoInvoicing: false,
          canDeleteZohoInvoicing: false,
          canRead: true,
          canCreate: false,
          canDelete: false,
        }}
      />
    );

    expect(await screen.findByText('INV-2026-001')).toBeInTheDocument();
    expect(screen.queryByText('+ New Draft Invoice')).not.toBeInTheDocument();
    expect(screen.queryByText('Sync Zoho Catalog')).not.toBeInTheDocument();
    expect(screen.queryByText('Remove')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open in Zoho/i })).toHaveAttribute(
      'href',
      'https://books.zoho.in/app/123#/invoices/zoho-inv-1'
    );
  });

  it('allows authorized user to create a Draft Invoice from cached catalog', async () => {
    mockCreateDraftInvoice.mockResolvedValue({
      success: true,
      zohoInvoiceNumber: 'INV-2026-002',
      zohoInvoiceUrl: 'https://books.zoho.in/app/123#/invoices/zoho-inv-2',
      apiCallsUsed: 1,
      invoice: {
        id: 'row-2',
        zoho_invoice_id: 'zoho-inv-2',
        zoho_invoice_number: 'INV-2026-002',
        customer_name: 'PowerPod Fleet Pvt Ltd',
        invoice_date: '2026-12-01',
        total_amount: 1180,
        currency_code: 'INR',
        status: 'draft',
      },
    });

    render(
      <ZohoInvoicingBoard
        permissions={{
          canAccessZohoInvoicing: true,
          canReadZohoInvoicing: true,
          canCreateZohoInvoicing: true,
          canDeleteZohoInvoicing: true,
        }}
      />
    );

    expect(await screen.findByText('INV-2026-001')).toBeInTheDocument();

    fireEvent.click(screen.getByText('+ New Draft Invoice'));
    expect(screen.getByText('New Zoho Books Draft Invoice')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Select Customer'), {
      target: { value: 'cust_1' },
    });

    fireEvent.change(screen.getByLabelText('Catalog item for line 1'), {
      target: { value: 'item_1' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Save Draft in Zoho Books/i }));

    await waitFor(() => {
      expect(mockCreateDraftInvoice).toHaveBeenCalledTimes(1);
    });

    expect(mockCreateDraftInvoice).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_id: 'cust_1',
        place_of_supply: 'KA',
        idempotency_key: expect.any(String),
        line_items: [
          expect.objectContaining({
            item_id: 'item_1',
            name: 'Hub Charging Subscription',
            quantity: 1,
            rate: 1000,
            tax_id: 'tax_18',
          }),
        ],
      })
    );

    expect(await screen.findByText('INV-2026-002')).toBeInTheDocument();
  });

  it('renders mobile card view when viewport is mobile', async () => {
    mockUseLayoutShell.mockReturnValue({ isMobile: true, isDesktop: false });

    render(
      <ZohoInvoicingBoard
        permissions={{
          canAccessZohoInvoicing: true,
          canReadZohoInvoicing: true,
          canCreateZohoInvoicing: true,
        }}
      />
    );

    expect(await screen.findByText('INV-2026-001')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows empty state when no drafts exist yet', async () => {
    mockListDraftInvoices.mockResolvedValue([]);

    render(
      <ZohoInvoicingBoard
        permissions={{
          canAccessZohoInvoicing: true,
          canReadZohoInvoicing: true,
          canCreateZohoInvoicing: true,
        }}
      />
    );

    expect(await screen.findByText(/No draft invoices created yet/i)).toBeInTheDocument();
  });

  it('uses inline two-click confirmation instead of window.confirm when removing draft history', async () => {
    mockDeleteDraftHistoryEntry.mockResolvedValue({ success: true });
    const origConfirm = window.confirm;
    const confirmSpy = vi.fn();
    window.confirm = confirmSpy;

    try {
      render(
        <ZohoInvoicingBoard
          permissions={{
            canAccessZohoInvoicing: true,
            canReadZohoInvoicing: true,
            canCreateZohoInvoicing: true,
            canDeleteZohoInvoicing: true,
          }}
        />
      );

      expect(await screen.findByText('INV-2026-001')).toBeInTheDocument();

      // First click opens inline confirmation without native confirm dialog
      fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
      expect(confirmSpy).not.toHaveBeenCalled();
      expect(mockDeleteDraftHistoryEntry).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Confirm Delete' })).toBeInTheDocument();

      // Cancel aborts removal cleanly
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('button', { name: 'Confirm Delete' })).not.toBeInTheDocument();
      expect(mockDeleteDraftHistoryEntry).not.toHaveBeenCalled();

      // Second flow confirms deletion
      fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

      await waitFor(() => {
        expect(mockDeleteDraftHistoryEntry).toHaveBeenCalledWith('row-1');
      });
      expect(confirmSpy).not.toHaveBeenCalled();
    } finally {
      window.confirm = origConfirm;
    }
  });

  it('uses master-dropdown selects inside TaskModal and closes DraftInvoiceModal on Escape', async () => {
    render(
      <ZohoInvoicingBoard
        permissions={{
          canAccessZohoInvoicing: true,
          canReadZohoInvoicing: true,
          canCreateZohoInvoicing: true,
        }}
      />
    );

    expect(await screen.findByText('INV-2026-001')).toBeInTheDocument();

    fireEvent.click(screen.getByText('+ New Draft Invoice'));
    expect(screen.getByRole('dialog', { name: 'New Zoho Books Draft Invoice' })).toBeInTheDocument();
    expect(screen.getByLabelText('Select Customer')).toHaveClass('master-dropdown');
    expect(screen.getByLabelText('Catalog item for line 1')).toHaveClass('master-dropdown');
    expect(screen.getByLabelText('Tax for line 1')).toHaveClass('master-dropdown');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'New Zoho Books Draft Invoice' })).not.toBeInTheDocument();
  });

  it('resolves Billing and Zoho Draft Invoicing in rbacCatalog without generic fallback', () => {
    expect(normalizeContextName('billing')).toBe('Billing');
    expect(normalizeContextName('zoho_invoicing')).toBe('Zoho Draft Invoicing');

    const tooltip = resolveTooltipContent({
      tooltipType: 'role',
      level: 'contributor',
      contextName: 'Zoho Draft Invoicing',
    });
    expect(tooltip.summary).toMatch(/Draft Invoices in Zoho Books/i);
  });
});
