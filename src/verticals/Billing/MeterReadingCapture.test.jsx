import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import MeterReadingCapture from './MeterReadingCapture';

vi.mock('browser-image-compression', () => ({
  default: vi.fn(async (file) => file),
}));

vi.mock('../../services/core/offlineSnapshotService', () => ({
  isOfflineBypassEnv: () => true,
}));

vi.mock('../../services/core/supabaseClient', () => ({
  supabase: {
    from: vi.fn(),
    storage: { from: vi.fn() },
  },
}));

import { CAPTURE_HUB_STORAGE_KEY } from '../../services/billing/billingMeterCaptureService';

describe('MeterReadingCapture (Sub-Runbook 1C)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:mock-meter-photo');
    globalThis.URL.revokeObjectURL = vi.fn();
  });

  it('asks for one-time hub confirmation, remembers it, and shows ONLY active meters for that hub', async () => {
    render(<MeterReadingCapture user={{ id: 'op-1', name: 'Rahul' }} />);

    expect(await screen.findByText('Confirm Your Hub')).toBeInTheDocument();

    // Hub picker renders compact hub-code matrix (reusing DropdownSystem grid)
    const ectTile = screen.getByRole('radio', { name: /ECT — Electronic City Phase II/i });
    expect(ectTile).toHaveTextContent('ECT');
    expect(ectTile).toHaveClass('custom-dropdown-option');

    // Select Electronic City Phase II (ECT), verify selected preview, and confirm
    fireEvent.click(ectTile);
    expect(screen.getByText(/Electronic City Phase II/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Hub' }));

    // Should persist confirmed hub and show ONLY ECT active meters (not HDI or HPF meters)
    expect(localStorage.getItem(CAPTURE_HUB_STORAGE_KEY)).toBe('offline-hub-ect');
    expect(await screen.findByText('24086908')).toBeInTheDocument();
    expect(screen.getByText('SN-882014')).toBeInTheDocument();
    expect(screen.queryByText('SN-990112')).not.toBeInTheDocument();
    expect(screen.queryByText('SN-774510')).not.toBeInTheDocument();

    // Context topbar shows hub switcher, accessible date picker, and capture progress readout
    expect(screen.getByRole('button', { name: 'Change Hub' })).toBeInTheDocument();
    expect(screen.getByLabelText('Reading date (IST)')).toBeInTheDocument();
    expect(screen.getByLabelText(/of \d+ meters captured/i)).toBeInTheDocument();
  });

  it('completes happy path: pick meter -> capture photo -> pre-filled review -> submit -> WhatsApp share', async () => {
    localStorage.setItem(CAPTURE_HUB_STORAGE_KEY, 'offline-hub-ect');
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });

    render(<MeterReadingCapture user={{ id: 'op-1', name: 'Rahul' }} />);

    // Step 1: Select meter number SN-882014 (Bay 02 Fast Charger, pre-mapped to BLUSMART)
    const meterBtn = await screen.findByText('SN-882014');
    fireEvent.click(meterBtn);

    // Step 2: Capture photo
    expect(screen.getByRole('button', { name: /Take Meter Photo/i })).toBeInTheDocument();
    const cameraInput = screen.getByLabelText('Take meter photo with camera');
    const file = new File(['meter-photo-bytes'], 'meter.jpg', { type: 'image/jpeg' });
    fireEvent.change(cameraInput, { target: { files: [file] } });

    // Step 3: Pre-filled review screen shows Partner pre-selected (BLUSMART) and Hub (ECT)
    const partnerSelect = await screen.findByLabelText(/Partner/i);
    expect(partnerSelect).toHaveValue('offline-partner-blu');

    const readingInput = screen.getByLabelText(/Current Reading/i);
    fireEvent.change(readingInput, { target: { value: '15500' } });

    fireEvent.click(screen.getByRole('button', { name: 'Submit Reading' }));

    // Step 4: Saved & Share to WhatsApp with searchable caption
    expect(await screen.findByText('Reading Saved')).toBeInTheDocument();
    expect(screen.getByText(/#ECT #SN882014 #BLUSMART/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Share to WhatsApp' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Reading: 15500 kWh'));
    });
  });

  it('supports flagging an unlisted meter when meter number is missing from hub list', async () => {
    localStorage.setItem(CAPTURE_HUB_STORAGE_KEY, 'offline-hub-ect');
    render(<MeterReadingCapture user={{ id: 'op-1', name: 'Rahul' }} />);

    const unlistedBtn = await screen.findByRole('button', { name: /Flag Unlisted Meter/i });
    fireEvent.click(unlistedBtn);

    const cameraInput = screen.getByLabelText('Take meter photo with camera');
    fireEvent.change(cameraInput, {
      target: { files: [new File(['img'], 'unlisted.jpg', { type: 'image/jpeg' })] },
    });

    const meterNumInput = await screen.findByLabelText(/Meter Number/i);
    fireEvent.change(meterNumInput, { target: { value: '99887766' } });
    fireEvent.change(screen.getByLabelText(/Current Reading/i), { target: { value: '420' } });
    fireEvent.change(screen.getByLabelText(/Notes/i), { target: { value: 'New charger bay' } });

    fireEvent.click(screen.getByRole('button', { name: 'Submit Reading' }));
    expect(await screen.findByText('Reading Saved')).toBeInTheDocument();
    expect(screen.getByText(/METER READING \(UNLISTED\)/i)).toBeInTheDocument();
    expect(screen.getByText(/#99887766/i)).toBeInTheDocument();
  });
});
