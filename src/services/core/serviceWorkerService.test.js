import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const isNativePlatform = vi.fn();
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => isNativePlatform() } }));

import { setupServiceWorker, removeLegacyServiceWorkers } from './serviceWorkerService';

describe('serviceWorkerService', () => {
  const originalCaches = window.caches;
  let unregister;
  let deleteCache;

  beforeEach(() => {
    unregister = vi.fn().mockResolvedValue(true);
    deleteCache = vi.fn().mockResolvedValue(true);
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistrations: vi.fn().mockResolvedValue([{ unregister }, { unregister }]) },
    });
    Object.defineProperty(window, 'caches', {
      configurable: true,
      value: {
        keys: vi.fn().mockResolvedValue(['workbox-precache-v2-https://localhost/', 'vite-hashed-assets', 'my-app-data']),
        delete: deleteCache,
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'caches', { configurable: true, value: originalCaches });
    delete navigator.serviceWorker;
    vi.clearAllMocks();
  });

  it('unregisters workers and deletes only Workbox/vite caches', async () => {
    await removeLegacyServiceWorkers();
    expect(unregister).toHaveBeenCalledTimes(2);
    expect(deleteCache).toHaveBeenCalledTimes(2);
    expect(deleteCache).not.toHaveBeenCalledWith('my-app-data');
  });

  it('never throws when serviceWorker/caches APIs fail', async () => {
    navigator.serviceWorker.getRegistrations = vi.fn().mockRejectedValue(new Error('boom'));
    window.caches.keys = vi.fn().mockRejectedValue(new Error('stalled'));
    await expect(removeLegacyServiceWorkers()).resolves.toBeUndefined();
  });

  it('handles WebViews without serviceWorker support', async () => {
    delete navigator.serviceWorker;
    await expect(removeLegacyServiceWorkers()).resolves.toBeUndefined();
  });

  it('on native: cleans up and does not register', async () => {
    isNativePlatform.mockReturnValue(true);
    setupServiceWorker();
    await vi.waitFor(() => expect(unregister).toHaveBeenCalledTimes(2));
  });
});
