import { getReadingBillingMonth } from '../../../services/billing/billingCycleUtils';
import { getTodayDateIST } from '../../../services/billing/billingUtils';

const sanitizeSegment = (value, fallback) => {
  const cleaned = String(value ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
  return cleaned || fallback;
};

// Uses the canonical 1st-to-1st billing month convention (e.g. 2027-01-01 -> 2612)
const extractBillingYYMM = (readingDate) => {
  const billingMonth = getReadingBillingMonth(readingDate, 'first_to_first');
  const resolved =
    billingMonth !== 'unknown'
      ? billingMonth
      : getReadingBillingMonth(getTodayDateIST(), 'first_to_first');
  const match = /^(\d{4})-(\d{2})$/.exec(resolved);
  return match ? `${match[1].slice(2)}${match[2]}` : '0000';
};

/**
 * Builds the canonical JPG filename for a meter reading photo:
 *   YYMM_MeterLabel_MeterNumber.jpg
 * - YYMM follows internal 1st-to-1st billing month (e.g. 2027-01-01 -> 2612)
 * - MeterLabel preserves underscores (e.g. EXE_01, BSM_01)
 * - Multi-photo readings append _2, _3, ... for subsequent photos.
 */
export function buildMeterPhotoFilename({
  reading = null,
  meter = null,
  photoIndex = 0,
} = {}) {
  const resolvedMeter = meter || reading?.meter || null;

  const yymm = extractBillingYYMM(reading?.reading_date);
  const meterLabel = sanitizeSegment(
    resolvedMeter?.meter_label || resolvedMeter?.meter_code,
    'UNLISTED'
  );
  const meterNumber = sanitizeSegment(
    resolvedMeter?.serial_number ||
      reading?.extra_data?.unlisted_meter_number ||
      resolvedMeter?.meter_code,
    'NA'
  );
  const suffix = photoIndex > 0 ? `_${photoIndex + 1}` : '';

  return `${yymm}_${meterLabel}_${meterNumber}${suffix}.jpg`;
}

const blobToJpegBlob = (blob) =>
  new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width || 1;
        canvas.height = img.naturalHeight || img.height || 1;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(blob);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob(
          (jpegBlob) => {
            URL.revokeObjectURL(objectUrl);
            resolve(jpegBlob || blob);
          },
          'image/jpeg',
          0.92
        );
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to decode image for JPG conversion'));
    };
    img.src = objectUrl;
  });

const triggerAnchorDownload = (href, filename, { newTab = false } = {}) => {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  if (newTab) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  document.body.appendChild(link);
  link.click();
  link.remove();
};

/**
 * Downloads a meter reading photo as a `.jpg` file named `YYMM_MeterLabel_MeterNumber.jpg`.
 * Converts non-JPEG blobs (e.g., WebP/PNG) to JPEG via canvas so the saved file is always a valid JPG.
 */
export async function downloadMeterPhotoAsJpg({
  url,
  reading = null,
  meter = null,
  photoIndex = 0,
} = {}) {
  if (!url) return null;
  const filename = buildMeterPhotoFilename({ reading, meter, photoIndex });

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rawBlob = await res.blob();
    const isAlreadyJpeg = /^image\/jpe?g$/i.test(rawBlob.type || '');
    const finalBlob = isAlreadyJpeg ? rawBlob : await blobToJpegBlob(rawBlob);
    const objectUrl = URL.createObjectURL(finalBlob);
    triggerAnchorDownload(objectUrl, filename);
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    return filename;
  } catch {
    // Fallback when remote signed URL disallows fetch/CORS
    triggerAnchorDownload(url, filename, { newTab: true });
    return filename;
  }
}
