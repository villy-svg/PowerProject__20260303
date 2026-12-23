// @prod-critical
import { useMemo } from 'react';
import { getPermissionsForLevel, getMinLevel } from '../constants/roles';
 import { hierarchyService } from '../services/rules/hierarchyService';

/**
 * useRBAC Hook
 * Computes the effective permission set for the current user and active vertical.
 * Extracted from App.jsx to keep all security/access-control logic in one place.
 *
 * @param {Object|null} user         - The normalized user object from profileService.
 * @param {string|null} activeVertical - The currently selected vertical key.
 * @returns {Object} permissions     - Flat permissions object passed to all components.
 */
export const useRBAC = (user, activeVertical, verticals = {}) => {
  const permissions = useMemo(() => {
    // Not yet loaded
    if (!user) return { scope: 'loading' };

    const roleId = user.roleId;
    const isMasterScope = roleId?.startsWith('master_');
    const baseCaps = user.baseCapabilities || {};
    const canViewKanbanHierarchy = hierarchyService.canViewKanbanHierarchy(user);

    // -----------------------------------------------------------------------
    // Master Scope: global access, all features visible
    // -----------------------------------------------------------------------
    if (isMasterScope) {
      const masterPerms = {
        ...baseCaps,
        scope: 'global',
        roleId,
        level: roleId.replace('master_', ''),
        canManageRoles: roleId === 'master_admin',
        canAccessClients: true,
        canAccessClientTasks: true,
        canAccessLeadsFunnel: true,
        canAccessEmployees: true,
        canAccessEmployeeTasks: true,
        canAccessHubTasks: true,
        canAccessDailyHubTasks: true,
        canAccessDailyTaskTemplates: true,
        canAccessEscalationTasks: true,
        canViewKanbanHierarchy,
        canAccessEmployeeAttendanceBoard: true,
        canAccessEmployeeRulesBoard: true,
        canAccessAttendanceSelfService: true,
        canAccessLeaveWallet: true,
        canAccessMeterReadings: true,
        canAccessMeterSetup: true,
        canAccessZohoInvoicing: true,
        canAccessConfig: !!baseCaps.canAccessConfig,
        canSkipTutorial: !!baseCaps.canCreate,
      };

      // Ensure feature-specific CRUD flags match global CRUD flags for master roles
      const features = [
        'Clients', 'ClientTasks', 'LeadsFunnel', 
        'Employees', 'EmployeeTasks', 'HubTasks', 'DailyHubTasks', 'DailyTaskTemplates',
        'DataSheetBoard', 'ModelVerificationBoard', 'EmployeeAttendanceBoard',
        'EmployeeRulesBoard', 'AttendanceSelfService', 'EscalationTasks', 'LeaveWallet',
        'MeterReadings', 'MeterSetup', 'ZohoInvoicing'
      ];

      features.forEach(feat => {
        masterPerms[`canCreate${feat}`] = !!baseCaps.canCreate;
        masterPerms[`canRead${feat}`]   = !!baseCaps.canRead;
        masterPerms[`canUpdate${feat}`] = !!baseCaps.canUpdate;
        masterPerms[`canDelete${feat}`] = !!baseCaps.canDelete;
      });

      return masterPerms;
    }

    // -----------------------------------------------------------------------
    // Vertical Scope: derive permissions from vertical + feature assignments
    // -----------------------------------------------------------------------
    const current = activeVertical || 'home';

    // Normalize sub-views back to their root vertical ID
    const rootVerticalId = 
      (current === verticals.CHARGING_HUBS?.id || current === 'hub_tasks' || current === 'daily_hub_tasks' || current === 'daily_task_templates' || current === 'escalation_tasks') ? verticals.CHARGING_HUBS?.id :
      (current === verticals.CLIENTS?.id || current === 'client_tasks' || current === 'leads_funnel') ? verticals.CLIENTS?.id :
      (current === verticals.EMPLOYEES?.id || current === 'employee_tasks' || current === 'employee_rules_board' || current === 'employee_attendance_board' || current === 'attendance_self_service' || current === 'leave_wallet') ? verticals.EMPLOYEES?.id :
      (current === verticals.BILLING?.id || current === 'meter_readings' || current === 'meter_setup' || current === 'zoho_invoicing' || current === 'billing_partner_management') ? (verticals.BILLING?.id || 'BILLING') :
      (current === verticals.DATA_MANAGER?.id || current === 'model_verification_board') ? verticals.DATA_MANAGER?.id :
      current.toUpperCase();

    const permData = user.verticalPermissions?.[rootVerticalId];
    const verticalLevel = permData?.level || 'none';
    const featureLevels = permData?.features || {};

    // 1. Determine the active feature name (if any) to set the board's effective base level
    // This allows a "Contributor" on a specific board to be treated as a Contributor globally within that view.
    const isFeatureView = (current.includes('_') && !verticals[current] && current !== verticals.CHARGING_HUBS?.id) || current === 'DATA_MANAGER' || current === 'BILLING' || current === verticals.BILLING?.id;
    let activeFeatureLevel = verticalLevel; // Default to vertical level
    
    if (isFeatureView || current === verticals.CHARGING_HUBS?.id) {
        // Find matching feature key, e.g. "hub_tasks" -> "canAccessHubTasks"
        let featureKey;
        if (current === verticals.CHARGING_HUBS?.id) featureKey = 'canAccessHubTasks'; // Default board for Hubs
        else if (current === 'DATA_MANAGER') featureKey = 'canAccessDataSheetBoard'; // Default board for Data Manager
        else if (current === 'BILLING' || current === verticals.BILLING?.id) {
            // Default board for Billing: use Meter Readings unless explicitly blocked while Meter Setup is granted
            const readingsRaw = featureLevels['canAccessMeterReadings'] ?? verticalLevel;
            const setupRaw = featureLevels['canAccessMeterSetup'] ?? verticalLevel;
            featureKey = (readingsRaw === 'none' && setupRaw !== 'none')
              ? 'canAccessMeterSetup'
              : 'canAccessMeterReadings';
        }
        else {
            const featureName = current.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join('');
            featureKey = `canAccess${featureName}`;
        }
        
        // Scenario 1 & 2: Get specific feature level if it exists, otherwise fallback to vertical level.
        // Use ?? (nullish coalesce) not || so that an explicit 'none' override stored in the DB
        // is respected rather than being treated as falsy and falling back to the vertical level.
        // THEN cap it by the vertical level using getMinLevel (Scenario 2).
        const rawFeatureLevel = featureLevels[featureKey] ?? verticalLevel;
        activeFeatureLevel = getMinLevel(verticalLevel, rawFeatureLevel);
    }
    
    // 3. The base view caps are now derived from the active feature's capped level, not just the vertical
    // This solves Scenario 1 where `editor` on vertical but `contributor` on board allows edits incorrectly.
    const effectiveCaps = getPermissionsForLevel(activeFeatureLevel);

    const hubTasksRawLevel = featureLevels['canAccessHubTasks'];
    const effectiveHubTasksLevel = hubTasksRawLevel !== undefined
      ? getMinLevel(verticalLevel, hubTasksRawLevel)
      : verticalLevel;

    // Build final permissions map, starting with effectiveCaps
    const finalPerms = {
      ...effectiveCaps,
      roleId,
      scope: 'assigned',
      canAccessConfig: verticalLevel === 'admin',
      canViewKanbanHierarchy,
      canAccessEscalationTasks: effectiveHubTasksLevel !== 'none',
      canSkipTutorial: !!effectiveCaps.canCreate,
    };

    // 4. Feature-granular CRUD flags
    // Cap all granular features by the vertical level (Scenario 2 cascade)
    Object.keys(featureLevels).forEach(fId => {
      const dbFeatureLevel = featureLevels[fId];
      // Cascading downgrade: feature cannot exceed vertical level
      const cappedLevel = getMinLevel(verticalLevel, dbFeatureLevel);
      const featureCaps = getPermissionsForLevel(cappedLevel);
      const featureName = fId.replace('canAccess', '');

      // Boolean visibility flag (used by sidebar and sub-feature guards)
      finalPerms[fId] = cappedLevel !== 'none';

      // Granular CRUD — derived from the capped permission level
      finalPerms[`canCreate${featureName}`] = featureCaps.canCreate;
      finalPerms[`canRead${featureName}`]   = featureCaps.canRead;
      finalPerms[`canUpdate${featureName}`] = featureCaps.canUpdate;
      finalPerms[`canDelete${featureName}`] = featureCaps.canDelete;
    });

    // --- ESCALATION BOARD CRUD ALIASING ---
    finalPerms.canCreateEscalationTasks = !!(finalPerms.canCreateHubTasks || finalPerms.canCreate || finalPerms.canAccessEscalationTasks);
    finalPerms.canReadEscalationTasks   = !!(finalPerms.canReadHubTasks   || finalPerms.canRead);
    finalPerms.canUpdateEscalationTasks = !!(finalPerms.canUpdateHubTasks || finalPerms.canUpdate);
    finalPerms.canDeleteEscalationTasks = !!(finalPerms.canDeleteHubTasks || finalPerms.canDelete);

     return finalPerms;
  }, [user, activeVertical, verticals]);

  return permissions;
};
