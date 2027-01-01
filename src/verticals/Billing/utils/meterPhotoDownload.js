import { getEffectivePartner } from '../../../services/billing/billingMeterReadingsService';
import { getTodayDateIST } from '../../../services/billing/billingUtils';

const sanitizeSegment = (value, fallback) => {
  const cleaned = String(value ?? '')
    .trim()
    .replace(/[^A-Za-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
};

const extractYYMM = (readingDate) => {
  const raw = String(readingDate || '').trim();
  const match = /^(\d{4})-(\d{2})/.exec(raw);
  if (match) return `${match[1].slice(2)}${match[2]}`;
  const today = getTodayDateIST();
  const fallbackMatch = /^(\d{4})-(\d{2})/.exec(today);
  return fallbackMatch ? `${fallbackMatch[1].slice(2)}${fallbackMatch[2]}` : '0000';
};

/**
 * Builds the canonical JPG filename for a meter reading photo:
 *   YYMM_PartnerCode_MeterCode_MeterNumber.jpg
 * Multi-photo readings append _2, _3, ... for subsequent photos.
 */
export function buildMeterPhotoFilename({
  reading = null,
  meter = null,
  partner = null,
  photoIndex = 0,
} = {}) {
  const resolvedMeter = meter || reading?.meter || null;
  const resolvedPartner = partner || getEffectivePartner(reading) || resolvedMeter?.default_partner || null;

  const yymm = extractYYMM(reading?.reading_date);
  const partnerCode = sanitizeSegment(
    resolvedPartner?.partner_code || resolvedPartner?.partner_name,
    'UNKNOWN'
  );
  const meterCode = sanitizeSegment(resolvedMeter?.meter_code, 'UNLISTED');
  const meterNumber = sanitizeSegment(
    resolvedMeter?.serial_number ||
      reading?.extra_data?.unlisted_meter_number ||
      resolvedMeter?.meter_code,
    'NA'
  );
  const suffix = photoIndex > 0 ? `_${photoIndex + 1}` : '';

  return `${yymm}_${partnerCode}_${meterCode}_${meterNumber}${suffix}.jpg`;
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
 * Downloads a meter reading photo as a `.jpg` file named `YYMM_PartnerCode_MeterCode_MeterNumber.jpg`.
 * Converts non-JPEG blobs (e.g., WebP/PNG) to JPEG via canvas so the saved file is always a valid JPG.
 */
export async function downloadMeterPhotoAsJpg({
  url,
  reading = null,
  meter = null,
  partner = null,
  photoIndex = 0,
} = {}) {
  if (!url) return null;
  const filename = buildMeterPhotoFilename({ reading, meter, partner, photoIndex });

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
