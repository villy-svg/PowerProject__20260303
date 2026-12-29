import React from 'react';
import { ROLE_SCOPES, ROLE_LEVELS } from '../../constants/roles';
import { VERTICAL_LIST, isVerticalForceLocked } from '../../constants/verticals';
import { VERTICAL_FEATURES } from '../../constants/verticalFeatures';
import { MASTER_ROLE_ACCESS, normalizeContextName } from '../../constants/rbacCatalog';
import { LEVEL_RANKS } from './useUserManagement';
import { IconX } from '../ui/Icons';
import RoleTooltip from '../ui/RoleTooltip';
import BaseDropdown from '../ui/BaseDropdown';
import { useLayoutShell } from '../../app/shells/useLayoutShell';

/**
 * UserEditorModal Component
 * The "Force Field" configurator for user permissions.
 * Includes hierarchical capping logic to ensure feature-level ranks don't exceed parent ranks.
 */
const UserEditorModal = (props) => {
  const {
    user,
    users,
    loadPresetPermissions,
    roleScope,
    setRoleScope,
    roleLevel,
    onLevelChange,
    verticalPermissions,
    onVerticalLevelChange,
    onFeatureLevelChange,
    expandedVertical,
    setExpandedVertical,
    onClose,
    onSave,
    loading,
    currentUserId,
    activeMasterAdminCount = Infinity,
  } = props;

  const { shellType } = useLayoutShell();
  const isMobile = shellType === 'mobile';

  // On mobile, show single-letter abbreviations (N/V/C/E/A) to prevent horizontal overflow
  const formatLevelLabel = (lvl) => {
    if (!isMobile) return lvl.toUpperCase();
    return lvl.charAt(0).toUpperCase();
  };

  if (!user) return null;

  const masterMeta = roleScope === 'master'
    ? (MASTER_ROLE_ACCESS[roleLevel] || MASTER_ROLE_ACCESS.viewer)
    : null;

  const isSelfMasterAdmin = Boolean(
    currentUserId && user.id === currentUserId && user.role_id === 'master_admin'
  );
  const isLastMasterAdmin =
    user.role_id === 'master_admin' && user.is_active !== false && activeMasterAdminCount <= 1;
  const wouldDemoteProtectedMaster =
    (isSelfMasterAdmin || isLastMasterAdmin) && (roleScope !== 'master' || roleLevel !== 'admin');
  const demotionBlockReason = isSelfMasterAdmin
    ? 'Protected: Master Admins cannot demote their own account.'
    : isLastMasterAdmin
      ? 'Protected: Cannot demote the last active Master Admin account.'
      : null;

  return (
    <div className="sys-modal-overlay">
      <div className="sys-modal-card edit-modal user-role-modal">
        <header className="modal-header">
          <div className="modal-title-group">
            <h3>Configure Access: {user.name}</h3>
            <span className="modal-subtitle">{user.email}</span>
          </div>
          <button className="close-modal" onClick={onClose}>
            <IconX size={20} />
          </button>
        </header>
        
        <form className="sys-scroll-region" onSubmit={onSave}>
          <div className="preset-selector-section">
            <div className="form-group preset-selector-group">
              <label className="section-label preset-selector-label">Load from Preset Profile (Optional)</label>
              {users && users.length > 0 ? (
                <div className="form-input-container">
                  <BaseDropdown
                    className="master-dropdown"
                    options={users.map(u => ({ value: u.id, label: u.name }))}
                    value=""
                    placeholder="Select a preset to clone its permissions..."
                    onChange={(val) => {
                      if (val) loadPresetPermissions(val);
                    }}
                    searchable={true}
                  />
                </div>
              ) : (
                <span className="preset-selector-empty">No preset profiles exist yet. Create one from the Users/Presets toggle.</span>
              )}
            </div>
          </div>

          <div className="role-config-grid">
            {/* 1. Scope Selection */}
            <div className="form-section">
              <label className="section-label">1. Select Access Scope</label>
              <div className="config-options">
                {ROLE_SCOPES.map(scope => (
                  <RoleTooltip
                    key={scope.id}
                    tooltipType="scope"
                    level={scope.id}
                    fullWidth={true}
                  >
                    <div
                      className={`config-card ${roleScope === scope.id ? 'active' : ''}`}
                      onClick={() => setRoleScope(scope.id)}
                    >
                      <div className="radio-circle"></div>
                      <div className="config-info">
                        <span className="config-name">{scope.label}</span>
                        <span className="config-desc">{scope.description}</span>
                      </div>
                    </div>
                  </RoleTooltip>
                ))}
              </div>
            </div>

            {/* 2. Capability Level Selection */}
            <div className="form-section">
              <label className="section-label">2. Select Capability Level</label>
              <div className="config-options">
                {ROLE_LEVELS.map(level => (
                  <RoleTooltip
                    key={level.id}
                    tooltipType={roleScope === 'master' ? 'master' : 'level'}
                    level={level.id}
                    fullWidth={true}
                  >
                    <div
                      className={`config-card ${roleLevel === level.id ? 'active' : ''}`}
                      onClick={() => onLevelChange(level.id)}
                    >
                      <div className="radio-circle"></div>
                      <div className="config-info">
                        <span className="config-name">{level.label}</span>
                        <span className="config-desc">{level.description}</span>
                      </div>
                    </div>
                  </RoleTooltip>
                ))}
              </div>
            </div>
          </div>

          {/* 3. Granular Vertical Permissions (Only for Vertical Scope) */}
          {roleScope === 'vertical' && (
            <div className="form-section vertical-assignment-section">
              <label className="section-label">3. Configure Vertical Access Levels</label>
              <div className="vertical-permission-list">
                {VERTICAL_LIST.filter(v => !v.locked && !isVerticalForceLocked(v.id)).map(v => {
                  const vData = verticalPermissions[v.id];
                  const normalizedVLevel = typeof vData === 'object' ? vData.level : (vData || 'none');
                  const visibleFeatures = (VERTICAL_FEATURES[v.id] || []).filter(f => !f.locked);
                  
                  return (
                    <div key={v.id} className="vertical-perm-item-wrapper">
                      <div className="vertical-perm-item">
                        <div className="left-side-controls">
                          {visibleFeatures.length > 0 && normalizedVLevel !== 'none' && (
                            <button
                               type="button"
                               className={`features-toggle-btn ${expandedVertical === v.id ? 'active' : ''}`}
                               onClick={() => setExpandedVertical(expandedVertical === v.id ? null : v.id)}
                            >
                              <span className={`chevron ${expandedVertical === v.id ? 'up' : 'down'}`}></span>
                            </button>
                          )}
                          <span className="v-name">{normalizeContextName(v.label)}</span>
                        </div>
                        
                        <div className="v-level-selector">
                          {['none', 'viewer', 'contributor', 'editor', 'admin'].map(lvl => {
                            const maxRank = LEVEL_RANKS[roleLevel] || 1;
                            const isTooHigh = LEVEL_RANKS[lvl] > maxRank;

                            return (
                              <RoleTooltip
                                key={lvl}
                                level={lvl}
                                contextName={normalizeContextName(v.label)}
                                isFeature={false}
                              >
                                <button
                                  type="button"
                                  className={`v-lvl-btn ${normalizedVLevel === lvl ? 'active' : ''} lvl-${lvl}`}
                                  onClick={() => !isTooHigh && onVerticalLevelChange(v.id, lvl)}
                                  disabled={isTooHigh}
                                  title={isTooHigh ? `Locked by max capability level (${roleLevel.toUpperCase()})` : ''}
                                >
                                  {formatLevelLabel(lvl)}
                                </button>
                              </RoleTooltip>
                            );
                          })}
                        </div>
                      </div>

                        {expandedVertical === v.id && visibleFeatures.length > 0 && (
                        <div className="features-dropdown">
                          <p className="features-header">Configure feature-specific levels for {normalizeContextName(v.label)}:</p>
                          <div className="features-level-list">
                            {visibleFeatures.map(feature => {
                              // fLevelRaw is the explicit DB row value (undefined = no override)
                              const fLevelRaw = verticalPermissions[v.id]?.features?.[feature.id];
                              // Displayed level: explicit override if set, else fall back to vertical level
                              const fLevel = fLevelRaw || normalizedVLevel;
                              // hasOverride: there is a real feature_access row for this feature
                              const hasOverride = fLevelRaw !== undefined && fLevelRaw !== null;
                              return (
                                <div key={feature.id} className={`feature-level-row${hasOverride ? ' feature-level-row--overridden' : ''}`}>
                                  <div className="feature-label-group">
                                    <span className="feature-label">{feature.label}</span>
                                    {hasOverride && (
                                      <span className="feature-override-tag" title="Explicitly set — not inherited from vertical">override</span>
                                    )}
                                  </div>
                                  <div className="v-level-selector mini">
                                    {['none', 'viewer', 'contributor', 'editor', 'admin'].map(lvl => {
                                      const globalMaxRank = LEVEL_RANKS[roleLevel] || 1;
                                      const verticalMaxRank = LEVEL_RANKS[normalizedVLevel] || 1;
                                      const isTooHigh = LEVEL_RANKS[lvl] > Math.min(globalMaxRank, verticalMaxRank);
                                      
                                      return (
                                        <RoleTooltip
                                          key={lvl}
                                          level={lvl}
                                          contextName={feature.label}
                                          isFeature={true}
                                        >
                                          <button
                                            type="button"
                                            className={`v-lvl-btn ${fLevel === lvl && hasOverride ? 'active' : ''} lvl-${lvl}`}
                                            onClick={() => !isTooHigh && onFeatureLevelChange(v.id, feature.id, lvl)}
                                            disabled={isTooHigh}
                                            title={isTooHigh ? `Locked by vertical access level (${normalizedVLevel.toUpperCase()})` : ''}
                                          >
                                            {lvl.charAt(0).toUpperCase()}
                                          </button>
                                        </RoleTooltip>
                                      );
                                    })}
                                    {/* I (Inherit) button to clear explicit overrides */}
                                    <RoleTooltip
                                      level="inherit"
                                      contextName={feature.label}
                                      isFeature={true}
                                    >
                                      <button
                                        type="button"
                                        className={`v-lvl-btn lvl-inherit ${!hasOverride ? 'active' : ''}`}
                                        onClick={() => onFeatureLevelChange(v.id, feature.id, undefined)}
                                        title={`Inherit from vertical${normalizedVLevel ? `: ${normalizedVLevel}` : ''}`}
                                      >
                                        I
                                      </button>
                                    </RoleTooltip>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {Object.values(verticalPermissions).every(data => (typeof data === 'object' ? data.level : data) === 'none') && (
                <p className="selection-warning">⚠️ No access granted to any vertical.</p>
              )}
            </div>
          )}

          {masterMeta && (
            <div className="master-scope-notice">
              <p className="master-scope-notice__headline">
                ✨ <strong>{masterMeta.headline}</strong>
              </p>
              <p className="master-scope-notice__summary">{masterMeta.summary}</p>
              {masterMeta.can?.length > 0 && (
                <ul className="role-tooltip-list role-tooltip-list--can">
                  {masterMeta.can.map((item, idx) => (
                    <li key={idx}>
                      <span className="perm-icon perm-icon--yes">✓</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              )}
              {masterMeta.cannot?.length > 0 && (
                <ul className="role-tooltip-list role-tooltip-list--cannot">
                  {masterMeta.cannot.map((item, idx) => (
                    <li key={idx}>
                      <span className="perm-icon perm-icon--no">✕</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {wouldDemoteProtectedMaster && demotionBlockReason && (
            <p className="selection-warning">⚠️ {demotionBlockReason}</p>
          )}

          <div className="sys-modal-footer">
            <button type="button" className="sys-btn-ghost sys-footer-cancel" onClick={onClose}>Cancel</button>
            <button
              type="submit"
              className="halo-button"
              disabled={loading || wouldDemoteProtectedMaster}
              title={wouldDemoteProtectedMaster ? demotionBlockReason : ''}
            >
              {loading ? 'Saving...' : 'Sync & Harden Permissions'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default UserEditorModal;
