import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let mockIsNative = false;
const mockAppGetInfo = vi.fn();

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => mockIsNative,
  },
}));

vi.mock('@capacitor/app', () => ({
  App: {
    getInfo: (...args) => mockAppGetInfo(...args),
  },
}));

vi.mock('@capgo/capacitor-updater', () => ({
  CapacitorUpdater: {
    download: vi.fn(),
    next: vi.fn(),
    notifyAppReady: vi.fn(),
    reload: vi.fn(),
  },
}));

import { otaUpdateService } from './otaUpdateService';
import { APP_VERSION, MIN_NATIVE_APK_VERSION } from '../../constants/appVersion';

describe('otaUpdateService', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    mockIsNative = false;
    vi.clearAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  describe('normalizeSemver & isNewerVersion', () => {
    it('strips leading v and flavor suffixes like -staging so staging APKs compare cleanly', () => {
      expect(otaUpdateService.normalizeSemver('2.4.18-staging')).toBe('2.4.18');
      expect(otaUpdateService.normalizeSemver('v2.4.19')).toBe('2.4.19');
      expect(otaUpdateService.isNewerVersion('2.4.18', '2.4.18-staging')).toBe(false);
      expect(otaUpdateService.isNewerVersion('2.4.19', '2.4.18-staging')).toBe(true);
      expect(otaUpdateService.isNewerVersion('2.4.18', '2.4.17-staging')).toBe(true);
    });

    it('detects outdated native APKs against MIN_NATIVE_APK_VERSION without false positives', () => {
      expect(otaUpdateService.isNativeApkOutdated('2.4.16', '2.4.18')).toBe(true);
      expect(otaUpdateService.isNativeApkOutdated('2.4.17-staging', '2.4.18')).toBe(true);
      expect(otaUpdateService.isNativeApkOutdated('2.4.18', '2.4.18')).toBe(false);
      expect(otaUpdateService.isNativeApkOutdated('2.4.18-staging', '2.4.18')).toBe(false);
      expect(otaUpdateService.isNativeApkOutdated('2.4.21', '2.4.18')).toBe(false);
      expect(otaUpdateService.isNativeApkOutdated(null, '2.4.18')).toBe(false);
      expect(MIN_NATIVE_APK_VERSION).toBe('2.4.18');
    });
  });

  describe('getNativeAppInfo', () => {
    it('returns null on web without calling App.getInfo', async () => {
      mockIsNative = false;
      const info = await otaUpdateService.getNativeAppInfo();
      expect(info).toBeNull();
      expect(mockAppGetInfo).not.toHaveBeenCalled();
    });

    it('returns normalized version and build on native platforms', async () => {
      mockIsNative = true;
      mockAppGetInfo.mockResolvedValueOnce({ version: '2.4.16-staging', build: '33' });
      const info = await otaUpdateService.getNativeAppInfo();
      expect(info).toEqual({
        version: '2.4.16',
        rawVersion: '2.4.16-staging',
        build: '33',
      });
    });

    it('returns null gracefully if App.getInfo rejects', async () => {
      mockIsNative = true;
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      mockAppGetInfo.mockRejectedValueOnce(new Error('App plugin error'));
      const info = await otaUpdateService.getNativeAppInfo();
      expect(info).toBeNull();
      expect(warnSpy).toHaveBeenCalled();
    });
  });

  describe('checkForUpdate & getLatestApkRelease', () => {
    it('resolves both ota-bundle.zip and .apk download URLs from GitHub Releases', async () => {
      mockIsNative = true;
      const env = otaUpdateService.getCurrentEnvironment();
      const prefix = env === 'staging' ? 'ota-staging-v' : 'ota-production-v';

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          {
            tag_name: `${prefix}9.9.9`,
            draft: false,
            prerelease: env === 'staging',
            html_url: `https://github.com/villy-svg/PowerProject__20260303/releases/tag/${prefix}9.9.9`,
            body: 'Release notes',
            assets: [
              { name: 'ota-bundle.zip', browser_download_url: 'https://cdn.example/ota-bundle.zip' },
              { name: 'app-production-release.apk', browser_download_url: 'https://cdn.example/app.apk' },
            ],
          },
        ],
      });

      const res = await otaUpdateService.checkForUpdate();
      expect(res).toMatchObject({
        hasUpdate: true,
        version: '9.9.9',
        downloadUrl: 'https://cdn.example/ota-bundle.zip',
        apkDownloadUrl: 'https://cdn.example/app.apk',
      });

      const apkInfo = await otaUpdateService.getLatestApkRelease();
      expect(apkInfo).toMatchObject({
        version: '9.9.9',
        apkDownloadUrl: 'https://cdn.example/app.apk',
      });
    });

    it('falls back to the GitHub Release webpage URL when API is rate-limited or offline', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 403 });

      const apkInfo = await otaUpdateService.getLatestApkRelease();
      expect(apkInfo.version).toBe(APP_VERSION);
      expect(apkInfo.apkDownloadUrl).toBeNull();
      expect(apkInfo.releaseUrl).toContain(`v${APP_VERSION}`);
      expect(warnSpy).toHaveBeenCalled();
    });
  });

  describe('openApkDownload', () => {
    it('opens the download URL in a new browser tab/intent', () => {
      const openSpy = vi.spyOn(window, 'open').mockReturnValue({});
      const ok = otaUpdateService.openApkDownload('https://cdn.example/app.apk');
      expect(ok).toBe(true);
      expect(openSpy).toHaveBeenCalledWith(
        'https://cdn.example/app.apk',
        '_blank',
        'noopener,noreferrer'
      );
    });
  });
});
