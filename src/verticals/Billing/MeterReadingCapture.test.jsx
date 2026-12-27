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

    // Should persist confirmed hub and show ONLY ECT active meters ordered by Partner name
    expect(localStorage.getItem(CAPTURE_HUB_STORAGE_KEY)).toBe('offline-hub-ect');
    expect(await screen.findByText('24086908')).toBeInTheDocument();
    expect(screen.getByText('SN-882014')).toBeInTheDocument();
    expect(screen.queryByText('SN-990112')).not.toBeInTheDocument();
    expect(screen.queryByText('SN-774510')).not.toBeInTheDocument();

    // Verify partner-first ordering: BluSmart Mobility (SN-882014) precedes Indofast Energy (24086908)
    const renderedNumbers = Array.from(document.querySelectorAll('.meter-capture-meter-num')).map(
      (el) => el.textContent
    );
    expect(renderedNumbers.indexOf('SN-882014')).toBeLessThan(renderedNumbers.indexOf('24086908'));

    // Slim single-row context bar shows equal-scale Hub Code switcher and date picker (no redundant 0/N captured readout)
    const hubBtn = screen.getByRole('button', { name: /Change Hub \(ECT\)/i });
    expect(hubBtn).toHaveTextContent('ECT');
    expect(screen.getByLabelText('Reading date (IST)')).toBeInTheDocument();
    expect(screen.queryByText(/meters captured/i)).not.toBeInTheDocument();
  });

  it('completes happy path: pick meter -> capture photo -> pre-filled review -> submit -> WhatsApp share', async () => {
    localStorage.setItem(CAPTURE_HUB_STORAGE_KEY, 'offline-hub-ect');
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });

    render(<MeterReadingCapture user={{ id: 'op-1', name: 'Rahul' }} />);

    // Step 1: Meter list omits Prev reading and meter label clutter, showing Partner Name cleanly
    const meterBtn = await screen.findByText('SN-882014');
    expect(screen.queryByText(/Prev:/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Bay 02 Fast Charger')).not.toBeInTheDocument();
    expect(screen.getByText('BluSmart Mobility')).toBeInTheDocument();
    fireEvent.click(meterBtn);

    // Step 2: Capture photo shows Partner Name (not code), omits Expected Unit, and renders side-by-side Take Photo + Gallery buttons
    expect(screen.getByText('BluSmart Mobility')).toBeInTheDocument();
    expect(screen.queryByText('Expected Unit')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Take Photo/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Gallery/i })).toBeInTheDocument();
    const cameraInput = screen.getByLabelText('Take meter photo with camera');
    const file = new File(['meter-photo-bytes'], 'meter.jpg', { type: 'image/jpeg' });
    fireEvent.change(cameraInput, { target: { files: [file] } });

    // Step 3: Pre-filled review hides Editor+ exception toggles for Contributors
    const partnerSelect = await screen.findByLabelText(/Partner/i);
    expect(partnerSelect).toHaveValue('offline-partner-blu');
    expect(screen.queryByRole('button', { name: /Meter Replaced \/ Reset/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Unable to Read \/ Faulty/i })).not.toBeInTheDocument();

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

  it('shows seamless exception toggle buttons for Editor+ roles (canReview=true)', async () => {
    localStorage.setItem(CAPTURE_HUB_STORAGE_KEY, 'offline-hub-ect');
    render(<MeterReadingCapture user={{ id: 'ed-1', name: 'Editor' }} canReview={true} />);

    fireEvent.click(await screen.findByText('SN-882014'));
    fireEvent.change(screen.getByLabelText('Take meter photo with camera'), {
      target: { files: [new File(['img'], 'meter.jpg', { type: 'image/jpeg' })] },
    });

    const resetBtn = await screen.findByRole('button', { name: /Meter Replaced \/ Reset/i });
    const faultyBtn = screen.getByRole('button', { name: /Unable to Read \/ Faulty/i });
    expect(resetBtn).toHaveAttribute('aria-pressed', 'false');
    expect(faultyBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(faultyBtn);
    expect(faultyBtn).toHaveAttribute('aria-pressed', 'true');
    expect(resetBtn).toBeDisabled();
    expect(screen.queryByLabelText(/Current Reading/i)).not.toBeInTheDocument();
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

  it('detects an already-listed hub meter during Flag Unlisted Meter, blocks duplicate unlisted submit, and switches cleanly', async () => {
    localStorage.setItem(CAPTURE_HUB_STORAGE_KEY, 'offline-hub-ect');
    render(<MeterReadingCapture user={{ id: 'op-1', name: 'Rahul' }} />);

    fireEvent.click(await screen.findByRole('button', { name: /Flag Unlisted Meter/i }));
    fireEvent.change(screen.getByLabelText('Take meter photo with camera'), {
      target: { files: [new File(['img'], 'meter.jpg', { type: 'image/jpeg' })] },
    });

    // Type an active meter that already exists in ECT (SN-882014 / MTR_ECT_02)
    const meterNumInput = await screen.findByLabelText(/Meter Number/i);
    fireEvent.change(meterNumInput, { target: { value: 'SN-882014' } });

    expect(await screen.findByText(/is already listed in ECT/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Current Reading/i), { target: { value: '15500' } });

    // Direct unlisted submit is blocked while the exact meter already exists in ECT
    fireEvent.click(screen.getByRole('button', { name: 'Submit Reading' }));
    expect(await screen.findByText(/Tap "Switch to SN-882014" above/i)).toBeInTheDocument();

    // Switching keeps the photo & reading input and submits as a normal linked reading
    fireEvent.click(screen.getByRole('button', { name: /Switch to SN-882014/i }));
    expect(screen.queryByLabelText(/Meter Number/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Current Reading/i)).toHaveValue('15500');

    fireEvent.click(screen.getByRole('button', { name: 'Submit Reading' }));
    expect(await screen.findByText('Reading Saved')).toBeInTheDocument();
    expect(screen.queryByText(/METER READING \(UNLISTED\)/i)).not.toBeInTheDocument();
    expect(screen.getByText(/#ECT #SN882014 #BLUSMART/i)).toBeInTheDocument();
  });

  it('hides inline search bar when delegated to bottom bar (hideInlineSearch=true) and shows clearable active search chip', async () => {
    localStorage.setItem(CAPTURE_HUB_STORAGE_KEY, 'offline-hub-ect');
    const onSearchChange = vi.fn();

    render(
      <MeterReadingCapture
        user={{ id: 'op-1', name: 'Rahul' }}
        search="BluSmart"
        onSearchChange={onSearchChange}
        hideInlineSearch={true}
      />
    );

    expect(await screen.findByText('SN-882014')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Search meter or partner/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Search: “BluSmart”/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onSearchChange).toHaveBeenCalledWith('');
  });
});
