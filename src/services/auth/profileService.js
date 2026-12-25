// @prod-critical
/**
 * Profile Service
 * Handles all user profile and RBAC permission fetching from Supabase.
 * Canonical location: src/services/auth/profileService.js
 *
 * Consuming component: src/App.jsx (replaces inline fetchUserProfile function)
 * Usage:
 *   import { profileService } from '../services/auth/profileService';
 *   const user = await profileService.fetchUserProfile(userId);
 */
import { supabase } from '../core/supabaseClient';
import { hierarchyUtils } from '../../utils/hierarchyUtils';

function failProfileLoad(logMsg) {
  console.error(logMsg);
  throw new Error('Your profile could not be loaded. Please sign out and sign back in.');
}

/**
 * Shared normalizer for both the single-RPC bootstrap fast path and the legacy
 * multi-query fallback so the returned user shape is 100% identical.
 */
function buildNormalizedUser({
  profile,
  verticalAccess = [],
  featureAccess = [],
  rolePermissions = {},
  employeeData = null,
  reporteeEmployeeIds = [],
  reporteeUserIds = [],
}) {
  const vPermsMap = {};
  (verticalAccess || []).forEach(v => {
    const vid = (v.vertical_id || '').toUpperCase();
    if (vid) vPermsMap[vid] = { level: v.access_level, features: {} };
  });

  (featureAccess || []).forEach(f => {
    const vid = (f.vertical_id || '').toUpperCase();
    if (vPermsMap[vid]) {
      vPermsMap[vid].features[f.feature_id] = f.access_level;
    }
  });

  const seniority = employeeData
    ? (employeeData.employee_roles?.seniority_level || 1)
    : 100; // Default high seniority when not linked to an employee record

  return {
    id: profile.id,
    name: profile.name || 'User',
    needsNameSetup: !profile.name, // true when registered without a name — triggers ProfileNameSetup gate
    email: profile.email,
    role: profile.role_id,
    roleId: profile.role_id,
    isActive: profile.is_active,
    employeeId: employeeData?.id || null,
    managerId: employeeData?.manager_id || null,
    seniority,
    reporteeUserIds: Array.isArray(reporteeUserIds) ? reporteeUserIds : [],
    reporteeEmployeeIds: Array.isArray(reporteeEmployeeIds) ? reporteeEmployeeIds : [],
    assignedVerticals: Array.from(new Set((verticalAccess || []).map(v => (v.vertical_id || '').toUpperCase()).filter(Boolean))),
    verticalPermissions: vPermsMap,
    baseCapabilities: rolePermissions || {},
    bankDetails: employeeData ? {
      accountNumber: employeeData.account_number,
      ifscCode: employeeData.ifsc_code,
      accountName: employeeData.account_name,
      panNumber: employeeData.pan_number,
    } : null,
    employeeRole: employeeData?.employee_roles?.role_code || null,
  };
}

export const profileService = {
  /**
   * Fetches all user profile data and assembles a normalized user object.
   * Queries: user_profiles, role_permissions, vertical_access, feature_access.
   *
   * @param {string} userId - The authenticated Supabase user ID.
   * @returns {Object} Normalized user object ready for React state.
   * @throws {Error} If the user_profiles fetch fails.
   */
  async fetchUserProfile(userId) {
    // Offline dev bypass: return cached profile or Master Admin template.
    if (import.meta.env.DEV && userId === 'dev-bypass-user-id') {
      const cached = localStorage.getItem('power_project_user');
      if (cached) {
        try {
          const user = JSON.parse(cached);
          console.warn('PowerProject: Using cached user profile for bypass.');
          return user;
        } catch (e) { console.error('Cache Parse Error:', e); }
      }
      
      console.warn('PowerProject: No cached profile found. Using Master Admin template.');
      return {
        id: userId,
        name: 'Dev Admin (Offline)',
        email: 'dev@powerpod.in',
        roleId: 'master_admin',
        isActive: true,
        seniority: 10,
        employeeId: 'dev-bypass-employee-id',
        assignedVerticals: ['CHARGING_HUBS', 'EMPLOYEES', 'CLIENTS', 'escalation_tasks'],
        verticalPermissions: {
          CHARGING_HUBS: { level: 'admin', features: {} },
          EMPLOYEES: { level: 'admin', features: {} },
          CLIENTS: { level: 'admin', features: {} }
        },
        baseCapabilities: { 
          canCreate: true, canRead: true, canUpdate: true, canDelete: true, 
          canAccessConfig: true, canManageRoles: true, scope: 'global'
        }
      };
    }

    // FAST PATH: Single-RPC bootstrap collapses 6-7 queries + full employees table scan
    // into 1 STABLE SQL call. Falls back cleanly to legacy multi-query path if the RPC
    // is not yet deployed, returns null (missing/stale-JWT recovery), or needs email self-healing.
    if (typeof supabase.rpc === 'function') {
      try {
        const { data: bootstrap, error: rpcError } = await supabase.rpc('rpc_get_user_bootstrap', {
          p_target_user_id: userId,
        });

        if (!rpcError && bootstrap?.profile && bootstrap.profile.employee_id) {
          return buildNormalizedUser({
            profile: bootstrap.profile,
            verticalAccess: bootstrap.vertical_access,
            featureAccess: bootstrap.feature_access,
            rolePermissions: bootstrap.role_permissions,
            employeeData: bootstrap.employee,
            reporteeEmployeeIds: bootstrap.reportee_employee_ids,
            reporteeUserIds: bootstrap.reportee_user_ids,
          });
        }

        // If profile exists without employee_id and no email to self-heal, still take fast path
        if (!rpcError && bootstrap?.profile && !bootstrap.profile.email) {
          return buildNormalizedUser({
            profile: bootstrap.profile,
            verticalAccess: bootstrap.vertical_access,
            featureAccess: bootstrap.feature_access,
            rolePermissions: bootstrap.role_permissions,
            employeeData: bootstrap.employee,
            reporteeEmployeeIds: bootstrap.reportee_employee_ids,
            reporteeUserIds: bootstrap.reportee_user_ids,
          });
        }
      } catch (rpcErr) {
        console.warn('[profileService] Bootstrap RPC unavailable, using legacy path:', rpcErr?.message || rpcErr);
      }
    }

    // Helper: fetch base profile, vertical access, and feature access in parallel
    const fetchProfileAndAccess = async () => {
      const [
        { data: fetchedProfile, error: fetchedProfileError },
        { data: fetchedVAccess },
        { data: fetchedFAccess },
      ] = await Promise.all([
        supabase.from('user_profiles').select('*').eq('id', userId).maybeSingle(),
        supabase.from('vertical_access').select('*').eq('user_id', userId),
        supabase.from('feature_access').select('*').eq('user_id', userId),
      ]);
      if (fetchedProfileError) throw fetchedProfileError;
      return {
        fetchedProfile,
        fetchedVAccess,
        fetchedFAccess,
      };
    };

    // 1. Fetch base profile, vertical access, and feature access in parallel (all keyed by userId)
    // Reduces blocking boot waterfall by eliminating a full sequential round-trip.
    let {
      fetchedProfile: profile,
      fetchedVAccess: effectiveVAccess,
      fetchedFAccess: effectiveFAccess,
    } = await fetchProfileAndAccess();

    // FALLBACK: If initial profile read is null, it may be a transient stale-JWT / RLS race
    // (e.g. tab resume or token refresh) OR a genuinely missing profile from a failed signup trigger.
    // NEVER use .upsert() here — ON CONFLICT DO UPDATE would silently overwrite an existing
    // active/master_admin profile with role_id='vertical_viewer' and is_active=false.
    if (!profile) {
      console.warn(`Profile missing on initial read for user ${userId} — verifying session and retrying.`);
      const { data: authData, error: authUserError } = await supabase.auth.getUser();
      const authUser = authData?.user;

      if (authUserError || !authUser || authUser.id !== userId) {
        throw new Error('Your session could not be verified. Please retry or sign in again.');
      }

      // Retry profile + access reads once now that auth session is verified fresh
      ({
        fetchedProfile: profile,
        fetchedVAccess: effectiveVAccess,
        fetchedFAccess: effectiveFAccess,
      } = await fetchProfileAndAccess());

      if (!profile) {
        // Truly missing profile — use INSERT (never UPSERT) so an existing row can never be overwritten
        const { data: recovered, error: insertError } = await supabase
          .from('user_profiles')
          .insert({
            id: userId,
            email: authUser.email,
            name: authUser.user_metadata?.name || authUser.email?.split('@')[0] || 'User',
            role_id: 'vertical_viewer',
            is_active: false
          })
          .select()
          .single();

        if (insertError) {
          // 23505 = unique_violation: row already exists (e.g. concurrent signup trigger) — re-read safely
          if (insertError.code === '23505') {
            ({
              fetchedProfile: profile,
              fetchedVAccess: effectiveVAccess,
              fetchedFAccess: effectiveFAccess,
            } = await fetchProfileAndAccess());
            if (!profile) {
              failProfileLoad('Profile re-fetch after conflict returned empty.');
            }
          } else {
            failProfileLoad(`Profile recovery failed: ${insertError.message}`);
          }
        } else {
          profile = recovered;
        }
      }
    }

    // 2. Fetch linked employee, role permissions, and reporting tree in parallel
    let employeeData = null;
    let reporteeUserIds = [];
    let reporteeEmployeeIds = [];

    // 4a. SELF-HEALING FALLBACK: If employee_id still missing, try to link by email.
    // This handles the edge case where an employee record was created AFTER the user registered.
    // The trigger handles the common case (employee exists at registration time).
    let effectiveEmployeeId = profile.employee_id;
    if (!effectiveEmployeeId && profile.email) {
      const { data: matchedEmp } = await supabase
        .from('employees')
        .select('id')
        .ilike('email', profile.email) // Use .ilike for case-insensitive matching
        .maybeSingle();

      if (matchedEmp) {
        effectiveEmployeeId = matchedEmp.id;
        // Persist the link — trigger missed this because employee was created after registration
        const { error: healError } = await supabase
          .from('user_profiles')
          .update({ employee_id: effectiveEmployeeId })
          .eq('id', userId);

        if (healError) {
          console.warn(`Could not persist employee link for user ${userId}:`, healError.message);
        } else {
          console.log(`Employee link established post-registration for user ${userId}`);
        }
      }
    }

    // 4b. Fetch role_permissions alongside employee + hierarchy tree in a single parallel round-trip
    const rolePermsPromise = supabase
      .from('role_permissions')
      .select('*')
      .eq('role_id', profile.role_id)
      .maybeSingle();

    let rolePerms = null;

    if (effectiveEmployeeId) {
      const [rolePermsResult, empResult, allEmpsResult] = await Promise.all([
        rolePermsPromise,
        supabase
          .from('employees')
          .select('id, role_id, manager_id, account_number, ifsc_code, account_name, pan_number, employee_roles(role_code, seniority_level)')
          .eq('id', effectiveEmployeeId)
          .maybeSingle(), // Use maybeSingle to prevent PGRST116 crash if record is missing
        supabase.from('employees').select('id, manager_id')
      ]);

      rolePerms = rolePermsResult.data;
      const emp = empResult.data;
      const allEmps = allEmpsResult.data;

      if (emp) {
        employeeData = emp;

        // FETCH REPORTING TREE for all users (ensures reporteeUserIds populated for both managers and assignees)
        if (allEmps) {
          const descendants = hierarchyUtils.getDescendants(allEmps, emp.id, 'id', 'manager_id');
          if (descendants.length === 0) {
            // Fast path for non-managers: avoid a 3rd Supabase round-trip when the only tree member is self
            reporteeEmployeeIds = [emp.id];
            reporteeUserIds = [profile.id];
          } else {
            const treeEmployeeIds = [emp.id, ...descendants.map(d => d.id)];

            // Map Employee IDs to User IDs (Auth IDs) via user_profiles
            const { data: treeProfiles } = await supabase
              .from('user_profiles')
              .select('id, employee_id')
              .in('employee_id', treeEmployeeIds);

            if (treeProfiles) {
              reporteeEmployeeIds = treeEmployeeIds;
              reporteeUserIds = treeProfiles.map(p => p.id);
            }
          }
        }
      }
    } else {
      const rolePermsResult = await rolePermsPromise;
      rolePerms = rolePermsResult.data;
    }

    // 6. Return normalized user object
    return buildNormalizedUser({
      profile,
      verticalAccess: effectiveVAccess,
      featureAccess: effectiveFAccess,
      rolePermissions: rolePerms?.permissions || {},
      employeeData,
      reporteeEmployeeIds,
      reporteeUserIds,
    });
  },
};
