import React, { useState, useEffect } from 'react';
import { supabase } from '../../services/core/supabaseClient';
import {
  DEFAULT_STARTUP_TUTORIALS_CONFIG,
  fetchStartupTutorialsConfig,
  updateStartupTutorialsConfig,
} from '../../services/core/systemSettingsService';
import ConfigBottomNav from '../layout/ConfigBottomNav';
import { useIsMobile } from '../../hooks/useIsMobile';
import './Configuration.css';

const Configuration = ({ tasks, setTasks, user = {}, permissions = {}, setActiveVertical, onShowBottomNav, verticals = {}, verticalList = [] }) => {
  const { isMobile } = useIsMobile();
  const [viewMode, setViewMode] = useState(() => localStorage.getItem('config_view_mode') || 'grid');
  const actualViewMode = isMobile ? 'grid' : viewMode;
  const [testRunning, setTestRunning] = useState(false);
  const [startupTutorialsConfig, setStartupTutorialsConfig] = useState(DEFAULT_STARTUP_TUTORIALS_CONFIG);
  const [startupTutorialsLoading, setStartupTutorialsLoading] = useState(false);
  const [startupTutorialsSaving, setStartupTutorialsSaving] = useState(false);
  
  // Determine first available configuration section based on permissions, assignment, and lock state
  const getFirstAvailableSection = () => {
    if (!permissions || !permissions.scope) return 'hubs';
    const hasHubs = !verticals.CHARGING_HUBS?.locked && (permissions.scope === 'global' || user.assignedVerticals?.includes(verticals.CHARGING_HUBS?.id));
    if (hasHubs) return 'hubs';
    const hasTeam = !verticals.EMPLOYEES?.locked && (permissions.scope === 'global' || user.assignedVerticals?.includes(verticals.EMPLOYEES?.id));
    if (hasTeam) return 'team';
    const hasBilling = !verticals.BILLING?.locked && (permissions.scope === 'global' || user.assignedVerticals?.includes(verticals.BILLING?.id));
    if (hasBilling) return 'partners';
    const hasClients = !verticals.CLIENTS?.locked && (permissions.scope === 'global' || user.assignedVerticals?.includes(verticals.CLIENTS?.id));
    if (hasClients) return 'clients';
    return 'general';
  };

  const [activeSection, setActiveSection] = useState(() => getFirstAvailableSection());
  
  const canManageSystem = permissions.canManageRoles;
  const canClearAll = permissions.canDelete && permissions.scope === 'global';

  // Keep activeSection in sync with permission changes
  useEffect(() => {
    setActiveSection(getFirstAvailableSection());
  }, [permissions.scope, user.assignedVerticals, verticals]);

  // Load global startup tutorial toggles for Master Admin
  useEffect(() => {
    if (user?.roleId !== 'master_admin') return;
    let cancelled = false;
    const loadStartupConfig = async () => {
      setStartupTutorialsLoading(true);
      const config = await fetchStartupTutorialsConfig();
      if (!cancelled) {
        setStartupTutorialsConfig(config);
        setStartupTutorialsLoading(false);
      }
    };
    loadStartupConfig();
    return () => { cancelled = true; };
  }, [user?.roleId]);

  // Option A (mutually exclusive): enabling one startup tutorial mode turns the other off
  const handleToggleStartupTutorialMode = async (field, nextValue) => {
    if (user?.roleId !== 'master_admin' || startupTutorialsSaving) return;

    const prevConfig = startupTutorialsConfig;
    const nextConfig = field === 'compulsory_show'
      ? {
          ...prevConfig,
          compulsory_show: nextValue,
          skippable_show: nextValue ? false : prevConfig.skippable_show,
        }
      : {
          ...prevConfig,
          compulsory_show: nextValue ? false : prevConfig.compulsory_show,
          skippable_show: nextValue,
        };

    if (
      nextConfig.compulsory_show === prevConfig.compulsory_show &&
      nextConfig.skippable_show === prevConfig.skippable_show
    ) {
      return;
    }

    setStartupTutorialsConfig(nextConfig);
    setStartupTutorialsSaving(true);
    try {
      const saved = await updateStartupTutorialsConfig(nextConfig, user?.id);
      setStartupTutorialsConfig(saved);
    } catch (err) {
      console.error('[Configuration] Failed to update startup tutorial setting:', err);
      setStartupTutorialsConfig(prevConfig);
      alert(`Failed to save startup tutorial setting: ${err.message || err}`);
    } finally {
      setStartupTutorialsSaving(false);
    }
  };

  const toggleViewMode = (mode) => {
    setViewMode(mode);
    localStorage.setItem('config_view_mode', mode);
  };

  const handleTestRun = async () => {
    if (user?.roleId !== 'master_admin') {
      alert("Unauthorized: Only Master Admins can execute test runs.");
      return;
    }

    const confirmed = window.confirm("Dev Tool: Run script to strip 'ALL : ' prefixes from all tasks in the database?");
    if (!confirmed) return;

    setTestRunning(true);
    try {
      // Fetch all tasks where text starts with 'ALL : ' or 'ALL:' (case-insensitive)
      const { data: matchedTasks, error: fetchError } = await supabase
        .from('tasks')
        .select('id, text')
        .or('text.ilike.all : %,text.ilike.all:%');

      if (fetchError) throw fetchError;

      if (!matchedTasks || matchedTasks.length === 0) {
        alert("No tasks found starting with 'ALL : ' or 'ALL:' prefix in the database.");
        return;
      }

      // Loop over matched tasks, strip the prefix, and perform individual updates
      let successCount = 0;
      const updatePromises = matchedTasks.map(async (task) => {
        if (!task.text) return;
        const cleanText = task.text.replace(/^[aA][lL][lL]\s*:\s*/, '');
        const { error: updateError } = await supabase
          .from('tasks')
          .update({ text: cleanText })
          .eq('id', task.id);
        
        if (!updateError) successCount++;
      });

      await Promise.all(updatePromises);

      // Update the local state so the UI reflects changes immediately
      setTasks(prev => prev.map(t => {
        if (t.text && t.text.toLowerCase().replace(/^[aA][lL][lL]\s*:\s*/, '') !== t.text.toLowerCase()) {
          return { ...t, text: t.text.replace(/^[aA][lL][lL]\s*:\s*/, '') };
        }
        return t;
      }));

      alert(`Success! Removed 'ALL' prefix from ${successCount} tasks in the database.`);
    } catch (err) {
      console.error('Test run execution failed:', err);
      alert(`Execution failed: ${err.message || err}`);
    } finally {
      setTestRunning(false);
    }
  };

  const handleClearAllTasks = async () => {
    if (!canClearAll) return;
    const confirmed = window.confirm("CRITICAL: Delete ALL tasks across ALL verticals?");
    if (confirmed) {
      try {
        const { error } = await supabase.from('tasks').delete().neq('id', '00000000-0000-0000-0000-000000000000'); 
        if (error) throw error;
        setTasks([]);
        alert("Cloud database cleared.");
      } catch (err) {
        alert("Failed to clear cloud data.");
      }
    }
  };

  // Define config items for each vertical
  const verticalConfigs = {
    [verticals.CHARGING_HUBS?.id]: [
      {
        id: 'manage_hubs',
        title: 'Hub Administration',
        desc: 'Add, edit or remove global charging hub locations.',
        icon: '',
        action: () => setActiveVertical('hub_management'),
        adminOnly: true,
        buttonLabel: 'Manage Hubs'
      },
      {
        id: 'manage_functions',
        title: 'Hub Function Management',
        desc: 'Define functional categories like Maintenance, Cleaning, and Inspection.',
        icon: '',
        action: () => setActiveVertical('hub_function_management'),
        adminOnly: true,
        buttonLabel: 'Manage Functions'
      },
      {
        id: 'cleaning_qr_generator',
        title: 'Cleaning QR Generator',
        desc: 'Generate public-facing QR codes for users to submit cleaning requests.',
        icon: '',
        action: () => setActiveVertical('cleaning_qr_generator'),
        adminOnly: true,
        buttonLabel: 'QR Generator'
      }
    ],
    // Placeholders for other verticals
    [verticals.CLIENTS?.id]: [
      {
        id: 'manage_client_categories',
        title: 'Client Category Management',
        desc: 'Define and manage client categories (Vehicle types, Operations, etc.)',
        icon: '',
        action: () => setActiveVertical('client_category_management'),
        adminOnly: true,
        buttonLabel: 'Manage Categories'
      },
      {
        id: 'manage_service_categories',
        title: 'Client Service Management',
        desc: 'Define and manage service categories (Maintenance, AMC, etc.)',
        icon: '',
        action: () => setActiveVertical('client_service_management'),
        adminOnly: true,
        buttonLabel: 'Manage Services'
      },
      {
        id: 'manage_billing_models',
        title: 'Billing Models Management',
        desc: 'Define global billing models for client contracts.',
        icon: '',
        action: () => setActiveVertical('client_billing_model_management'),
        adminOnly: true,
        buttonLabel: 'Manage Models'
      }
    ],
    [verticals.EMPLOYEES?.id]: [
      {
        id: 'manage_departments',
        title: 'Department Management',
        desc: 'Define and manage organization departments.',
        icon: '',
        action: () => setActiveVertical('department_management'),
        adminOnly: true,
        buttonLabel: 'Manage Departments'
      },
      {
        id: 'manage_employee_roles',
        title: 'Role Management',
        desc: 'Define functional roles within the employee manager.',
        icon: '',
        action: () => setActiveVertical('employee_role_management'),
        adminOnly: true,
        buttonLabel: 'Manage Roles'
      },
      {
        id: 'manage_rules',
        title: 'Rule Management',
        desc: 'Create and manage employee rules, regulations, categories, and sub-categories.',
        icon: '',
        action: () => setActiveVertical('rule_management'),
        adminOnly: true,
        buttonLabel: 'Manage Rules'
      }
    ],
    [verticals.BILLING?.id || 'BILLING']: [
      {
        id: 'manage_billing_partners',
        title: 'Partner & Account Directory',
        desc: 'Manage clients, vendors, and dual-relationship partners with WhatsApp search tags for Billing & Meter Readings.',
        icon: '',
        action: () => setActiveVertical('billing_partner_management'),
        adminOnly: true,
        buttonLabel: 'Manage Partners'
      }
    ],
    [verticals.PARTNERS?.id]: [],
    [verticals.VENDORS?.id]: []
  };

  return (
    <div className={`configuration-view ${actualViewMode}-view`}>
      <div className="config-inner-wrap">
        <header className="config-header">
          <div className="header-text">
            <h2>System Configuration</h2>
            <p>Manage groupings and global application settings.</p>
          </div>
          {!isMobile && (
            <div className="view-mode-toggle">
              <button 
                className={`view-toggle-btn ${viewMode === 'grid' ? 'active' : ''}`} 
                onClick={() => toggleViewMode('grid')}
                title="Grid View"
              >
                Grid
              </button>
              <button 
                className={`view-toggle-btn ${viewMode === 'horizontal' ? 'active' : ''}`} 
                onClick={() => toggleViewMode('horizontal')}
                title="List View"
              >
                List
              </button>
            </div>
          )}
        </header>

        <div className="config-content">
          {/* Render Sections by Vertical Order */}
          {verticalList.map(vertical => {
            const items = verticalConfigs[vertical.id] || [];
            if (items.length === 0) return null;

            // Hide configuration tiles for locked verticals
            if (vertical.locked) return null;

            // Filter items based on whether user has access to this specific vertical (if scope is assigned)
            const hasVerticalAccess = permissions.scope === 'global' || user.assignedVerticals?.includes(vertical.id);
            if (!hasVerticalAccess) return null;

            let sectionId = '';
            let groupSectionKey = '';
            let sectionLabel = vertical.label;
            if (vertical.id === verticals.CHARGING_HUBS?.id) {
              sectionId = 'config-section-hubs';
              groupSectionKey = 'hubs';
            } else if (vertical.id === verticals.EMPLOYEES?.id) {
              sectionId = 'config-section-team';
              groupSectionKey = 'team';
            } else if (vertical.id === verticals.BILLING?.id) {
              sectionId = 'config-section-partners';
              groupSectionKey = 'partners';
              sectionLabel = 'Partners';
            } else if (vertical.id === verticals.CLIENTS?.id) {
              sectionId = 'config-section-clients';
              groupSectionKey = 'clients';
            }

            // On mobile, only render the active sub-page section
            if (isMobile && activeSection !== groupSectionKey) return null;

            return (
              <div key={vertical.id} id={sectionId} className="config-group">
                <h3 className="group-label">{sectionLabel}</h3>
                <div className="config-items-container">
                  {items.map(item => {
                    // Vertical admin sections are visible to anyone with canAccessConfig and vertical access
                    if (item.adminOnly && !permissions.canAccessConfig) return null;
                    
                    return (
                      <div key={item.id} className="config-tile" onClick={item.action}>
                        {item.icon && <div className="tile-icon">{item.icon}</div>}
                        <div className="tile-info">
                          <h4>{item.title}</h4>
                          <p>{item.desc}</p>
                          {item.buttonLabel && (
                            <button className="halo-button u-mt-16 u-w-full">
                              {item.buttonLabel}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Global Settings (Accessible to all) */}
          {(!isMobile || activeSection === 'general') && (
            <div id="config-section-general" className="config-group">
              <h3 className="group-label">General Settings</h3>
              <div className="config-items-container">
                <div className="config-tile non-clickable">
                  <div className="tile-info">
                    <h4>Display Preferences</h4>
                    <p>
                      {isMobile
                        ? 'Theme and appearance settings are managed via the navigation menu drawer.'
                        : 'Theme and UI scaling are managed via the header.'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Master Admin Controls at the Bottom */}
          {canManageSystem && (!isMobile || activeSection === 'general') && (
            <div className="config-group master-controls">
              <h3 className="group-label master-label">🔒 Master Admin Controls</h3>
              <div className="config-items-container">
                <div className="config-tile" onClick={() => setActiveVertical('user_management')}>
                  <div className="tile-info">
                    <h4>User Management</h4>
                    <p>Assign roles and vertical access to specific team members.</p>
                    <button className="halo-button u-mt-16 u-w-full">
                      Manage Team
                    </button>
                  </div>
                </div>
                <div className="config-tile" onClick={() => setActiveVertical('role_management')}>
                  <div className="tile-info">
                    <h4>Access Control Matrix</h4>
                    <p>Define permissions for all roles globally.</p>
                    <button className="halo-button u-mt-16 u-w-full">
                      Manage Role Permissions
                    </button>
                  </div>
                </div>
                {user?.roleId === 'master_admin' && (
                  <div className="config-tile non-clickable">
                    <div className="tile-info">
                      <h4>Startup Tutorials</h4>
                      <p>Control whether startup tutorials auto-play as compulsory, skippable, or off for users.</p>
                      <div className="config-toggle-list">
                        <div className="config-toggle-row">
                          <span className="config-toggle-label">Compulsory Show</span>
                          <div className="board-view-toggle" role="group" aria-label="Compulsory Show">
                            <button
                              type="button"
                              className={`view-toggle-btn ${startupTutorialsConfig.compulsory_show ? 'active' : ''}`}
                              aria-pressed={startupTutorialsConfig.compulsory_show}
                              disabled={startupTutorialsLoading || startupTutorialsSaving}
                              onClick={() => handleToggleStartupTutorialMode('compulsory_show', true)}
                            >
                              On
                            </button>
                            <button
                              type="button"
                              className={`view-toggle-btn ${!startupTutorialsConfig.compulsory_show ? 'active' : ''}`}
                              aria-pressed={!startupTutorialsConfig.compulsory_show}
                              disabled={startupTutorialsLoading || startupTutorialsSaving}
                              onClick={() => handleToggleStartupTutorialMode('compulsory_show', false)}
                            >
                              Off
                            </button>
                          </div>
                        </div>
                        <div className="config-toggle-row">
                          <span className="config-toggle-label">Skippable Show</span>
                          <div className="board-view-toggle" role="group" aria-label="Skippable Show">
                            <button
                              type="button"
                              className={`view-toggle-btn ${startupTutorialsConfig.skippable_show ? 'active' : ''}`}
                              aria-pressed={startupTutorialsConfig.skippable_show}
                              disabled={startupTutorialsLoading || startupTutorialsSaving}
                              onClick={() => handleToggleStartupTutorialMode('skippable_show', true)}
                            >
                              On
                            </button>
                            <button
                              type="button"
                              className={`view-toggle-btn ${!startupTutorialsConfig.skippable_show ? 'active' : ''}`}
                              aria-pressed={!startupTutorialsConfig.skippable_show}
                              disabled={startupTutorialsLoading || startupTutorialsSaving}
                              onClick={() => handleToggleStartupTutorialMode('skippable_show', false)}
                            >
                              Off
                            </button>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="halo-button u-mt-16 u-w-full"
                        onClick={() => setActiveVertical('tutorial')}
                      >
                        Configure Per Tutorial
                      </button>
                    </div>
                  </div>
                )}
                {user?.roleId === 'master_admin' && (
                  <div className="config-tile" onClick={handleTestRun}>
                    <div className="tile-info">
                      <h4>🛠️ Dev: Test Run</h4>
                      <p>Execute custom one-time database scripts (Master Admin only).</p>
                      <button className="halo-button u-mt-16 u-w-full" disabled={testRunning}>
                        {testRunning ? 'Running Script...' : 'Execute Test Run'}
                      </button>
                    </div>
                  </div>
                )}
                {canClearAll && (
                  <div className="config-tile destructive" onClick={handleClearAllTasks}>
                    <div className="tile-info">
                      <h4>Factory Reset Tasks</h4>
                      <p>Wipe all task data across all verticals. (Caution!)</p>
                      <button className="halo-button destructive-action-btn u-mt-16 u-w-full">
                        Reset All Tasks
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      <ConfigBottomNav 
        activeSection={activeSection} 
        setActiveSection={setActiveSection}
        permissions={permissions}
        user={user}
        verticals={verticals}
      />
    </div>
  );
};

export default Configuration;
