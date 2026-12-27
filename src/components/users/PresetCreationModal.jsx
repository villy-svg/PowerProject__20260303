import React, { useState } from 'react';
import FormModalShell from '../ui/FormModalShell';

/**
 * PresetCreationModal Component
 * Allows a master admin to create a new preset profile with a custom name.
 */
const PresetCreationModal = ({ onClose, onSave, loading }) => {
  const [presetName, setPresetName] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!presetName.trim()) return;
    onSave(presetName.trim());
  };

  return (
    <FormModalShell
      isOpen
      onClose={onClose}
      title="Create Preset Profile"
      subtitle="Define a reusable permission template"
      onSubmit={handleSubmit}
      saving={loading}
      submitLabel="Create Preset"
      savingLabel="Creating..."
      submitDisabled={!presetName.trim()}
      modalClassName="user-role-modal preset-modal"
    >
      <div className="form-group">
        <label className="section-label">
          Preset Profile Name
        </label>
        <div className="form-input-container">
          <input
            type="text"
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder="e.g., Preset: Junior Operator"
            autoFocus
            required
          />
        </div>
        <p className="sync-help-text u-mt-8 u-label-muted u-text-secondary">
          This will create a new preset user that can be used as a template for syncing permissions.
        </p>
      </div>
    </FormModalShell>
  );
};

export default PresetCreationModal;
