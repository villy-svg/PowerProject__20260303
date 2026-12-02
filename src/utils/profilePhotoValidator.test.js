import { describe, it, expect } from 'vitest';
import {
  evaluateFaceCentering,
  evaluateImageBrightness,
  validateProfilePhoto,
  MAX_PHOTO_SIZE_BYTES,
} from './profilePhotoValidator';

describe('profilePhotoValidator', () => {
  it('accepts a single clear face centered in the middle of the frame', () => {
    const result = evaluateFaceCentering(
      [{ boundingBox: { x: 300, y: 220, width: 400, height: 420 } }],
      1000,
      1000
    );
    expect(result.valid).toBe(true);
    expect(result.code).toBe('FACE_CENTERED');
  });

  it('rejects photos with no face, multiple faces, tiny faces, or off-center faces', () => {
    expect(evaluateFaceCentering([], 1000, 1000)).toMatchObject({
      valid: false,
      code: 'NO_FACE',
    });

    expect(
      evaluateFaceCentering(
        [
          { boundingBox: { x: 200, y: 200, width: 200, height: 200 } },
          { boundingBox: { x: 600, y: 200, width: 200, height: 200 } },
        ],
        1000,
        1000
      )
    ).toMatchObject({ valid: false, code: 'MULTIPLE_FACES' });

    expect(
      evaluateFaceCentering(
        [{ boundingBox: { x: 460, y: 460, width: 80, height: 80 } }],
        1000,
        1000
      )
    ).toMatchObject({ valid: false, code: 'FACE_TOO_SMALL' });

    expect(
      evaluateFaceCentering(
        [{ boundingBox: { x: 20, y: 300, width: 250, height: 250 } }],
        1000,
        1000
      )
    ).toMatchObject({ valid: false, code: 'FACE_OFF_CENTER' });
  });

  it('rejects pitch-dark or overexposed images while accepting balanced lighting', () => {
    expect(evaluateImageBrightness(12)).toMatchObject({ valid: false, code: 'TOO_DARK' });
    expect(evaluateImageBrightness(252)).toMatchObject({ valid: false, code: 'TOO_BRIGHT' });
    expect(evaluateImageBrightness(128)).toMatchObject({ valid: true, code: 'OK' });
  });

  it('validates file presence, MIME type, and max size before loading image', async () => {
    expect(await validateProfilePhoto(null)).toMatchObject({ valid: false });

    const pdfFile = new File(['%PDF'], 'doc.pdf', { type: 'application/pdf' });
    const badMime = await validateProfilePhoto(pdfFile);
    expect(badMime.valid).toBe(false);
    expect(badMime.error).toContain('JPG, PNG, or WebP');

    const hugeFile = new File([new Uint8Array(10)], 'huge.jpg', { type: 'image/jpeg' });
    Object.defineProperty(hugeFile, 'size', { value: MAX_PHOTO_SIZE_BYTES + 1 });
    const tooLarge = await validateProfilePhoto(hugeFile);
    expect(tooLarge.valid).toBe(false);
    expect(tooLarge.error).toContain('too large');
  });
});
