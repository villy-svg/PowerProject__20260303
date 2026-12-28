/**
 * useOTAUpdate Hook
 *
 * Manages OTA update lifecycle with three distinct UI stages:
 *  1. updateDetected   — A newer version exists on GitHub. Show toast.
 *  2. isApplying       — Bundle is downloading in the background.
 *  3. downloadComplete — Bundle downloaded & applied. Show restart modal.
 *
 * Also supports manual "Update App" checks from UserProfile via
 * `checkForUpdate({ force: true })`, which bypasses the 1-hour throttle
 * and sets `manualCheckStatus` ('idle' | 'up_to_date' | 'error').
 *
 * CRITICAL: All operations are no-ops on web platform.
 *
 * Skill compliance:
 * - Runtime Stability: try/catch on all async operations
 * - Dev Best Practices: Isolated logic in hook, not in component
 * - Hybrid Mobile: Platform guarded via Capacitor.isNativePlatform()
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { otaUpdateService } from '../services/core/otaUpdateService';
import { APP_VERSION, MIN_NATIVE_APK_VERSION, OTA_CONFIG } from '../constants/appVersion';

const LAST_CHECK_KEY = 'ota_last_check_timestamp';
const OTA_JITTER_KEY = 'ota_device_rollout_jitter_ms';
const APK_DISMISSED_KEY_PREFIX = 'ota_apk_prompt_dismissed_';
const APK_PROMPT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const MANUAL_STATUS_RESET_MS = 3500;
// Spread automatic OTA checks across a 0-45 min per-device window so a new
// release never triggers a synchronized thundering-herd reload storm on Supabase.
const MAX_ROLLOUT_JITTER_MS = 45 * 60 * 1000;
const STARTUP_CHECK_MIN_DELAY_MS = 5000;
const STARTUP_CHECK_JITTER_MS = 25000;

function getDeviceRolloutJitterMs() {
  try {
    const saved = localStorage.getItem(OTA_JITTER_KEY);
    if (saved !== null) {
      const parsed = parseInt(saved, 10);
      if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= MAX_ROLLOUT_JITTER_MS) {
        return parsed;
      }
    }
    const jitter = Math.floor(Math.random() * MAX_ROLLOUT_JITTER_MS);
    localStorage.setItem(OTA_JITTER_KEY, String(jitter));
    return jitter;
  } catch {
    return 0;
  }
}

export function useOTAUpdate() {
  // updateAvailable: true once we confirm GitHub has a newer version
  const [updateAvailable, setUpdateAvailable] = useState(false);
  // updateDetected: triggers the initial pop-up toast (update found, download starting)
  const [updateDetected, setUpdateDetected] = useState(false);
  // updateVersion: the semver string of the new release (e.g. "2.3.5")
  const [updateVersion, setUpdateVersion] = useState(null);
  // isChecking: true while the GitHub API call is in flight
  const [isChecking, setIsChecking] = useState(false);
  // isApplying: true while the bundle ZIP is downloading & being applied
  const [isApplying, setIsApplying] = useState(false);
  // downloadComplete: true once the bundle is ready — triggers the restart modal
  const [downloadComplete, setDownloadComplete] = useState(false);
  // showRestartModal: user-controlled visibility of the restart prompt
  const [showRestartModal, setShowRestartModal] = useState(false);
  // manualCheckStatus: feedback for manual "Update App" taps ('idle' | 'up_to_date' | 'error')
  const [manualCheckStatus, setManualCheckStatus] = useState('idle');
  // Native APK binary state (only populated on Capacitor native builds)
  const [nativeApkVersion, setNativeApkVersion] = useState(null);
  const [nativeApkBuild, setNativeApkBuild] = useState(null);
  const [apkUpdateRequired, setApkUpdateRequired] = useState(false);
  const [apkTargetVersion, setApkTargetVersion] = useState(APP_VERSION);
  const [apkDownloadUrl, setApkDownloadUrl] = useState(null);
  const [apkReleaseUrl, setApkReleaseUrl] = useState(null);
  const [showApkUpdateModal, setShowApkUpdateModal] = useState(false);
  const [isOpeningApkDownload, setIsOpeningApkDownload] = useState(false);

  // Refs prevent stale closures & race conditions if user taps rapidly
  const inFlightRef = useRef(false);
  const apkDownloadInFlightRef = useRef(false);
  const statusTimerRef = useRef(null);

  // Clear feedback timer on unmount
  useEffect(() => {
    return () => {
      if (statusTimerRef.current) {
        clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  // Notify plugin on mount that the current bundle is working and check native APK binary version.
  // If a bad bundle was applied last time, notifyAppReady confirms rollback safety.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let cancelled = false;

    const init = async () => {
      try {
        await otaUpdateService.notifyAppReady();
      } catch (error) {
        console.error('[useOTAUpdate] notifyAppReady failed:', error);
      }

      try {
        const nativeInfo = await otaUpdateService.getNativeAppInfo();
        if (cancelled || !nativeInfo?.version) return;

        setNativeApkVersion(nativeInfo.version);
        setNativeApkBuild(nativeInfo.build);

        if (otaUpdateService.isNativeApkOutdated(nativeInfo.version, MIN_NATIVE_APK_VERSION)) {
          setApkUpdateRequired(true);

          // Respect 24h dismissal cooldown so tapping "Later" does not nag on every launch
          let withinCooldown = false;
          try {
            const dismissedAt = localStorage.getItem(`${APK_DISMISSED_KEY_PREFIX}${MIN_NATIVE_APK_VERSION}`);
            if (dismissedAt) {
              const elapsed = Date.now() - parseInt(dismissedAt, 10);
              withinCooldown = !Number.isNaN(elapsed) && elapsed < APK_PROMPT_COOLDOWN_MS;
            }
          } catch {
            withinCooldown = false;
          }
          if (!withinCooldown) {
            setShowApkUpdateModal(true);
          }

          // Pre-warm the direct .apk asset URL in the background so user tap opens immediately
          const latestApk = await otaUpdateService.getLatestApkRelease();
          if (!cancelled && latestApk) {
            if (latestApk.version) setApkTargetVersion(latestApk.version);
            if (latestApk.apkDownloadUrl) setApkDownloadUrl(latestApk.apkDownloadUrl);
            if (latestApk.releaseUrl) setApkReleaseUrl(latestApk.releaseUrl);
          }
        }
      } catch (error) {
        console.warn('[useOTAUpdate] Native APK version check failed:', error);
      }
    };

    init();
    return () => { cancelled = true; };
  }, []);

  // Check for updates (throttled by OTA_CONFIG.checkIntervalMs unless force: true is passed)
  const checkForUpdate = useCallback(async (options = {}) => {
    const isForced = Boolean(options && options.force === true);
    if (!Capacitor.isNativePlatform() && !isForced) return;
    if (inFlightRef.current) return;

    // Throttle automatic checks: Don't check more often than the configured interval
    // plus a persistent per-device rollout jitter (0-45 min) to prevent OTA reload storms.
    // Manual checks (force: true) bypass this throttle so users can pull updates on demand.
    if (!isForced) {
      try {
        const lastCheck = localStorage.getItem(LAST_CHECK_KEY);
        if (lastCheck) {
          const elapsed = Date.now() - parseInt(lastCheck, 10);
          const effectiveIntervalMs = OTA_CONFIG.checkIntervalMs + getDeviceRolloutJitterMs();
          if (elapsed < effectiveIntervalMs) {
            console.log('[useOTAUpdate] Skipping check — within staggered throttle interval');
            return;
          }
        }
      } catch (e) {
        // localStorage may not be available — proceed with check
      }
    }

    if (statusTimerRef.current) {
      clearTimeout(statusTimerRef.current);
      statusTimerRef.current = null;
    }
    setManualCheckStatus('idle');
    inFlightRef.current = true;
    setIsChecking(true);

    try {
      const result = await otaUpdateService.checkForUpdate({ allowWebCheck: isForced });

      if (result.latestVersion) {
        setApkTargetVersion(result.latestVersion);
      }
      if (result.apkDownloadUrl) {
        setApkDownloadUrl(result.apkDownloadUrl);
      }
      if (result.releaseUrl) {
        setApkReleaseUrl(result.releaseUrl);
      }

      if (result.hasUpdate) {
        if (!Capacitor.isNativePlatform()) {
          // On web/dev mobile viewport: clear caches and reload into latest web assets
          if ('caches' in window) {
            try {
              const keys = await caches.keys();
              await Promise.all(keys.map(key => caches.delete(key)));
            } catch (e) { console.error(e); }
          }
          window.location.reload(true);
          return;
        }
        // Stage 1: Update detected — show the toast immediately
        setUpdateAvailable(true);
        setUpdateDetected(true);
        setUpdateVersion(result.version);
        setIsChecking(false);

        // Stage 2: Apply in the background (download is silent, user keeps working)
        setIsApplying(true);
        const applied = await otaUpdateService.applyUpdate(result.downloadUrl, result.version);
        setIsApplying(false);

        if (applied) {
          // Stage 3: Download complete — show the restart modal, dismiss the toast
          setDownloadComplete(true);
          setShowRestartModal(true);
          setUpdateDetected(false);
        }
      } else if (isForced) {
        // Provide explicit visual feedback in UserProfile when user manually checks
        const nextStatus = result.error ? 'error' : 'up_to_date';
        setManualCheckStatus(nextStatus);
        statusTimerRef.current = setTimeout(() => {
          setManualCheckStatus('idle');
        }, MANUAL_STATUS_RESET_MS);
      }

      // Record the timestamp of this successful check (only if not an API/network error)
      if (!result.error) {
        try {
          localStorage.setItem(LAST_CHECK_KEY, Date.now().toString());
        } catch (e) {
          // Ignore localStorage errors
        }
      }
    } catch (error) {
      console.error('[useOTAUpdate] Check failed:', error);
      setIsApplying(false);
      if (isForced) {
        setManualCheckStatus('error');
        statusTimerRef.current = setTimeout(() => {
          setManualCheckStatus('idle');
        }, MANUAL_STATUS_RESET_MS);
      }
    } finally {
      setIsChecking(false);
      inFlightRef.current = false;
    }
  }, []);

  // Auto-check on mount — delayed by 5-30s (randomized) to stay off the critical
  // boot path and stagger GitHub/reload traffic across active devices.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const delayMs = STARTUP_CHECK_MIN_DELAY_MS + Math.floor(Math.random() * STARTUP_CHECK_JITTER_MS);
    const timer = setTimeout(() => {
      checkForUpdate({ force: false });
    }, delayMs);
    return () => clearTimeout(timer);
  }, [checkForUpdate]);

  /** Dismiss the initial update-detected toast (download continues in background) */
  const dismissUpdateToast = useCallback(() => {
    setUpdateDetected(false);
  }, []);

  /** Dismiss the restart modal (update will apply on next natural restart) */
  const dismissRestartModal = useCallback(() => {
    setShowRestartModal(false);
  }, []);

  /** Dismiss the native APK update modal for 24h (Profile button remains highlighted) */
  const dismissApkUpdateModal = useCallback(() => {
    setShowApkUpdateModal(false);
    try {
      localStorage.setItem(`${APK_DISMISSED_KEY_PREFIX}${MIN_NATIVE_APK_VERSION}`, Date.now().toString());
    } catch {
      // Ignore storage failures in private/restricted webviews
    }
  }, []);

  /** Opens the signed .apk download URL (or release page fallback) in Android's browser */
  const downloadApkUpdate = useCallback(async () => {
    if (apkDownloadInFlightRef.current) return false;
    apkDownloadInFlightRef.current = true;
    setIsOpeningApkDownload(true);
    try {
      let targetUrl = apkDownloadUrl;
      if (!targetUrl) {
        const latestApk = await otaUpdateService.getLatestApkRelease();
        if (latestApk?.version) setApkTargetVersion(latestApk.version);
        if (latestApk?.apkDownloadUrl) setApkDownloadUrl(latestApk.apkDownloadUrl);
        if (latestApk?.releaseUrl) setApkReleaseUrl(latestApk.releaseUrl);
        targetUrl = latestApk?.apkDownloadUrl || latestApk?.releaseUrl || apkReleaseUrl;
      }
      const opened = otaUpdateService.openApkDownload(targetUrl);
      setShowApkUpdateModal(false);
      return opened;
    } catch (error) {
      console.error('[useOTAUpdate] APK download open failed:', error);
      return otaUpdateService.openApkDownload(apkReleaseUrl);
    } finally {
      setIsOpeningApkDownload(false);
      apkDownloadInFlightRef.current = false;
    }
  }, [apkDownloadUrl, apkReleaseUrl]);

  return {
    updateAvailable,
    updateDetected,
    updateVersion,
    isChecking,
    isApplying,
    downloadComplete,
    showRestartModal,
    manualCheckStatus,
    nativeApkVersion,
    nativeApkBuild,
    apkUpdateRequired,
    apkTargetVersion,
    apkDownloadUrl,
    showApkUpdateModal,
    isOpeningApkDownload,
    checkForUpdate,
    dismissUpdateToast,
    dismissRestartModal,
    dismissApkUpdateModal,
    downloadApkUpdate,
  };
}
