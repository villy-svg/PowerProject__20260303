import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

let mockIsNative = true;

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => mockIsNative,
  },
}));

const mockNotifyAppReady = vi.fn();
const mockGetNativeAppInfo = vi.fn();
const mockIsNativeApkOutdated = vi.fn();
const mockGetLatestApkRelease = vi.fn();
const mockOpenApkDownload = vi.fn();
const mockCheckForUpdate = vi.fn();
const mockApplyUpdate = vi.fn();

vi.mock('../services/core/otaUpdateService', () => ({
  otaUpdateService: {
    notifyAppReady: (...args) => mockNotifyAppReady(...args),
    getNativeAppInfo: (...args) => mockGetNativeAppInfo(...args),
    isNativeApkOutdated: (...args) => mockIsNativeApkOutdated(...args),
    getLatestApkRelease: (...args) => mockGetLatestApkRelease(...args),
    openApkDownload: (...args) => mockOpenApkDownload(...args),
    checkForUpdate: (...args) => mockCheckForUpdate(...args),
    applyUpdate: (...args) => mockApplyUpdate(...args),
  },
}));

import { useOTAUpdate } from './useOTAUpdate';
import { MIN_NATIVE_APK_VERSION } from '../constants/appVersion';

describe('useOTAUpdate — native APK minimum-version detection', () => {
  beforeEach(() => {
    mockIsNative = true;
    localStorage.clear();
    vi.clearAllMocks();
    mockNotifyAppReady.mockResolvedValue(undefined);
    mockCheckForUpdate.mockResolvedValue({ hasUpdate: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('flags apkUpdateRequired and shows modal when installed APK is older than MIN_NATIVE_APK_VERSION', async () => {
    mockGetNativeAppInfo.mockResolvedValueOnce({ version: '2.4.16', rawVersion: '2.4.16', build: '33' });
    mockIsNativeApkOutdated.mockReturnValueOnce(true);
    mockGetLatestApkRelease.mockResolvedValueOnce({
      version: '2.4.19',
      apkDownloadUrl: 'https://github.com/org/repo/releases/download/ota-production-v2.4.19/app.apk',
      releaseUrl: 'https://github.com/org/repo/releases/tag/ota-production-v2.4.19',
    });
    mockOpenApkDownload.mockReturnValue(true);

    const { result } = renderHook(() => useOTAUpdate());

    await waitFor(() => {
      expect(result.current.apkUpdateRequired).toBe(true);
      expect(result.current.showApkUpdateModal).toBe(true);
      expect(result.current.nativeApkVersion).toBe('2.4.16');
      expect(result.current.apkDownloadUrl).toBe(
        'https://github.com/org/repo/releases/download/ota-production-v2.4.19/app.apk'
      );
    });

    await act(async () => {
      await result.current.downloadApkUpdate();
    });

    expect(mockOpenApkDownload).toHaveBeenCalledWith(
      'https://github.com/org/repo/releases/download/ota-production-v2.4.19/app.apk'
    );
    expect(result.current.showApkUpdateModal).toBe(false);
  });

  it('respects 24h dismissal cooldown on subsequent launches while keeping apkUpdateRequired true', async () => {
    localStorage.setItem(`ota_apk_prompt_dismissed_${MIN_NATIVE_APK_VERSION}`, Date.now().toString());
    mockGetNativeAppInfo.mockResolvedValueOnce({ version: '2.4.16', rawVersion: '2.4.16', build: '33' });
    mockIsNativeApkOutdated.mockReturnValueOnce(true);
    mockGetLatestApkRelease.mockResolvedValueOnce({
      version: '2.4.19',
      apkDownloadUrl: 'https://cdn.example/app.apk',
      releaseUrl: 'https://cdn.example/release',
    });

    const { result } = renderHook(() => useOTAUpdate());

    await waitFor(() => {
      expect(result.current.apkUpdateRequired).toBe(true);
    });
    expect(result.current.showApkUpdateModal).toBe(false);
  });

  it('does not prompt for APK update when installed APK meets MIN_NATIVE_APK_VERSION', async () => {
    mockGetNativeAppInfo.mockResolvedValueOnce({ version: '2.4.18', rawVersion: '2.4.18', build: '35' });
    mockIsNativeApkOutdated.mockReturnValueOnce(false);

    const { result } = renderHook(() => useOTAUpdate());

    await waitFor(() => {
      expect(result.current.nativeApkVersion).toBe('2.4.18');
    });
    expect(result.current.apkUpdateRequired).toBe(false);
    expect(result.current.showApkUpdateModal).toBe(false);
    expect(mockGetLatestApkRelease).not.toHaveBeenCalled();
  });

  it('is a complete no-op on web platforms', async () => {
    mockIsNative = false;
    const { result } = renderHook(() => useOTAUpdate());

    expect(result.current.apkUpdateRequired).toBe(false);
    expect(result.current.nativeApkVersion).toBeNull();
    expect(mockGetNativeAppInfo).not.toHaveBeenCalled();
  });
});
