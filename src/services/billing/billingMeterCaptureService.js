// @prod-critical
import imageCompression from 'browser-image-compression';
import { supabase } from '../core/supabaseClient';
import { isOfflineBypassEnv } from '../core/offlineSnapshotService';
import { otaUpdateService } from '../core/otaUpdateService';
import { APP_VERSION } from '../../constants/appVersion';
import { billingMeterService } from './billingMeterService';
import { getEffectiveReadingValue } from './billingReadingsAnalytics';
import {
  BILLING_PHOTOS_BUCKET,
  round3,
  generateUuid,
  getIstDateParts,
  getTodayDateIST,
} from './billingUtils';
import {
  getOfflineReadingsRaw,
  setOfflineReadingsRaw,
  appendOfflineEvent,
  makeOfflineId,
} from './billingOfflineStore';

// Re-export shared helpers so existing UI/test imports remain backward-compatible
export { getTodayDateIST, generateUuid as generateClientSubmissionId };

export const CAPTURE_HUB_STORAGE_KEY = 'powerpod_billing_capture_hub_id';

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * One-time confirmed operator hub persistence (device-local, NOT employee.hub_id).
 */
export const readConfirmedCaptureHubId = () => {
  try {
    return localStorage.getItem(CAPTURE_HUB_STORAGE_KEY) || '';
  } catch {
    return '';
  }
};

export const saveConfirmedCaptureHubId = (hubId) => {
  try {
    if (hubId) {
      localStorage.setItem(CAPTURE_HUB_STORAGE_KEY, String(hubId));
    } else {
      localStorage.removeItem(CAPTURE_HUB_STORAGE_KEY);
    }
  } catch {
    // Ignore storage unavailability (private browsing, etc.)
  }
};

/**
 * Detects late-night month-end window (23:30-23:59 IST on the last day of a month)
 * and returns today's calendar date in IST (Asia/Kolkata) as strict YYYY-MM-DD.
 * Never uses UTC so midnight Jan 1 (00:00-05:29 IST) always resolves to Jan 1.
 */
export const getMidnightMonthEndContextIST = (now = new Date()) => {
  const { year: y, month: m, day: d, hour: hh, minute: mm } = getIstDateParts(now);

  const lastDayOfMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const nextDateObj = new Date(Date.UTC(y, m - 1, d + 1));
  const nextDayIST = `${nextDateObj.getUTCFullYear()}-${String(nextDateObj.getUTCMonth() + 1).padStart(2, '0')}-${String(nextDateObj.getUTCDate()).padStart(2, '0')}`;

  return {
    todayIST: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    isLateMonthEnd: d === lastDayOfMonth && hh === 23 && mm >= 30,
    nextDayIST,
  };
};

export const isFutureDateIST = (dateStr, now = new Date()) => {
  if (!dateStr) return false;
  return String(dateStr) > getTodayDateIST(now);
};

const daysBetweenIsoDates = (earlierIso, laterIso) => {
  if (!earlierIso || !laterIso) return 0;
  const a = new Date(`${earlierIso}T00:00:00Z`).getTime();
  const b = new Date(`${laterIso}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86400000);
};

/**
 * Evaluates consumption delta and sanity warnings for operator review before submit.
 */
export const evaluateReadingSanity = ({
  readingValue,
  previousReading = null,
  multiplier = 1,
  isMeterReset = false,
  recentUnits = null,
  readingDate = null,
  todayIST = getTodayDateIST(),
} = {}) => {
  const anomalyFlags = [];
  const warnings = [];
  const mult = Number(multiplier) > 0 ? Number(multiplier) : 1;

  const hasCurrent = readingValue !== null && readingValue !== undefined && readingValue !== '' && Number.isFinite(Number(readingValue));
  const hasPrev = previousReading !== null && previousReading !== undefined && Number.isFinite(Number(previousReading));

  let unitsConsumed = null;
  if (isMeterReset) {
    // Meter reset/replaced: baseline on new meter — units are null per DB contract
    unitsConsumed = null;
    anomalyFlags.push('meter_reset');
  } else if (hasCurrent && hasPrev) {
    const cur = Number(readingValue);
    const prev = Number(previousReading);
    if (cur < prev) {
      unitsConsumed = round3((cur - prev) * mult);
      anomalyFlags.push('lower_than_previous');
      warnings.push({
        code: 'lower_than_previous',
        severity: 'danger',
        message: 'Reading is lower than previous. Toggle "Meter Replaced / Reset" and add a note if the meter was swapped.',
      });
    } else {
      unitsConsumed = round3((cur - prev) * mult);
      if (cur === prev) {
        anomalyFlags.push('zero_consumption');
        warnings.push({
          code: 'zero_consumption',
          severity: 'warning',
          message: 'Zero consumption (same as previous reading). Confirm meter was idle.',
        });
      } else if (
        recentUnits !== null &&
        recentUnits !== undefined &&
        Number(recentUnits) > 0 &&
        unitsConsumed > Number(recentUnits) * 2
      ) {
        anomalyFlags.push('high_spike');
        warnings.push({
          code: 'high_spike',
          severity: 'warning',
          message: `Units (+${unitsConsumed}) are more than 2x the recent cycle (${round3(Number(recentUnits))}). Double-check decimal point.`,
        });
      }
    }
  }

  if (readingDate && todayIST && daysBetweenIsoDates(readingDate, todayIST) > 7) {
    anomalyFlags.push('backdated_entry');
    warnings.push({
      code: 'backdated_entry',
      severity: 'warning',
      message: 'Reading date is more than 7 days old. Please include a short note.',
    });
  }

  return { unitsConsumed, anomalyFlags, warnings };
};

const sanitizeTagToken = (raw = '') =>
  String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9]/g, '');

const isFiniteNumeric = (val) =>
  val !== null && val !== undefined && val !== '' && Number.isFinite(Number(val));

// Extracts #MonYYYY hashtag from ISO YYYY-MM-DD reading dates for WhatsApp searchability
const formatMonthTag = (isoDate = '') => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!match) return '';
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const mon = MONTH_ABBR[monthIdx] || match[2];
  return `#${mon}${year}`;
};

/**
 * Builds a concise, 100% laptop-searchable WhatsApp Desktop/Web caption:
 * - Code-only Hub, Meter, Partner, and ISO Date lines for clean mobile/desktop scanning
 * - No commas in numeric readings (WhatsApp prefix search breaks on commas)
 * - Space-separated hashtags for Hub Code, Meter Number, Partner Code/Tag, and Month
 */
export const buildWhatsappCaptureCaption = ({
  hubCode = '',
  hubName = '',
  meterNumber = '',
  meterCode = '',
  partnerCode = '',
  partnerName = '',
  partnerTag = '',
  readingDate = '',
  readingValue = null,
  unit = 'kWh',
  previousReading = null,
  unitsConsumed = null,
  entryType = 'standard',
  isMeterReset = false,
  operatorName = '',
  notes = '',
} = {}) => {
  const cleanHubCode = String(hubCode || '').trim().toUpperCase();
  const cleanHubName = String(hubName || '').trim();
  const cleanMeterNumber = String(meterNumber || meterCode || '').trim();
  const cleanPartnerCode = String(partnerCode || '').trim().toUpperCase();
  const cleanPartnerName = String(partnerName || '').trim();
  const cleanReadingDate = String(readingDate || '').trim();
  const unitLabel = String(unit || '').trim() || 'kWh';
  const monthTag = formatMonthTag(cleanReadingDate);

  // Prefer short codes for compact WhatsApp lines; fall back to full names when code is missing
  const hubLine = cleanHubCode || cleanHubName || '—';
  const meterLine = cleanMeterNumber || '—';
  const partnerLine = cleanPartnerCode || cleanPartnerName || 'Unassigned';

  let readingLine = 'Unable to read / Faulty';
  if (entryType !== 'unable_to_read' && isFiniteNumeric(readingValue)) {
    readingLine = `${Number(readingValue)} ${unitLabel}`;
  }

  const lines = [
    entryType === 'unlisted_meter_flag' ? 'METER READING (UNLISTED)' : 'METER READING',
    `Hub: ${hubLine}`,
    `Meter: ${meterLine}`,
    `Partner: ${partnerLine}`,
    `Date: ${cleanReadingDate || '—'}`,
    `Reading: ${readingLine}`,
  ];

  // Emit Prev Reading and Incremental Units on separate lines with explicit units for clarity
  if (entryType === 'standard' && isFiniteNumeric(previousReading)) {
    const unitsStr = isFiniteNumeric(unitsConsumed) ? `${Number(unitsConsumed)} ${unitLabel}` : '—';
    lines.push(`Prev Reading : ${Number(previousReading)} ${unitLabel}`);
    lines.push(`Incremental Units: ${unitsStr}${isMeterReset ? ' (Reset)' : ''}`);
  }
  if (operatorName && String(operatorName).trim()) {
    lines.push(`By: ${String(operatorName).trim()}`);
  }
  if (notes && String(notes).trim()) {
    lines.push(`Note: ${String(notes).trim()}`);
  }

  const tags = ['#meter'];
  if (cleanHubCode) tags.push(`#${sanitizeTagToken(cleanHubCode)}`);
  if (cleanMeterNumber) tags.push(`#${sanitizeTagToken(cleanMeterNumber)}`);
  if (cleanPartnerCode) tags.push(`#${sanitizeTagToken(cleanPartnerCode)}`);
  const cleanPartnerTag = String(partnerTag || '').trim();
  if (cleanPartnerTag && !tags.some((t) => t.toLowerCase() === cleanPartnerTag.toLowerCase())) {
    tags.push(cleanPartnerTag.startsWith('#') ? cleanPartnerTag : `#${sanitizeTagToken(cleanPartnerTag)}`);
  }
  if (monthTag) tags.push(monthTag);

  lines.push(tags.filter((t) => t.length > 1).join(' '));
  return lines.join('\n');
};

/**
 * Compresses meter photo client-side to <= 350 KB (crisp digits, fast upload on 4G).
 */
const compressMeterPhoto = async (file) => {
  if (!file) throw new Error('Meter photo is required.');
  if (file.size && file.size <= 350 * 1024 && file.type === 'image/jpeg') {
    return file;
  }
  try {
    const compressed = await imageCompression(file, {
      maxSizeMB: 0.35,
      maxWidthOrHeight: 1600,
      useWebWorker: true,
      fileType: 'image/jpeg',
      initialQuality: 0.82,
    });
    if (compressed instanceof File) return compressed;
    return new File([compressed], file.name || 'meter-photo.jpg', { type: compressed.type || 'image/jpeg' });
  } catch (err) {
    console.warn('[billingMeterCaptureService] Photo compression fallback:', err?.message || err);
    return file;
  }
};

export const copyTextToClipboard = async (text = '') => {
  if (!text) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy for older Android WebViews
    }
  }
  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    try {
      const el = document.createElement('textarea');
      el.value = text;
      el.setAttribute('readonly', '');
      el.setAttribute('aria-hidden', 'true');
      el.className = 'sr-only';
      document.body.appendChild(el);
      el.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(el);
      return Boolean(copied);
    } catch {
      return false;
    }
  }
  return false;
};

const SHARE_CACHE_FILENAME = 'meter-reading-share.jpg';

const blobToBase64 = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to encode photo for share.'));
    reader.readAsDataURL(file);
  });

const isShareCancelError = (err) => {
  if (!err) return false;
  if (err.name === 'AbortError') return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('cancel');
};

const openWhatsappDeepLink = (caption, { preferNativeScheme = false } = {}) => {
  if (!caption || typeof window === 'undefined') return false;
  // On native Android APKs without @capacitor/share, whatsapp://send launches the
  // installed WhatsApp/WhatsApp Business app directly instead of opening the
  // api.whatsapp.com "Download WhatsApp" web page inside Chrome.
  const url = preferNativeScheme
    ? `whatsapp://send?text=${encodeURIComponent(caption)}`
    : `https://wa.me/?text=${encodeURIComponent(caption)}`;
  try {
    const popup = window.open(url, '_blank', 'noopener,noreferrer');
    if (!popup) {
      window.location.href = url;
    }
    return true;
  } catch {
    return false;
  }
};

/**
 * Best-effort runtime diagnostics for remote troubleshooting in Supabase
 * (lets admins see the operator's real APK binary version vs OTA web version).
 */
const collectShareDiagnostics = async () => {
  const diag = { web_version: APP_VERSION };
  try {
    const { Capacitor } = await import('@capacitor/core');
    const isNative = Boolean(Capacitor?.isNativePlatform?.());
    diag.is_native = isNative;
    if (isNative) {
      if (typeof Capacitor?.isPluginAvailable === 'function') {
        diag.has_share_plugin = Boolean(Capacitor.isPluginAvailable('Share'));
      }
      const nativeInfo = await otaUpdateService.getNativeAppInfo();
      if (nativeInfo?.version) diag.native_apk_version = nativeInfo.version;
      if (nativeInfo?.build) diag.native_apk_build = nativeInfo.build;
    }
  } catch {
    // Non-fatal diagnostics — never block event logging
  }
  return diag;
};

/**
 * 3-tier WhatsApp share waterfall:
 *  1. Native Capacitor APK: writes compressed photo to Directory.Cache (overwriting a single
 *     temp file so WhatsApp can read it asynchronously without disk bloat) and opens the real
 *     Android/iOS Share Sheet via @capacitor/share. Copies caption to clipboard as a safety net
 *     because Android WhatsApp occasionally drops EXTRA_TEXT when attaching an image.
 *  2. Mobile Web Browser: invokes Web Share API BEFORE clipboard write so the transient user
 *     gesture is preserved, retrying text-only if file sharing is rejected.
 *  3. Universal Fallback (older APKs via OTA & unsupported browsers): copies caption and opens
 *     https://wa.me/?text=... directly.
 */
export const shareCaptureToWhatsapp = async ({ caption = '', photoFile = null } = {}) => {
  // Tier 1: Native Capacitor (Android / iOS APK)
  let isNative = false;
  try {
    const { Capacitor } = await import('@capacitor/core');
    isNative = Boolean(Capacitor?.isNativePlatform?.());
  } catch {
    isNative = false;
  }

  if (isNative) {
    const clipboardCopied = await copyTextToClipboard(caption);
    try {
      const { Share } = await import('@capacitor/share');
      let fileUri = null;

      if (photoFile) {
        try {
          const { Filesystem, Directory } = await import('@capacitor/filesystem');
          const base64Data = await blobToBase64(photoFile);
          const written = await Filesystem.writeFile({
            path: SHARE_CACHE_FILENAME,
            data: base64Data,
            directory: Directory.Cache,
          });
          fileUri = written?.uri || null;
        } catch (fsErr) {
          console.warn('[billingMeterCaptureService] Cache photo write failed; falling back to text share:', fsErr?.message || fsErr);
        }
      }

      if (fileUri) {
        try {
          await Share.share({
            title: 'Meter Reading',
            text: caption,
            files: [fileUri],
            dialogTitle: 'Share Meter Reading to WhatsApp',
          });
          return { shared: true, method: 'native_files', clipboardCopied };
        } catch (fileShareErr) {
          if (isShareCancelError(fileShareErr)) {
            return { shared: false, method: 'cancelled', clipboardCopied };
          }
          // Fall through to native text-only share or wa.me if plugin is unimplemented
          console.warn('[billingMeterCaptureService] Native file share failed:', fileShareErr?.message || fileShareErr);
        }
      }

      await Share.share({
        title: 'Meter Reading',
        text: caption,
        dialogTitle: 'Share Meter Reading to WhatsApp',
      });
      return { shared: true, method: 'native_text', clipboardCopied };
    } catch (nativeErr) {
      if (isShareCancelError(nativeErr)) {
        return { shared: false, method: 'cancelled', clipboardCopied };
      }
      // Older APK updated via OTA without @capacitor/share compiled in -> fall back to native whatsapp:// scheme
      console.warn('[billingMeterCaptureService] Native share unavailable; falling back to whatsapp://:', nativeErr?.message || nativeErr);
      const opened = openWhatsappDeepLink(caption, { preferNativeScheme: true });
      return {
        shared: opened,
        method: opened ? 'whatsapp_deeplink' : 'clipboard_only',
        clipboardCopied,
        apkUpdateNeeded: true,
      };
    }
  }

  // Tier 2: Web Share API (invoked immediately to preserve transient user gesture)
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const canShareFiles =
      Boolean(photoFile) &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [photoFile] });

    if (canShareFiles) {
      try {
        await navigator.share({ title: 'Meter Reading', text: caption, files: [photoFile] });
        const clipboardCopied = await copyTextToClipboard(caption);
        return { shared: true, method: 'native_files', clipboardCopied };
      } catch (err) {
        if (isShareCancelError(err)) {
          const clipboardCopied = await copyTextToClipboard(caption);
          return { shared: false, method: 'cancelled', clipboardCopied };
        }
        // Browser rejected file share -> retry text-only below
      }
    }

    try {
      await navigator.share({ title: 'Meter Reading', text: caption });
      const clipboardCopied = await copyTextToClipboard(caption);
      return { shared: true, method: 'native_text', clipboardCopied };
    } catch (err) {
      if (isShareCancelError(err)) {
        const clipboardCopied = await copyTextToClipboard(caption);
        return { shared: false, method: 'cancelled', clipboardCopied };
      }
    }
  }

  // Tier 3: Universal fallback (wa.me deep link + clipboard)
  const clipboardCopied = await copyTextToClipboard(caption);
  const opened = openWhatsappDeepLink(caption);
  return {
    shared: opened,
    method: opened ? 'whatsapp_deeplink' : 'clipboard_only',
    clipboardCopied,
  };
};

const uploadMeterPhotoToBucket = async ({ file, hubCode, meterKey, readingDate }) => {
  const nowIso = new Date().toISOString();
  const safeHub = sanitizeTagToken(hubCode || 'HUB') || 'HUB';
  const safeMeter = sanitizeTagToken(meterKey || 'METER') || 'METER';
  const safeDate = String(readingDate || getTodayDateIST()).replace(/[^0-9-]/g, '');
  const rand = Math.random().toString(36).slice(2, 8);
  const path = `${safeDate}/${safeHub}/${safeMeter}_${Date.now()}_${rand}.jpg`;

  if (!isOfflineBypassEnv()) {
    const { error } = await supabase.storage
      .from(BILLING_PHOTOS_BUCKET)
      .upload(path, file, {
        contentType: file?.type || 'image/jpeg',
        upsert: false,
      });

    if (error) {
      throw new Error(error.message || 'Failed to upload meter photo');
    }
  }

  return {
    url: isOfflineBypassEnv() ? `offline://${path}` : path,
    tier: 'hot',
    role: 'primary',
    uploaded_at: nowIso,
    size_bytes: file?.size || 0,
  };
};

const validateCaptureInput = ({
  hub,
  meter,
  partner,
  unlistedMeterNumber,
  readingDate,
  entryType,
  readingValue,
  previousReading,
  recentUnits,
  isMeterReset,
  notes,
  photoFile,
}) => {
  if (!hub?.id) throw new Error('Please confirm your hub first.');
  if (!photoFile) throw new Error('Meter photo is required before submitting.');
  if (!readingDate) throw new Error('Reading date is required.');
  if (isFutureDateIST(readingDate)) {
    throw new Error('Future reading dates are not allowed.');
  }

  const isUnlisted = entryType === 'unlisted_meter_flag';
  const isUnableToRead = entryType === 'unable_to_read';
  const cleanNotes = String(notes || '').trim();
  const cleanUnlistedNumber = String(unlistedMeterNumber || '').trim();

  if (!isUnlisted && !meter?.id) {
    throw new Error('Select a meter number first.');
  }
  if (!isUnlisted && !partner?.id) {
    throw new Error('Select a partner before submitting.');
  }
  if (isUnlisted && !cleanUnlistedNumber) {
    throw new Error('Enter the unlisted meter number.');
  }

  let parsedReading = null;
  if (!isUnableToRead) {
    const hasVal = readingValue !== null && readingValue !== undefined && String(readingValue).trim() !== '';
    if (!hasVal && !isUnlisted) {
      throw new Error('Enter the meter reading value.');
    }
    if (hasVal) {
      const num = Number(String(readingValue).replace(/,/g, '').trim());
      if (!Number.isFinite(num) || num < 0) {
        throw new Error('Reading must be a valid non-negative number.');
      }
      parsedReading = round3(num);
    }
  }

  const sanity = !isUnableToRead && !isUnlisted
    ? evaluateReadingSanity({
        readingValue: parsedReading,
        previousReading,
        multiplier: meter?.multiplier ?? 1,
        isMeterReset,
        recentUnits,
        readingDate,
      })
    : {
        unitsConsumed: null,
        anomalyFlags: isUnableToRead
          ? ['unable_to_read']
          : isUnlisted
            ? ['unlisted_meter_flag']
            : [],
        warnings: [],
      };

  if (sanity.anomalyFlags.includes('lower_than_previous') && !isMeterReset) {
    throw new Error('Reading is lower than previous. Enable "Meter Replaced / Reset" and add a note to submit.');
  }
  if ((isUnableToRead || isMeterReset || sanity.anomalyFlags.includes('backdated_entry')) && !cleanNotes) {
    throw new Error('Please add a short note explaining this entry.');
  }

  return { isUnlisted, isUnableToRead, cleanNotes, cleanUnlistedNumber, parsedReading, sanity };
};

const prepareAndUploadPhoto = async ({
  photoFile,
  hub,
  meter,
  isUnlisted,
  cleanUnlistedNumber,
  readingDate,
}) => {
  const compressedFile = await compressMeterPhoto(photoFile);
  const meterNumberForDisplay = isUnlisted
    ? cleanUnlistedNumber
    : (meter?.serial_number || meter?.meter_code || '');

  const linkObj = await uploadMeterPhotoToBucket({
    file: compressedFile,
    hubCode: hub.hub_code || hub.name,
    meterKey: meterNumberForDisplay || 'UNLISTED',
    readingDate,
  });

  return { compressedFile, linkObj, meterNumberForDisplay };
};

// Best-effort supersedes a replaced pending reading (offline list transform or Supabase update)
const supersedePriorReadings = async ({
  replacePendingReadingId,
  newReadingId,
  nowIso,
  offlineReadings = null,
}) => {
  if (Array.isArray(offlineReadings)) {
    if (!replacePendingReadingId) return offlineReadings;
    return offlineReadings.map((r) =>
      r.id === replacePendingReadingId
        ? { ...r, status: 'superseded', superseded_by: newReadingId, updated_at: nowIso }
        : r
    );
  }
  if (replacePendingReadingId && newReadingId) {
    await supabase
      .from('billing_meter_readings')
      .update({
        status: 'superseded',
        superseded_by: newReadingId,
        updated_at: nowIso,
      })
      .eq('id', replacePendingReadingId)
      .eq('status', 'pending_approval');
  }
  return null;
};

const persistOfflineCapture = async ({
  record,
  caption,
  compressedFile,
  isUnlisted,
  meter,
  readingDate,
  clientSubmissionId,
  replacePendingReadingId,
  submittedBy,
  entryType,
  captureSource,
  nowIso,
}) => {
  const existing = getOfflineReadingsRaw();
  const dup = existing.find((r) => r.client_submission_id === clientSubmissionId);
  if (dup) {
    return { reading: dup, caption, compressedFile, deduplicated: true };
  }
  if (!isUnlisted && existing.some((r) => r.meter_id === meter.id && r.reading_date === readingDate && r.status === 'approved')) {
    throw new Error('An approved reading already exists for this meter on this date.');
  }

  const created = {
    ...record,
    id: makeOfflineId('reading'),
    created_at: nowIso,
    updated_at: nowIso,
  };
  const updatedExisting = await supersedePriorReadings({
    replacePendingReadingId,
    newReadingId: created.id,
    nowIso,
    offlineReadings: existing,
  });

  setOfflineReadingsRaw([created, ...updatedExisting]);
  appendOfflineEvent({
    reading_id: created.id,
    action: 'submitted',
    from_status: null,
    to_status: 'pending_approval',
    actor_id: submittedBy || null,
    reason: replacePendingReadingId ? 'Replaced pending reading' : null,
    extra_data: { entry_type: entryType, capture_source: captureSource },
  });
  return { reading: created, caption, compressedFile, deduplicated: false };
};

const persistOnlineCapture = async ({
  record,
  caption,
  compressedFile,
  isUnlisted,
  meter,
  readingDate,
  clientSubmissionId,
  replacePendingReadingId,
  submittedBy,
  entryType,
  captureSource,
  nowIso,
}) => {
  if (!submittedBy) {
    throw new Error('You must be signed in to submit a meter reading.');
  }

  // Guard against overwriting an already-approved reading on the same date
  if (!isUnlisted && meter?.id) {
    const { data: approvedCheck, error: approvedCheckErr } = await supabase
      .from('billing_meter_readings')
      .select('id')
      .eq('meter_id', meter.id)
      .eq('reading_date', readingDate)
      .eq('status', 'approved')
      .limit(1);

    if (approvedCheckErr) {
      throw new Error(approvedCheckErr.message || 'Failed to verify existing approved readings.');
    }
    if (approvedCheck && approvedCheck.length > 0) {
      throw new Error('Already approved for this date — contact Master Admin to re-open if a correction is needed.');
    }
  }

  const { data: inserted, error: insertError } = await supabase
    .from('billing_meter_readings')
    .insert(record)
    .select('*')
    .single();

  if (insertError) {
    // Idempotency recovery: if same client_submission_id already landed on retry, return it cleanly
    if (String(insertError.code) === '23505' || String(insertError.message || '').includes('client_submission_id')) {
      const { data: existingRow } = await supabase
        .from('billing_meter_readings')
        .select('*')
        .eq('client_submission_id', clientSubmissionId)
        .maybeSingle();
      if (existingRow) {
        return { reading: existingRow, caption, compressedFile, deduplicated: true };
      }
    }
    throw new Error(insertError.message || 'Failed to save meter reading');
  }

  await supersedePriorReadings({
    replacePendingReadingId,
    newReadingId: inserted?.id,
    nowIso,
  });

  // Append immutable audit event (INSERT allowed for Contributor, Editor, and Admin)
  const { error: evErr } = await supabase
    .from('billing_meter_reading_events')
    .insert({
      reading_id: inserted.id,
      action: 'submitted',
      from_status: null,
      to_status: 'pending_approval',
      actor_id: submittedBy,
      reason: replacePendingReadingId ? 'Replaced pending reading' : null,
      extra_data: { entry_type: entryType, capture_source: captureSource },
    });

  if (evErr) {
    console.warn('[billingMeterCaptureService] Audit event insert failed:', evErr.message);
  }

  return { reading: inserted, caption, compressedFile, deduplicated: false };
};

export const billingMeterCaptureService = {
  /**
   * Loads active meters for the confirmed hub + today's captured readings +
   * each meter's latest prior reading (for Prev Reading & 2x spike checks).
   */
  async loadHubCaptureWorkspace({ hubId, readingDate = getTodayDateIST() } = {}) {
    if (!hubId) {
      return { meters: [], capturedByMeterId: new Map(), previousByMeterId: new Map() };
    }

    const meters = await billingMeterService.listMeters({ hubId, status: 'active' });
    const meterIds = meters.map((m) => m.id);

    let hubReadings = [];
    if (isOfflineBypassEnv()) {
      hubReadings = getOfflineReadingsRaw()
        .filter(
          (r) =>
            r.hub_id === hubId &&
            r.status !== 'superseded' &&
            r.status !== 'rejected' &&
            r.reading_date <= readingDate
        )
        .sort((a, b) => {
          const dCmp = String(b.reading_date || '').localeCompare(String(a.reading_date || ''));
          if (dCmp !== 0) return dCmp;
          const sCmp = String(b.submitted_at || '').localeCompare(String(a.submitted_at || ''));
          if (sCmp !== 0) return sCmp;
          return String(b.created_at || '').localeCompare(String(a.created_at || ''));
        });
    } else {
      const { data, error } = await supabase
        .from('billing_meter_readings')
        .select(
          'id, hub_id, meter_id, tentative_partner_id, approved_tentative_partner_id, reading_date, entry_type, submitted_reading, approved_reading, previous_reading, units_consumed, status, notes, links, whatsapp_caption_snapshot, shared_to_whatsapp_at, submitted_at, created_at, extra_data'
        )
        .eq('hub_id', hubId)
        .lte('reading_date', readingDate)
        .not('status', 'in', '(superseded,rejected)')
        .order('reading_date', { ascending: false })
        .order('submitted_at', { ascending: false })
        .limit(1000);

      if (error) {
        throw new Error(error.message || 'Failed to load hub readings');
      }
      hubReadings = data || [];
    }

    const meterIdSet = new Set(meterIds);
    const capturedByMeterId = new Map();
    const previousByMeterId = new Map();

    // Rows are ordered newest-first; keep the latest active reading for today and latest prior reading
    hubReadings.forEach((r) => {
      if (!r.meter_id || !meterIdSet.has(r.meter_id)) return;

      if (r.reading_date === readingDate) {
        const existing = capturedByMeterId.get(r.meter_id);
        // Prefer approved over pending if both ever exist; otherwise keep newest submitted_at
        if (!existing || (existing.status !== 'approved' && r.status === 'approved')) {
          capturedByMeterId.set(r.meter_id, r);
        }
      } else if (r.reading_date < readingDate && !previousByMeterId.has(r.meter_id)) {
        const effVal = getEffectiveReadingValue(r);
        if (effVal !== null) {
          previousByMeterId.set(r.meter_id, {
            value: effVal,
            readingDate: r.reading_date,
            unitsConsumed: r.units_consumed !== null && r.units_consumed !== undefined ? Number(r.units_consumed) : null,
          });
        }
      }
    });

    return { meters, capturedByMeterId, previousByMeterId };
  },

  /**
   * Compresses + uploads photo, validates all corner cases, and saves the reading
   * to Supabase ONLY (0 Google Sheets writes, 0 Zoho API calls).
   */
  async submitOperatorReading({
    hub,
    meter = null,
    partner = null,
    unlistedMeterNumber = '',
    readingDate = getTodayDateIST(),
    entryType = 'standard',
    readingValue = null,
    previousReading = null,
    recentUnits = null,
    isMeterReset = false,
    notes = '',
    photoFile = null,
    captureSource = 'camera',
    clientSubmissionId = generateUuid(),
    replacePendingReadingId = null,
    submittedBy = null,
    operatorName = '',
  } = {}) {
    const {
      isUnlisted,
      isUnableToRead,
      cleanNotes,
      cleanUnlistedNumber,
      parsedReading,
      sanity,
    } = validateCaptureInput({
      hub,
      meter,
      partner,
      unlistedMeterNumber,
      readingDate,
      entryType,
      readingValue,
      previousReading,
      recentUnits,
      isMeterReset,
      notes,
      photoFile,
    });

    const { compressedFile, linkObj, meterNumberForDisplay } = await prepareAndUploadPhoto({
      photoFile,
      hub,
      meter,
      isUnlisted,
      cleanUnlistedNumber,
      readingDate,
    });

    const caption = buildWhatsappCaptureCaption({
      hubCode: hub.hub_code || '',
      hubName: hub.name || '',
      meterNumber: meterNumberForDisplay,
      meterCode: isUnlisted ? cleanUnlistedNumber : (meter?.meter_code || ''),
      partnerCode: partner?.partner_code || '',
      partnerName: partner?.partner_name || '',
      partnerTag: partner?.whatsapp_tag || '',
      readingDate,
      readingValue: parsedReading,
      unit: meter?.unit || 'kWh',
      previousReading: isUnlisted ? null : previousReading,
      unitsConsumed: sanity.unitsConsumed,
      entryType,
      isMeterReset,
      operatorName,
      notes: cleanNotes,
    });

    const nowIso = new Date().toISOString();
    const extraData = {
      capture_source: captureSource,
      ...(isUnlisted ? { unlisted_meter_number: cleanUnlistedNumber } : {}),
      ...(replacePendingReadingId ? { replaces_reading_id: replacePendingReadingId } : {}),
      ...(meter?.default_tentative_partner_id && partner?.id && meter.default_tentative_partner_id !== partner.id
        ? { partner_overridden: true }
        : {}),
    };

    const record = {
      hub_id: hub.id,
      meter_id: isUnlisted ? null : meter.id,
      tentative_partner_id: partner?.id || null,
      reading_date: readingDate,
      entry_type: entryType,
      submitted_reading: parsedReading,
      previous_reading: isUnlisted || isUnableToRead ? null : previousReading,
      units_consumed: sanity.unitsConsumed,
      is_meter_reset: Boolean(isMeterReset),
      anomaly_flags: sanity.anomalyFlags,
      links: [linkObj],
      notes: cleanNotes || null,
      extra_data: extraData,
      status: 'pending_approval',
      client_submission_id: clientSubmissionId,
      submitted_by: submittedBy || 'offline-user',
      submitted_at: nowIso,
      whatsapp_caption_snapshot: caption,
    };

    const persistArgs = {
      record,
      caption,
      compressedFile,
      isUnlisted,
      meter,
      readingDate,
      clientSubmissionId,
      replacePendingReadingId,
      submittedBy,
      entryType,
      captureSource,
      nowIso,
    };

    return isOfflineBypassEnv()
      ? persistOfflineCapture(persistArgs)
      : persistOnlineCapture(persistArgs);
  },

  /**
   * Logs WhatsApp share event (INSERT-allowed for Contributors) and best-effort
   * updates shared_to_whatsapp_at (Editor+ RLS).
   */
  async recordWhatsappShared({ readingId, actorId = null, method = 'native' } = {}) {
    if (!readingId) return;
    const nowIso = new Date().toISOString();
    const diagnostics = await collectShareDiagnostics();
    const extraData = { method, ...diagnostics };

    if (isOfflineBypassEnv()) {
      setOfflineReadingsRaw(
        getOfflineReadingsRaw().map((r) =>
          r.id === readingId ? { ...r, shared_to_whatsapp_at: nowIso, updated_at: nowIso } : r
        )
      );
      appendOfflineEvent({
        reading_id: readingId,
        action: 'whatsapp_shared',
        from_status: null,
        to_status: null,
        actor_id: actorId,
        reason: null,
        extra_data: extraData,
      });
      return;
    }

    const { error: evErr } = await supabase
      .from('billing_meter_reading_events')
      .insert({
        reading_id: readingId,
        action: 'whatsapp_shared',
        actor_id: actorId,
        extra_data: extraData,
      });
    if (evErr) {
      console.warn('[billingMeterCaptureService] WhatsApp share event log failed:', evErr.message);
    }

    // Best-effort timestamp update (Editor/Admin RLS)
    await supabase
      .from('billing_meter_readings')
      .update({ shared_to_whatsapp_at: nowIso, updated_at: nowIso })
      .eq('id', readingId);
  },
};
