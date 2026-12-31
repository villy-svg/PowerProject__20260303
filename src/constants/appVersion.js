/**
 * App Version Constants
 *
 * APP_VERSION must be incremented for every release.
 * It is compared against GitHub Release tags to detect OTA updates.
 *
 * MIN_NATIVE_APK_VERSION marks the minimum installed Android/iOS binary
 * version required for all active native Capacitor plugins (e.g., @capacitor/share,
 * @capacitor/filesystem added in 2.4.18).
 * - Only bump MIN_NATIVE_APK_VERSION when a release adds/changes native plugins,
 *   AndroidManifest/permissions, or Gradle config.
 * - Leave MIN_NATIVE_APK_VERSION unchanged for JS/CSS-only OTA releases so users
 *   on compliant APKs continue receiving silent OTAs without APK prompts.
 *
 * Tag convention: ota-{env}-v{APP_VERSION}
 * Example: ota-staging-v1.0.0, ota-production-v1.0.0
 */

export const APP_VERSION = '2.4.21';
export const MIN_NATIVE_APK_VERSION = '2.4.18';

export const OTA_CONFIG = {
  // GitHub repository for checking releases
  owner: 'villy-svg',
  repo: 'PowerProject__20260303',

  // Tag prefixes for each environment
  tagPrefix: {
    staging: 'ota-staging-v',
    production: 'ota-production-v',
  },

  // Asset filename to download from the release
  bundleAssetName: 'ota-bundle.zip',

  // Minimum interval between update checks (milliseconds)
  // Default: 1 hour — prevents excessive API calls
  checkIntervalMs: 60 * 60 * 1000,
};
