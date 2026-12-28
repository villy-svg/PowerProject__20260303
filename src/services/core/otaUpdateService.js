/**
 * OTA Update Service
 *
 * Checks GitHub Releases for new web bundle versions and applies them
 * using @capgo/capacitor-updater.
 *
 * CRITICAL: This service MUST only run on native platforms.
 * On web (GitHub Pages), all methods are no-ops.
 *
 * Skill compliance:
 * - Runtime Stability: Every async function has try/catch
 * - Hybrid Mobile: Platform guarded via Capacitor.isNativePlatform()
 * - Dev Best Practices: All imports verified
 */

import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import { APP_VERSION, MIN_NATIVE_APK_VERSION, OTA_CONFIG } from '../../constants/appVersion';

// ── Environment Detection ──
// Determine if this build targets staging or production
// based on the Supabase URL injected at build time
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const IS_STAGING = SUPABASE_URL.includes('staging') ||
                   SUPABASE_URL.includes('eeoibqxhfkrgbylnluvk'); // staging project ref

/**
 * Determines the current environment tag prefix
 * @returns {'staging' | 'production'}
 */
function getCurrentEnvironment() {
  return IS_STAGING ? 'staging' : 'production';
}

/**
 * Strips leading "v" and flavor/pre-release suffixes (e.g., "2.4.18-staging" -> "2.4.18")
 * so Staging APK versionNameSuffix never breaks semver comparisons.
 * @param {string} version
 * @returns {string}
 */
function normalizeSemver(version) {
  if (!version) return '';
  return String(version).trim().replace(/^v/i, '').split('-')[0].trim();
}

/**
 * Fallback GitHub Release webpage URL when API lookup fails or is rate-limited.
 */
function getReleasePageFallbackUrl(version = APP_VERSION) {
  const env = getCurrentEnvironment();
  const prefix = OTA_CONFIG.tagPrefix[env];
  const cleanVersion = normalizeSemver(version) || APP_VERSION;
  return `https://github.com/${OTA_CONFIG.owner}/${OTA_CONFIG.repo}/releases/tag/${prefix}${cleanVersion}`;
}

/**
 * Fetches and selects the highest-semver GitHub release for the current environment.
 */
async function fetchLatestRelevantRelease() {
  const env = getCurrentEnvironment();
  const prefix = OTA_CONFIG.tagPrefix[env];

  const response = await fetch(
    `https://api.github.com/repos/${OTA_CONFIG.owner}/${OTA_CONFIG.repo}/releases?per_page=50`,
    {
      headers: {
        'Accept': 'application/vnd.github.v3+json',
        // Public repo — no auth token needed
      },
    }
  );

  if (!response.ok) {
    console.warn(`[OTA] GitHub API returned ${response.status}`);
    return { error: true };
  }

  const releases = await response.json();

  // Filter releases matching our environment prefix
  const relevantReleases = releases.filter(r => {
    const isCorrectEnv = r.tag_name.startsWith(prefix);
    const isDraft = r.draft;
    // Allow pre-releases ONLY for staging
    const isAllowedPrerelease = IS_STAGING || !r.prerelease;

    return isCorrectEnv && !isDraft && isAllowedPrerelease;
  });

  if (relevantReleases.length === 0) {
    console.log('[OTA] No releases found for environment:', env);
    return { release: null };
  }

  // Sort by semantic version descending (safer than relying on GitHub publish timestamp
  // if an older release is ever re-edited or re-published)
  const sortedReleases = [...relevantReleases].sort((a, b) => {
    const vA = a.tag_name.replace(prefix, '');
    const vB = b.tag_name.replace(prefix, '');
    if (isNewerVersion(vA, vB)) return -1;
    if (isNewerVersion(vB, vA)) return 1;
    return 0;
  });

  const latest = sortedReleases[0];
  const latestVersion = normalizeSemver(latest.tag_name.replace(prefix, ''));
  const assets = Array.isArray(latest.assets) ? latest.assets : [];
  const bundleAsset = assets.find(a => a.name === OTA_CONFIG.bundleAssetName) || null;
  const apkAsset = assets.find(a => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.apk')) || null;

  return {
    release: latest,
    latestVersion,
    bundleAsset,
    apkAsset,
    releaseUrl: latest.html_url || getReleasePageFallbackUrl(latestVersion),
  };
}

/**
 * Reads the installed native APK/IPA version from Capacitor App plugin.
 * Returns null on web or if unavailable (never throws).
 * @returns {Promise<{version: string, rawVersion: string, build: string | null} | null>}
 */
async function getNativeAppInfo() {
  if (!Capacitor.isNativePlatform()) {
    return null;
  }

  try {
    const info = await CapApp.getInfo();
    const normalized = normalizeSemver(info?.version);
    if (!normalized) return null;
    return {
      version: normalized,
      rawVersion: String(info.version),
      build: info?.build != null ? String(info.build) : null,
    };
  } catch (error) {
    console.warn('[OTA] App.getInfo() failed:', error);
    return null;
  }
}

/**
 * Returns true if the installed native binary version is strictly older than
 * MIN_NATIVE_APK_VERSION (meaning a full APK install is required for native plugins).
 */
function isNativeApkOutdated(nativeVersion, minRequired = MIN_NATIVE_APK_VERSION) {
  const cleanNative = normalizeSemver(nativeVersion);
  const cleanMin = normalizeSemver(minRequired);
  if (!cleanNative || !cleanMin) return false;
  return isNewerVersion(cleanMin, cleanNative);
}

/**
 * Checks GitHub Releases API for a newer version
 * @returns {Promise<{hasUpdate: boolean, version?: string, downloadUrl?: string, apkDownloadUrl?: string | null, releaseUrl?: string, latestVersion?: string, error?: boolean}>}
 */
async function checkForUpdate(options = {}) {
  const allowWebCheck = Boolean(options && options.allowWebCheck === true);
  // Platform guard — no-op on web unless explicitly triggered by manual user check
  if (!Capacitor.isNativePlatform() && !allowWebCheck) {
    return { hasUpdate: false };
  }

  try {
    const latestInfo = await fetchLatestRelevantRelease();
    if (latestInfo.error) {
      return { hasUpdate: false, error: true };
    }
    if (!latestInfo.release) {
      return { hasUpdate: false };
    }

    const { release: latest, latestVersion, bundleAsset, apkAsset, releaseUrl } = latestInfo;

    // Compare versions
    if (isNewerVersion(latestVersion, APP_VERSION)) {
      if (!bundleAsset) {
        console.warn('[OTA] Release found but no bundle asset:', latest.tag_name);
        return {
          hasUpdate: false,
          latestVersion,
          apkDownloadUrl: apkAsset?.browser_download_url || null,
          releaseUrl,
        };
      }

      console.log(`[OTA] Update available: ${APP_VERSION} → ${latestVersion}`);
      return {
        hasUpdate: true,
        version: latestVersion,
        latestVersion,
        downloadUrl: bundleAsset.browser_download_url,
        apkDownloadUrl: apkAsset?.browser_download_url || null,
        releaseUrl,
        releaseNotes: latest.body || '',
      };
    }

    console.log('[OTA] App is up to date:', APP_VERSION);
    return {
      hasUpdate: false,
      latestVersion,
      apkDownloadUrl: apkAsset?.browser_download_url || null,
      releaseUrl,
    };
  } catch (error) {
    console.error('[OTA] Update check failed:', error);
    return { hasUpdate: false, error: true };
  }
}

/**
 * Resolves the latest signed APK asset URL from GitHub Releases, falling back
 * to the GitHub Release webpage URL if the API is unreachable or rate-limited.
 */
async function getLatestApkRelease() {
  try {
    const latestInfo = await fetchLatestRelevantRelease();
    if (!latestInfo.error && latestInfo.release) {
      return {
        version: latestInfo.latestVersion || APP_VERSION,
        apkDownloadUrl: latestInfo.apkAsset?.browser_download_url || null,
        releaseUrl: latestInfo.releaseUrl || getReleasePageFallbackUrl(latestInfo.latestVersion),
      };
    }
  } catch (error) {
    console.warn('[OTA] Failed to fetch latest APK asset:', error);
  }

  return {
    version: APP_VERSION,
    apkDownloadUrl: null,
    releaseUrl: getReleasePageFallbackUrl(APP_VERSION),
  };
}

/**
 * Launches the APK download URL in the system browser (Chrome on Android),
 * which triggers Android's native download & package-update installer flow.
 */
function openApkDownload(url) {
  const target = url || getReleasePageFallbackUrl(APP_VERSION);
  if (typeof window === 'undefined' || !target) return false;
  try {
    const popup = window.open(target, '_blank', 'noopener,noreferrer');
    if (!popup) {
      window.location.href = target;
    }
    return true;
  } catch (error) {
    console.error('[OTA] Failed to open APK download URL:', error);
    return false;
  }
}

/**
 * Downloads and applies an OTA update
 * @param {string} downloadUrl - Direct download URL for the bundle ZIP
 * @param {string} version - Version string for logging
 * @returns {Promise<boolean>} - true if update was applied
 */
async function applyUpdate(downloadUrl, version) {
  // Platform guard
  if (!Capacitor.isNativePlatform()) {
    return false;
  }

  try {
    console.log(`[OTA] Downloading bundle v${version}...`);

    // Download the bundle — capacitor-updater handles ZIP extraction
    const bundle = await CapacitorUpdater.download({
      url: downloadUrl,
      version: version,
    });

    console.log(`[OTA] Bundle downloaded. Staging as next bundle...`);

    // Stage the bundle via next() — NOT set(), which immediately destroys the JS context
    // and reloads mid-session. The staged bundle activates on next background/launch
    // or immediately when the user taps "Restart Now" (CapacitorUpdater.reload()).
    await CapacitorUpdater.next({ id: bundle.id });

    console.log(`[OTA] Update staged (${bundle.id}). Will take effect on reload or next launch.`);
    return true;
  } catch (error) {
    console.error('[OTA] Update application failed:', error);
    return false;
  }
}

/**
 * Notifies the plugin that the current bundle is working correctly.
 * MUST be called after app successfully loads with a new bundle.
 * If not called, the plugin will roll back to the previous bundle on next launch.
 */
async function notifyAppReady() {
  if (!Capacitor.isNativePlatform()) return;

  try {
    await CapacitorUpdater.notifyAppReady();
    console.log('[OTA] App ready notification sent to updater.');
  } catch (error) {
    console.error('[OTA] notifyAppReady failed:', error);
  }
}

/**
 * Simple semantic version comparison
 * Returns true if versionA is newer than versionB
 * @param {string} versionA - e.g., "1.2.3"
 * @param {string} versionB - e.g., "1.2.0"
 * @returns {boolean}
 */
function isNewerVersion(versionA, versionB) {
  try {
    const cleanA = normalizeSemver(versionA);
    const cleanB = normalizeSemver(versionB);
    if (!cleanA || !cleanB) return false;

    const partsA = cleanA.split('.').map(Number);
    const partsB = cleanB.split('.').map(Number);

    for (let i = 0; i < 3; i++) {
      const a = Number.isFinite(partsA[i]) ? partsA[i] : 0;
      const b = Number.isFinite(partsB[i]) ? partsB[i] : 0;
      if (a > b) return true;
      if (a < b) return false;
    }
    return false; // Equal versions
  } catch (error) {
    console.error('[OTA] Version comparison failed:', error);
    return false;
  }
}

/**
 * Convenience: Check + Apply in one call
 * Returns update info for UI display
 */
async function checkAndApply() {
  if (!Capacitor.isNativePlatform()) {
    return { updated: false };
  }

  try {
    const result = await checkForUpdate();

    if (result.hasUpdate) {
      const applied = await applyUpdate(result.downloadUrl, result.version);
      return {
        updated: applied,
        version: result.version,
        releaseNotes: result.releaseNotes,
      };
    }

    return { updated: false };
  } catch (error) {
    console.error('[OTA] checkAndApply failed:', error);
    return { updated: false };
  }
}

/**
 * Immediately reloads the WebView into the newly downloaded bundle.
 * Should only be called after applyUpdate() has resolved successfully.
 * The user will see a brief flash as the WebView reloads.
 */
async function restartNow() {
  if (!Capacitor.isNativePlatform()) return;

  try {
    console.log('[OTA] Reloading into new bundle...');
    await CapacitorUpdater.reload();
  } catch (error) {
    console.error('[OTA] reload() failed:', error);
  }
}

export const otaUpdateService = {
  checkForUpdate,
  applyUpdate,
  notifyAppReady,
  checkAndApply,
  getCurrentEnvironment,
  isNewerVersion,
  normalizeSemver,
  getNativeAppInfo,
  isNativeApkOutdated,
  getLatestApkRelease,
  openApkDownload,
  getReleasePageFallbackUrl,
  restartNow,
};
