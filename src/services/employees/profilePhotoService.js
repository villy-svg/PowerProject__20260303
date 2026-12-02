/**
 * Profile Photo Service
 * Handles square center-cropping, compression, Supabase Storage upload,
 * and pending approval lookup for employee/user profile pictures.
 *
 * Canonical location: src/services/employees/profilePhotoService.js
 */
import { supabase } from '../core/supabaseClient';
import { compressFile } from '../tasks/submissionService';
import { cropCenteredSquarePhoto } from '../../utils/profilePhotoValidator';
import { REQUEST_TYPES } from './employeeRequestService';

const BUCKET_NAME = 'field-submissions';

/**
 * Crop, compress, and upload a validated profile picture to Supabase Storage.
 * Returns the public URL ready to save on new employee creation or pass to
 * the Maker-Checker photo update RPC.
 *
 * @param {string|null|undefined} employeeId - Existing employee UUID, or null for new employee onboarding.
 * @param {File} file - Validated image file.
 * @returns {Promise<{ url: string, storagePath: string }>}
 */
export const uploadEmployeeProfilePhoto = async (employeeId, file) => {
  if (!file) {
    throw new Error('No image file selected.');
  }

  // Center-crop to a clean 512x512 square, then compress for fast mobile loading
  const croppedFile = await cropCenteredSquarePhoto(file, 512);
  const compressedFile = await compressFile(croppedFile);

  const folder = employeeId || 'onboarding';
  const uniqueName = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}.jpg`;
  const storagePath = `profile-photos/${folder}/${uniqueName}`;

  const { data, error } = await supabase.storage
    .from(BUCKET_NAME)
    .upload(storagePath, compressedFile, {
      cacheControl: '3600',
      upsert: false,
      contentType: compressedFile.type || 'image/jpeg',
    });

  if (error) {
    throw new Error(`Photo upload failed: ${error.message}`);
  }

  const { data: urlData } = supabase.storage
    .from(BUCKET_NAME)
    .getPublicUrl(data.path);

  return {
    url: urlData.publicUrl,
    storagePath: data.path,
  };
};

/**
 * Best-effort cleanup of an uploaded profile photo if a subsequent RPC/insert fails
 * or returns a duplicate status, preventing orphaned files in Storage.
 * @param {string|null|undefined} storagePath
 */
export const removeUploadedProfilePhoto = async (storagePath) => {
  if (!storagePath) return;
  try {
    await supabase.storage.from(BUCKET_NAME).remove([storagePath]);
  } catch (err) {
    console.warn('[profilePhotoService] Failed to clean up orphan photo:', err);
  }
};

/**
 * Check whether an employee currently has an open PROFILE_PHOTO_UPDATE approval task.
 * @param {string|null|undefined} employeeId
 * @returns {Promise<boolean>}
 */
export const hasPendingPhotoUpdateRequest = async (employeeId) => {
  if (!employeeId) return false;
  try {
    // Prefer indexed metadata lookup; fall back to whitespace-tolerant description filter for legacy rows
    const { data, error } = await supabase
      .from('tasks')
      .select('id')
      .not('stage_id', 'in', '(COMPLETED,DEPRIORITIZED)')
      .or(
        `and(metadata->>type.eq.${REQUEST_TYPES.PROFILE_PHOTO_UPDATE},metadata->>employee_id.eq.${employeeId}),and(description.ilike.%${REQUEST_TYPES.PROFILE_PHOTO_UPDATE}%,description.ilike.%${employeeId}%)`
      )
      .limit(1);

    if (error) throw error;
    return Array.isArray(data) && data.length > 0;
  } catch (err) {
    console.error('[profilePhotoService] Error checking pending photo request:', err);
    return false;
  }
};
