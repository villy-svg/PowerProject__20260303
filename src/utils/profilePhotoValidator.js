/**
 * Profile Photo Validator & Center-Crop Utilities
 * Performs client-side checks to ensure uploaded employee/user pictures are
 * clear, properly lit, and have the person's face centered in the frame.
 *
 * Canonical location: src/utils/profilePhotoValidator.js
 */

export const ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_PHOTO_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB raw limit before compression
export const MIN_PHOTO_DIMENSION = 200; // Minimum 200x200 px

/**
 * Evaluate detected face bounding boxes against image dimensions to ensure
 * a single face is clearly visible in the middle of the frame.
 *
 * @param {Array<{ boundingBox: { x: number, y: number, width: number, height: number } }>} faces
 * @param {number} imageWidth
 * @param {number} imageHeight
 * @returns {{ valid: boolean, code: string, message: string }}
 */
export const evaluateFaceCentering = (faces, imageWidth, imageHeight) => {
  if (!Array.isArray(faces) || faces.length === 0) {
    return {
      valid: false,
      code: 'NO_FACE',
      message: 'No clear face detected. Please upload a well-lit, front-facing photo.',
    };
  }

  if (faces.length > 1) {
    return {
      valid: false,
      code: 'MULTIPLE_FACES',
      message: 'Multiple faces detected. Please upload a solo portrait photo.',
    };
  }

  const box = faces[0]?.boundingBox;
  if (!box || !imageWidth || !imageHeight) {
    return {
      valid: false,
      code: 'INVALID_BOUNDS',
      message: 'Could not read face position. Please try another clear photo.',
    };
  }

  const sizeRatio = Math.max(box.width / imageWidth, box.height / imageHeight);
  if (sizeRatio < 0.14) {
    return {
      valid: false,
      code: 'FACE_TOO_SMALL',
      message: 'Your face appears too far away. Please crop closer so your face is clearly visible.',
    };
  }

  const centerX = (box.x + box.width / 2) / imageWidth;
  const centerY = (box.y + box.height / 2) / imageHeight;

  if (centerX < 0.25 || centerX > 0.75 || centerY < 0.18 || centerY > 0.75) {
    return {
      valid: false,
      code: 'FACE_OFF_CENTER',
      message: 'Please center your face in the middle of the photo.',
    };
  }

  return {
    valid: true,
    code: 'FACE_CENTERED',
    message: 'Face clearly detected and centered.',
  };
};

/**
 * Evaluate average image luminance (0..255) to reject pitch-black or washed-out frames.
 * @param {number} avgLuminance
 * @returns {{ valid: boolean, code: string, message: string }}
 */
export const evaluateImageBrightness = (avgLuminance) => {
  if (typeof avgLuminance !== 'number' || Number.isNaN(avgLuminance)) {
    return { valid: true, code: 'OK', message: '' };
  }
  if (avgLuminance < 28) {
    return {
      valid: false,
      code: 'TOO_DARK',
      message: 'Photo is too dark. Please take a brighter, well-lit picture.',
    };
  }
  if (avgLuminance > 246) {
    return {
      valid: false,
      code: 'TOO_BRIGHT',
      message: 'Photo appears blank or overexposed. Please choose a clear portrait.',
    };
  }
  return { valid: true, code: 'OK', message: '' };
};

/**
 * Load a File/Blob into an HTMLImageElement for dimension/canvas inspection.
 * @param {File} file
 * @returns {Promise<{ img: HTMLImageElement, objectUrl: string }>}
 */
const loadImageElement = (file) =>
  new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, objectUrl });
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read image file. Please select a valid JPG, PNG, or WebP photo.'));
    };
    img.src = objectUrl;
  });

/**
 * Compute average luminance of the central region of an image via an offscreen canvas.
 * @param {HTMLImageElement} img
 * @returns {number|null}
 */
const measureCenterLuminance = (img) => {
  try {
    const sampleSize = 96;
    const canvas = document.createElement('canvas');
    canvas.width = sampleSize;
    canvas.height = sampleSize;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const sx = (img.naturalWidth - side) / 2;
    const sy = (img.naturalHeight - side) / 2;
    ctx.drawImage(img, sx, sy, side, side, 0, 0, sampleSize, sampleSize);

    const { data } = ctx.getImageData(16, 16, 64, 64);
    let totalLum = 0;
    const pixelCount = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      totalLum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    return pixelCount > 0 ? totalLum / pixelCount : null;
  } catch {
    return null;
  }
};

/**
 * Validate a selected profile photo file (type, size, resolution, lighting, and face-centering).
 * Uses the native browser FaceDetector API when supported, and falls back gracefully with a
 * center-alignment reminder on unsupported browsers.
 *
 * @param {File} file
 * @returns {Promise<{ valid: boolean, error?: string, warning?: string, message?: string, usedFaceDetector: boolean }>}
 */
export const validateProfilePhoto = async (file) => {
  if (!file) {
    return { valid: false, error: 'Please select an image file.', usedFaceDetector: false };
  }

  if (!ALLOWED_PHOTO_TYPES.includes(file.type)) {
    return {
      valid: false,
      error: 'Only JPG, PNG, or WebP images are allowed.',
      usedFaceDetector: false,
    };
  }

  if (file.size > MAX_PHOTO_SIZE_BYTES) {
    return {
      valid: false,
      error: 'Image is too large (max 10 MB). Please choose a smaller photo.',
      usedFaceDetector: false,
    };
  }

  let loaded;
  try {
    loaded = await loadImageElement(file);
  } catch (err) {
    return { valid: false, error: err.message, usedFaceDetector: false };
  }

  const { img, objectUrl } = loaded;
  try {
    if (img.naturalWidth < MIN_PHOTO_DIMENSION || img.naturalHeight < MIN_PHOTO_DIMENSION) {
      return {
        valid: false,
        error: `Photo resolution is too low (${img.naturalWidth}×${img.naturalHeight}). Minimum is ${MIN_PHOTO_DIMENSION}×${MIN_PHOTO_DIMENSION}px.`,
        usedFaceDetector: false,
      };
    }

    const avgLum = measureCenterLuminance(img);
    const brightnessCheck = evaluateImageBrightness(avgLum);
    if (!brightnessCheck.valid) {
      return { valid: false, error: brightnessCheck.message, usedFaceDetector: false };
    }

    // Native browser/WebView FaceDetector check when available
    if (typeof window !== 'undefined' && typeof window.FaceDetector === 'function') {
      try {
        const detector = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 3 });
        const faces = await detector.detect(img);
        const faceCheck = evaluateFaceCentering(faces, img.naturalWidth, img.naturalHeight);
        if (!faceCheck.valid) {
          return { valid: false, error: faceCheck.message, usedFaceDetector: true };
        }
        return { valid: true, message: faceCheck.message, usedFaceDetector: true };
      } catch {
        // Some Chromium builds expose FaceDetector but fail at runtime without OS face service
      }
    }

    return {
      valid: true,
      warning: 'Make sure your face is clearly visible inside the center circle guide before submitting.',
      usedFaceDetector: false,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};

/**
 * Center-crop an image file to a square JPEG (default 512x512) so avatars render cleanly
 * without stretching or off-center clipping.
 *
 * @param {File} file
 * @param {number} [targetSize=512]
 * @returns {Promise<File>}
 */
export const cropCenteredSquarePhoto = async (file, targetSize = 512) => {
  const { img, objectUrl } = await loadImageElement(file);
  try {
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const sx = (img.naturalWidth - side) / 2;
    const sy = (img.naturalHeight - side) / 2;

    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);

    const blob = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88)
    );
    if (!blob) return file;

    const baseName = (file.name || 'profile').replace(/\.[^.]+$/, '');
    return new File([blob], `${baseName}_avatar.jpg`, { type: 'image/jpeg' });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};
