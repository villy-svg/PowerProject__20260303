import React, { useState, useMemo } from 'react';
import { IconX } from '../ui/Icons';
import BaseDropdown from '../ui/BaseDropdown';
import { useLayoutShell } from '../../app/shells/useLayoutShell';

const PRESET_EMAIL_SUFFIX = '@preset.local';
const ROLE_SEARCH_KEYS = ['label', 'sublabel', 'jobRole'];

const getJobRoleMeta = (user) => {
  if (user.email?.endsWith(PRESET_EMAIL_SUFFIX)) {
    return { jobRole: 'Preset Profiles', seniority: -1, isPreset: true };
  }
  const emp = user.linkedEmployee;
  const roleRel = Array.isArray(emp?.employee_roles)
    ? emp.employee_roles[0]
    : emp?.employee_roles;
  const rawCode = roleRel?.role_code;
  if (rawCode) {
    const label = rawCode
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
    return { jobRole: label, seniority: roleRel?.seniority_level ?? 0, isPreset: false };
  }
  return { jobRole: 'Unassigned / No Role', seniority: -2, isPreset: false };
};

const toOption = (user) => {
  const { jobRole, seniority, isPreset } = getJobRoleMeta(user);
  return {
    value: user.id,
    label: user.name || user.email || 'Unnamed User',
    sublabel: isPreset ? 'Permission Template' : user.email,
    jobRole,
    seniority,
    isPreset,
  };
};

const compareByRole = (a, b, presetsFirst) => {
  if (a.isPreset !== b.isPreset) {
    return presetsFirst ? (a.isPreset ? -1 : 1) : (a.isPreset ? 1 : -1);
  }
  if (a.seniority !== b.seniority) return b.seniority - a.seniority;
  if (a.jobRole !== b.jobRole) return a.jobRole.localeCompare(b.jobRole);
  return a.label.localeCompare(b.label);
};

/**
 * PermissionSyncModal Component
 * Clones an exact set of permissions (role, verticals, features) from one Source
 * to multiple Target users.
 * - Desktop: high-density inline 2-column directory grouped by job role (12–20+ visible at once).
 * - Mobile: focused BaseDropdown bottom sheet.
 */
const PermissionSyncModal = ({ users = [], onClose, onSave, loading }) => {
  const { isMobile } = useLayoutShell();
  const [sourceUserId, setSourceUserId] = useState('');
  const [targetUserIds, setTargetUserIds] = useState([]);
  const [targetSearch, setTargetSearch] = useState('');

  const sourceOptions = useMemo(
    () => users.map(toOption).sort((a, b) => compareByRole(a, b, true)),
    [users]
  );

  const targetOptions = useMemo(
    () =>
      users
        .filter((u) => u.id !== sourceUserId)
        .map(toOption)
        .sort((a, b) => compareByRole(a, b, false)),
    [users, sourceUserId]
  );

  const filteredTargetGroups = useMemo(() => {
    const q = targetSearch.trim().toLowerCase();
    const filtered = q
      ? targetOptions.filter(
          (opt) =>
            opt.label.toLowerCase().includes(q) ||
            (opt.sublabel || '').toLowerCase().includes(q) ||
            opt.jobRole.toLowerCase().includes(q)
        )
      : targetOptions;

    const map = new Map();
    filtered.forEach((opt) => {
      if (!map.has(opt.jobRole)) map.set(opt.jobRole, []);
      map.get(opt.jobRole).push(opt);
    });
    return Array.from(map.entries());
  }, [targetOptions, targetSearch]);

  const visibleTargetIds = useMemo(
    () => filteredTargetGroups.flatMap(([, items]) => items.map((i) => i.value)),
    [filteredTargetGroups]
  );

  const selectedTargetOptions = useMemo(() => {
    const byId = new Map(targetOptions.map((opt) => [opt.value, opt]));
    return targetUserIds.map((id) => byId.get(id)).filter(Boolean);
  }, [targetOptions, targetUserIds]);

  const allVisibleSelected =
    visibleTargetIds.length > 0 && visibleTargetIds.every((id) => targetUserIds.includes(id));

  const toggleTarget = (id) => {
    setTargetUserIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleGroup = (groupIds) => {
    const allSelected = groupIds.every((id) => targetUserIds.includes(id));
    setTargetUserIds((prev) =>
      allSelected
        ? prev.filter((id) => !groupIds.includes(id))
        : Array.from(new Set([...prev, ...groupIds]))
    );
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!sourceUserId || targetUserIds.length === 0) return;
    onSave(sourceUserId, targetUserIds);
  };

  return (
    <div className="sys-modal-overlay" onClick={() => !loading && onClose()}>
      <div className="sys-modal-card user-role-modal sync-modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div className="modal-title-group">
            <h3>Clone Permissions</h3>
            <span className="modal-subtitle">Mass sync access across multiple users</span>
          </div>
          <button type="button" className="close-modal" onClick={onClose} disabled={loading}>
            <IconX size={20} />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="vertical-task-form">
          <div className="modal-content-area sync-modal-content">
            {/* 1. Exporting User */}
            <div className="form-group">
              <label className="section-label">
                1. Permission Exporting User (Source)
              </label>
              <div className="form-input-container">
                <BaseDropdown
                  id="source-user-select"
                  value={sourceUserId}
                  onChange={(val) => {
                    setSourceUserId(val);
                    setTargetUserIds((prev) => prev.filter((id) => id !== val));
                  }}
                  options={sourceOptions}
                  placeholder="Select a preset or source user..."
                  searchPlaceholder="Search by name, email, or role..."
                  mode="single"
                  searchable={true}
                  fuzzySearch={true}
                  searchKeys={ROLE_SEARCH_KEYS}
                  groupBy="jobRole"
                  clearable={true}
                  displayMode="compact"
                  dropdownMaxHeight={300}
                />
              </div>
              <p className="sync-help-text">
                This user&apos;s Access Scope, Capability Level, Vertical Access, and Feature Overrides will be copied exactly.
              </p>
            </div>

            {/* 2. Importing Users */}
            <div className="form-group">
              <div className="form-group-header">
                <label className="section-label">
                  2. Permission Importing Users (Targets)
                </label>
                {sourceUserId && (
                  <div className="sync-target-header-actions">
                    <span className="sync-selected-count">
                      {targetUserIds.length} / {targetOptions.length} selected
                    </span>
                    {!isMobile && visibleTargetIds.length > 0 && (
                      <button
                        type="button"
                        className="select-all-btn"
                        onClick={() => toggleGroup(visibleTargetIds)}
                      >
                        {allVisibleSelected ? 'Deselect All' : 'Select All'}
                      </button>
                    )}
                    {targetUserIds.length > 0 && (
                      <button
                        type="button"
                        className="select-all-btn sync-clear-btn"
                        onClick={() => setTargetUserIds([])}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                )}
              </div>

              {!sourceUserId ? (
                <div className="form-input-container">
                  <div className="sync-empty-hint">
                    Please select a source user first.
                  </div>
                </div>
              ) : isMobile ? (
                <div className="form-input-container">
                  <BaseDropdown
                    id="target-users-select"
                    value={targetUserIds}
                    onChange={setTargetUserIds}
                    options={targetOptions}
                    placeholder="Select target users by job role..."
                    searchPlaceholder="Filter by name, email, or job role..."
                    mode="multi"
                    searchable={true}
                    fuzzySearch={true}
                    searchKeys={ROLE_SEARCH_KEYS}
                    groupBy="jobRole"
                    selectAll={true}
                    clearable={true}
                    displayMode="pills"
                    closeOnSelectMobile={false}
                  />
                </div>
              ) : (
                <div className="sync-target-directory">
                  {selectedTargetOptions.length > 0 && (
                    <div className="sync-selected-pills" aria-label="Selected target users">
                      {selectedTargetOptions.map((opt) => (
                        <span key={opt.value} className="bd-pill sync-selected-pill">
                          {opt.label}
                          <button
                            type="button"
                            className="bd-pill-remove"
                            onClick={() => toggleTarget(opt.value)}
                            aria-label={`Remove ${opt.label}`}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="sync-target-search-bar">
                    <input
                      type="text"
                      value={targetSearch}
                      onChange={(e) => setTargetSearch(e.target.value)}
                      placeholder="Filter targets by name, email, or job role..."
                      aria-label="Filter target users"
                    />
                    {targetSearch && (
                      <button
                        type="button"
                        className="sync-search-clear"
                        onClick={() => setTargetSearch('')}
                        aria-label="Clear target filter"
                      >
                        ×
                      </button>
                    )}
                  </div>

                  <div className="sync-target-list" role="listbox" aria-multiselectable="true">
                    {filteredTargetGroups.length === 0 ? (
                      <div className="sync-empty-hint sync-empty-hint--padded">
                        No users match &ldquo;{targetSearch}&rdquo;.
                      </div>
                    ) : (
                      filteredTargetGroups.map(([roleName, items]) => {
                        const groupIds = items.map((i) => i.value);
                        const selectedInGroup = groupIds.filter((id) => targetUserIds.includes(id)).length;
                        const allInGroupSelected = selectedInGroup === groupIds.length;

                        return (
                          <div key={roleName} className="sync-role-section">
                            <div className="sync-role-header">
                              <span className="sync-role-title">
                                {roleName}
                                <span className="sync-role-count">
                                  {selectedInGroup > 0
                                    ? `${selectedInGroup}/${items.length}`
                                    : items.length}
                                </span>
                              </span>
                              <button
                                type="button"
                                className="bd-group-select-btn"
                                onClick={() => toggleGroup(groupIds)}
                              >
                                {allInGroupSelected ? 'Clear Role' : 'Select Role'}
                              </button>
                            </div>
                            <div className="sync-role-grid">
                              {items.map((opt) => {
                                const isSelected = targetUserIds.includes(opt.value);
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    role="option"
                                    aria-selected={isSelected}
                                    className={`sync-target-item ${isSelected ? 'selected' : ''}`}
                                    onClick={() => toggleTarget(opt.value)}
                                  >
                                    <span className="custom-dropdown-checkbox">
                                      {isSelected ? '✓' : ''}
                                    </span>
                                    <span className="sync-target-item-text">
                                      <span className="sync-target-name">{opt.label}</span>
                                      {opt.sublabel && (
                                        <span className="sync-target-sublabel">{opt.sublabel}</span>
                                      )}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              <p className="sync-help-text warning-text">
                Warning: Selected users will have their current permissions completely wiped and replaced.
              </p>
            </div>
          </div>

          <div className="modal-footer sticky">
            <button type="button" className="halo-button cancel-btn" onClick={onClose} disabled={loading}>
              Cancel
            </button>
            <button
              type="submit"
              className={`halo-button save-btn ${(!sourceUserId || targetUserIds.length === 0) ? 'disabled' : ''}`}
              disabled={loading || !sourceUserId || targetUserIds.length === 0}
            >
              {loading ? 'Syncing...' : `Sync to ${targetUserIds.length} User(s)`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default PermissionSyncModal;
