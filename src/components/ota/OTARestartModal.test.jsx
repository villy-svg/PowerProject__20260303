import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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
});
