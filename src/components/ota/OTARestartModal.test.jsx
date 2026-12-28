import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import OTARestartModal from './OTARestartModal';

describe('OTARestartModal', () => {
  it('only triggers restart once on rapid double-tap and disables the button', () => {
    const onRestartNow = vi.fn();
    render(<OTARestartModal currentVersion="2.4.9" newVersion="2.4.11" onRestartNow={onRestartNow} onRestartLater={vi.fn()} />);
    const btn = screen.getByRole('button', { name: 'Restart Now' });
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(onRestartNow).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /Restarting/ })).toBeDisabled();
  });

  it('calls onRestartLater', () => {
    const onRestartLater = vi.fn();
    render(<OTARestartModal onRestartNow={vi.fn()} onRestartLater={onRestartLater} />);
    fireEvent.click(screen.getByRole('button', { name: 'Restart Later' }));
    expect(onRestartLater).toHaveBeenCalled();
  });

  it('supports mode="apk" with APK version chip, Download APK CTA, and Later dismiss', async () => {
    const onDownloadApk = vi.fn().mockResolvedValue(true);
    const onDismiss = vi.fn();
    render(
      <OTARestartModal
        mode="apk"
        currentVersion="2.4.16"
        newVersion="2.4.19"
        onDownloadApk={onDownloadApk}
        onDismiss={onDismiss}
      />
    );

    expect(screen.getByText('APK Update Required')).toBeInTheDocument();
    expect(screen.getByText('APK v2.4.16')).toBeInTheDocument();
    expect(screen.getByText('v2.4.19')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Download APK' }));
    expect(onDownloadApk).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Later' })).not.toBeDisabled();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
