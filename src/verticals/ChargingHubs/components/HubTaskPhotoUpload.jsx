import React, { useState, useEffect, useMemo } from 'react';

/**
 * HubTaskPhotoUpload
 *
 * Drag-and-drop & click photo attachment section for new Hub/Escalation tasks.
 * Manages object URLs cleanly and revokes them on change/unmount.
 */
const HubTaskPhotoUpload = ({ files = [], fileInputRef, onFilesAdded, onRemoveFile }) => {
  const [dragActive, setDragActive] = useState(false);

  const previewUrls = useMemo(
    () =>
      files.map((file) =>
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(file)
          : ''
      ),
    [files]
  );

  useEffect(() => () => {
    previewUrls.forEach((url) => {
      if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    });
  }, [previewUrls]);

  return (
    <div className="form-group upload-section">
      <div className="u-flex-between u-mb-4">
        <label className="section-label">Attach Photo(s)</label>
        {files.length > 0 && (
          <span className="batch-counter u-text-0-85rem u-opacity-60">
            {files.length} / 10 images
          </span>
        )}
      </div>

      <div
        className={`form-upload-zone ${dragActive ? 'drag-active' : ''}`}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragActive(true); }}
        onDragLeave={(e) => { e.preventDefault(); e.stopPropagation(); setDragActive(false); }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragActive(false);
          if (e.dataTransfer.files?.length > 0) {
            onFilesAdded(e.dataTransfer.files);
          }
        }}
        onClick={() => fileInputRef?.current?.click()}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => {
            if (e.target.files?.length > 0) {
              onFilesAdded(e.target.files);
            }
          }}
          className="u-hidden"
        />
        <div className="upload-icon">📸</div>
        <div className="upload-text">
          <strong>Click to browse</strong> or drag &amp; drop photos here
        </div>
      </div>

      {files.length > 0 && (
        <div className="form-file-preview-strip">
          {files.map((file, idx) => (
            <div key={`${file.name}-${idx}`} className="file-chip">
              {previewUrls[idx] && <img src={previewUrls[idx]} alt="Preview" />}
              <span className="file-chip-name">{file.name}</span>
              <button
                type="button"
                className="file-chip-remove"
                onClick={(e) => { e.stopPropagation(); onRemoveFile(idx); }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default HubTaskPhotoUpload;
