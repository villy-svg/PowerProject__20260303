// @prod-critical
import { useMemo } from 'react';
import { getPermissionsForLevel, getMinLevel } from '../constants/roles';
import { VERTICAL_FEATURES } from '../constants/verticalFeatures';
import { hierarchyService } from '../services/rules/hierarchyService';

const MASTER_FEATURES = [
  'Clients', 'ClientTasks', 'LeadsFunnel',
  'Employees', 'EmployeeTasks', 'HubTasks', 'DailyHubTasks', 'DailyTaskTemplates',
  'DataSheetBoard', 'ModelVerificationBoard', 'EmployeeAttendanceBoard',
  'EmployeeRulesBoard', 'AttendanceSelfService', 'EscalationTasks', 'LeaveWallet',
  'MeterReadings', 'MeterSetup', 'ZohoInvoicing',
];

const SUB_VIEW_VERTICAL_GROUPS = [
  ['CHARGING_HUBS', ['hub_tasks', 'daily_hub_tasks', 'daily_task_templates', 'escalation_tasks', 'hub_management', 'hub_function_management', 'cleaning_qr_generator']],
  ['CLIENTS', ['client_tasks', 'leads_funnel']],
  ['EMPLOYEES', ['employee_tasks', 'employee_rules_board', 'employee_attendance_board', 'attendance_self_service', 'leave_wallet', 'department_management', 'employee_role_management', 'rule_management']],
  ['BILLING', ['meter_readings', 'meter_setup', 'zoho_invoicing', 'billing_partner_management']],
  ['DATA_MANAGER', ['model_verification_board']],
];

function resolveRootVerticalId(current, verticals) {
  for (const [key, views] of SUB_VIEW_VERTICAL_GROUPS) {
    if (current === verticals[key]?.id || views.includes(current)) {
      return key === 'BILLING' ? (verticals.BILLING?.id || 'BILLING') : verticals[key]?.id;
    }
  }
  return current.toUpperCase();
}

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
      MASTER_FEATURES.forEach((feat) => {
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
    const rootVerticalId = resolveRootVerticalId(current, verticals);

    const permData = user.verticalPermissions?.[rootVerticalId];
    const verticalLevel = permData?.level || 'none';
    const featureLevels = permData?.features || {};

    const hubTasksRawLevel = featureLevels['canAccessHubTasks'];
    const effectiveHubTasksLevel = hubTasksRawLevel !== undefined && hubTasksRawLevel !== null
      ? getMinLevel(verticalLevel, hubTasksRawLevel)
      : verticalLevel;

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
        
        // Scenario 1 & 2: Get specific feature level if it exists, otherwise fallback to vertical level
        // (or effectiveHubTasksLevel for Escalation Tasks). Use ?? (nullish coalesce) not || so that
        // an explicit 'none' override stored in the DB is respected rather than falling back.
        // THEN cap it by the vertical level using getMinLevel (Scenario 2).
        const fallbackLevel = featureKey === 'canAccessEscalationTasks' ? effectiveHubTasksLevel : verticalLevel;
        const rawFeatureLevel = featureLevels[featureKey] ?? fallbackLevel;
        activeFeatureLevel = getMinLevel(verticalLevel, rawFeatureLevel);
    }
    
    // 3. The base view caps are now derived from the active feature's capped level, not just the vertical
    // This solves Scenario 1 where `editor` on vertical but `contributor` on board allows edits incorrectly.
    const effectiveCaps = getPermissionsForLevel(activeFeatureLevel);

    // Build final permissions map, starting with effectiveCaps
    // When on the 'configuration' landing screen, allow access if the user is Admin on ANY assigned vertical
    const hasAnyVerticalAdmin = Object.values(user.verticalPermissions || {}).some(
      (vp) => vp?.level === 'admin'
    );
    const finalPerms = {
      ...effectiveCaps,
      roleId,
      scope: 'assigned',
      canAccessConfig: current === 'configuration' ? hasAnyVerticalAdmin : verticalLevel === 'admin',
      canViewKanbanHierarchy,
      canAccessEscalationTasks: effectiveHubTasksLevel !== 'none',
      canSkipTutorial: !!effectiveCaps.canCreate,
    };

    // 4. Feature-granular CRUD flags
    // Iterate ALL features declared for rootVerticalId (union any explicit featureLevels keys)
    // so inherited features (no row in feature_access) inherit verticalLevel instead of undefined.
    const verticalFeatureIds = (VERTICAL_FEATURES[rootVerticalId] || []).map((f) => f.id);
    const allFeatureIds = new Set([...verticalFeatureIds, ...Object.keys(featureLevels)]);

    allFeatureIds.forEach(fId => {
      const explicitLevel = featureLevels[fId];
      const fallbackLevel = fId === 'canAccessEscalationTasks' ? effectiveHubTasksLevel : verticalLevel;
      const rawFeatureLevel = explicitLevel ?? fallbackLevel;

      // Cascading downgrade: feature cannot exceed vertical level
      const cappedLevel = getMinLevel(verticalLevel, rawFeatureLevel);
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

    // --- ESCALATION BOARD CREATE ACCESS ---
    // Any user with Escalation access (including Viewer) may raise new escalation entries.
    if (finalPerms.canAccessEscalationTasks) {
      finalPerms.canCreateEscalationTasks = true;
    }

     return finalPerms;
  }, [user, activeVertical, verticals]);

  return permissions;
};
