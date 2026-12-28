import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useRBAC } from './useRBAC';
import { DEFAULT_ROLE_PERMISSIONS } from '../constants/roles';

const VERTICALS = {
  CHARGING_HUBS: { id: 'CHARGING_HUBS' },
  EMPLOYEES: { id: 'EMPLOYEES' },
  BILLING: { id: 'BILLING' },
};

describe('useRBAC', () => {
  it('respects baseCapabilities.canAccessConfig for master roles (master_viewer cannot access config, master_admin can)', () => {
    const viewerUser = {
      roleId: 'master_viewer',
      baseCapabilities: DEFAULT_ROLE_PERMISSIONS.master_viewer,
    };
    const adminUser = {
      roleId: 'master_admin',
      baseCapabilities: DEFAULT_ROLE_PERMISSIONS.master_admin,
    };

    const { result: viewerPerms } = renderHook(() => useRBAC(viewerUser, 'EMPLOYEES', VERTICALS));
    const { result: adminPerms } = renderHook(() => useRBAC(adminUser, 'EMPLOYEES', VERTICALS));

    expect(viewerPerms.current.canAccessConfig).toBe(false);
    expect(adminPerms.current.canAccessConfig).toBe(true);
  });

  it('inherits CHARGING_HUBS vertical level for canAccessEscalationTasks even when canAccessHubTasks is restricted or none', () => {
    const restrictedHubTasksUser = {
      roleId: 'vertical_editor',
      verticalPermissions: {
        CHARGING_HUBS: {
          level: 'editor',
          features: {
            canAccessHubTasks: 'none',
          },
        },
      },
    };

    const { result } = renderHook(() => useRBAC(restrictedHubTasksUser, 'escalation_tasks', VERTICALS));
    expect(result.current.canAccessHubTasks).toBe(false);
    expect(result.current.canAccessEscalationTasks).toBe(true);
    expect(result.current.canCreateEscalationTasks).toBe(true);
    expect(result.current.canUpdateEscalationTasks).toBe(true);
    expect(result.current.canDeleteEscalationTasks).toBe(false);
    expect(result.current.level).toBe('editor');

    const downgradedHubTasksUser = {
      roleId: 'vertical_editor',
      verticalPermissions: {
        CHARGING_HUBS: {
          level: 'editor',
          features: {
            canAccessHubTasks: 'viewer',
          },
        },
      },
    };

    const { result: downgradedResult } = renderHook(() =>
      useRBAC(downgradedHubTasksUser, 'escalation_tasks', VERTICALS)
    );
    expect(downgradedResult.current.canCreateHubTasks).toBe(false);
    expect(downgradedResult.current.canUpdateEscalationTasks).toBe(true);
    expect(downgradedResult.current.level).toBe('editor');
  });

  it('maps leave_wallet to EMPLOYEES vertical permissions', () => {
    const empEditor = {
      roleId: 'vertical_editor',
      verticalPermissions: {
        EMPLOYEES: {
          level: 'editor',
          features: {},
        },
      },
    };

    const { result } = renderHook(() => useRBAC(empEditor, 'leave_wallet', VERTICALS));
    expect(result.current.canUpdate).toBe(true);
    expect(result.current.level).toBe('editor');
  });

  it('computes Meter Readings RBAC for BILLING vertical and respects explicit feature caps', () => {
    const billingEditorWithContributorMeter = {
      roleId: 'vertical_editor',
      verticalPermissions: {
        BILLING: {
          level: 'editor',
          features: {
            canAccessMeterReadings: 'contributor',
            canAccessZohoInvoicing: 'none',
          },
        },
      },
    };

    const { result } = renderHook(() => useRBAC(billingEditorWithContributorMeter, 'meter_readings', VERTICALS));
    expect(result.current.canAccessMeterReadings).toBe(true);
    expect(result.current.canCreateMeterReadings).toBe(true);
    expect(result.current.canUpdateMeterReadings).toBe(false);
    expect(result.current.canAccessZohoInvoicing).toBe(false);
    expect(result.current.level).toBe('contributor');
  });

  it('computes independent Meter Setup RBAC and keeps BILLING root readable for Setup-only users', () => {
    const setupOnlyUser = {
      roleId: 'vertical_editor',
      verticalPermissions: {
        BILLING: {
          level: 'editor',
          features: {
            canAccessMeterReadings: 'none',
            canAccessMeterSetup: 'editor',
            canAccessZohoInvoicing: 'none',
          },
        },
      },
    };

    const { result: setupPerms } = renderHook(() => useRBAC(setupOnlyUser, 'meter_setup', VERTICALS));
    expect(setupPerms.current.canAccessMeterSetup).toBe(true);
    expect(setupPerms.current.canCreateMeterSetup).toBe(true);
    expect(setupPerms.current.canUpdateMeterSetup).toBe(true);
    expect(setupPerms.current.canDeleteMeterSetup).toBe(false);
    expect(setupPerms.current.canAccessMeterReadings).toBe(false);
    expect(setupPerms.current.level).toBe('editor');

    const { result: billingRootPerms } = renderHook(() => useRBAC(setupOnlyUser, 'BILLING', VERTICALS));
    expect(billingRootPerms.current.canRead).toBe(true);
    expect(billingRootPerms.current.canAccessMeterSetup).toBe(true);
    expect(billingRootPerms.current.canAccessMeterReadings).toBe(false);
  });

  it('grants master_admin full Meter Readings CRUD flags', () => {
    const masterAdmin = {
      roleId: 'master_admin',
      baseCapabilities: DEFAULT_ROLE_PERMISSIONS.master_admin,
    };

    const { result } = renderHook(() => useRBAC(masterAdmin, 'BILLING', VERTICALS));
    expect(result.current.canAccessMeterReadings).toBe(true);
    expect(result.current.canCreateMeterReadings).toBe(true);
    expect(result.current.canUpdateMeterReadings).toBe(true);
    expect(result.current.canDeleteMeterReadings).toBe(true);
    expect(result.current.canAccessMeterSetup).toBe(true);
    expect(result.current.canCreateMeterSetup).toBe(true);
    expect(result.current.canUpdateMeterSetup).toBe(true);
    expect(result.current.canDeleteMeterSetup).toBe(true);
  });

  it('grants canAccessConfig on billing_partner_management to BILLING vertical_admin and blocks non-admin editors', () => {
    const billingAdmin = {
      roleId: 'vertical_admin',
      verticalPermissions: { BILLING: { level: 'admin', features: {} } },
    };
    const billingEditor = {
      roleId: 'vertical_editor',
      verticalPermissions: { BILLING: { level: 'editor', features: {} } },
    };

    const { result: adminResult } = renderHook(() => useRBAC(billingAdmin, 'billing_partner_management', VERTICALS));
    expect(adminResult.current.canAccessConfig).toBe(true);

    const { result: editorResult } = renderHook(() => useRBAC(billingEditor, 'billing_partner_management', VERTICALS));
    expect(editorResult.current.canAccessConfig).toBe(false);
  });

  it('inherits vertical level for all EMPLOYEES features when feature_access rows are absent (Inherit)', () => {
    const empEditor = {
      roleId: 'vertical_editor',
      verticalPermissions: {
        EMPLOYEES: {
          level: 'editor',
          features: {},
        },
      },
    };

    const { result } = renderHook(() => useRBAC(empEditor, 'EMPLOYEES', VERTICALS));
    expect(result.current.canAccessEmployees).toBe(true);
    expect(result.current.canCreateEmployees).toBe(true);
    expect(result.current.canReadEmployees).toBe(true);
    expect(result.current.canUpdateEmployees).toBe(true);
    expect(result.current.canDeleteEmployees).toBe(false);

    expect(result.current.canAccessEmployeeTasks).toBe(true);
    expect(result.current.canUpdateEmployeeTasks).toBe(true);
    expect(result.current.canAccessEmployeeAttendanceBoard).toBe(true);
    expect(result.current.canUpdateEmployeeAttendanceBoard).toBe(true);
    expect(result.current.canAccessEmployeeRulesBoard).toBe(true);
    expect(result.current.canAccessAttendanceSelfService).toBe(true);
  });

  it('inherits vertical level for CHARGING_HUBS features and respects explicit none overrides', () => {
    const hubViewer = {
      roleId: 'vertical_viewer',
      verticalPermissions: {
        CHARGING_HUBS: {
          level: 'viewer',
          features: {},
        },
      },
    };

    const { result: inherited } = renderHook(() => useRBAC(hubViewer, 'CHARGING_HUBS', VERTICALS));
    expect(inherited.current.canAccessHubTasks).toBe(true);
    expect(inherited.current.canReadHubTasks).toBe(true);
    expect(inherited.current.canCreateHubTasks).toBe(false);
    expect(inherited.current.canAccessEscalationTasks).toBe(true);
    expect(inherited.current.canCreateEscalationTasks).toBe(true);

    const blockedEscalation = {
      roleId: 'vertical_editor',
      verticalPermissions: {
        CHARGING_HUBS: {
          level: 'editor',
          features: {
            canAccessEscalationTasks: 'none',
          },
        },
      },
    };

    const { result: blocked } = renderHook(() => useRBAC(blockedEscalation, 'escalation_tasks', VERTICALS));
    expect(blocked.current.canAccessHubTasks).toBe(true);
    expect(blocked.current.canAccessEscalationTasks).toBe(false);
    expect(blocked.current.canCreateEscalationTasks).toBe(false);
    expect(blocked.current.canReadEscalationTasks).toBe(false);
    expect(blocked.current.canRead).toBe(false);
  });

  it('inherits BILLING Meter Setup CRUD flags when Meter Readings is explicitly none and Meter Setup is inherited', () => {
    const billingUser = {
      roleId: 'vertical_editor',
      verticalPermissions: {
        BILLING: {
          level: 'editor',
          features: {
            canAccessMeterReadings: 'none',
          },
        },
      },
    };

    const { result } = renderHook(() => useRBAC(billingUser, 'meter_readings', VERTICALS));
    expect(result.current.canAccessMeterReadings).toBe(false);
    expect(result.current.canReadMeterReadings).toBe(false);
    expect(result.current.canAccessMeterSetup).toBe(true);
    expect(result.current.canCreateMeterSetup).toBe(true);
    expect(result.current.canUpdateMeterSetup).toBe(true);
    expect(result.current.canDeleteMeterSetup).toBe(false);
  });

  it('grants canAccessConfig to non-master Vertical Admins on configuration & their vertical admin routes', () => {
    const empAdmin = {
      roleId: 'vertical_admin',
      verticalPermissions: {
        EMPLOYEES: { level: 'admin', features: {} },
      },
    };

    const { result: onConfig } = renderHook(() => useRBAC(empAdmin, 'configuration', VERTICALS));
    expect(onConfig.current.canAccessConfig).toBe(true);

    const { result: onRules } = renderHook(() => useRBAC(empAdmin, 'rule_management', VERTICALS));
    expect(onRules.current.canAccessConfig).toBe(true);

    const { result: onHubMgmt } = renderHook(() => useRBAC(empAdmin, 'hub_management', VERTICALS));
    expect(onHubMgmt.current.canAccessConfig).toBe(false);

    const empEditor = {
      roleId: 'vertical_editor',
      verticalPermissions: {
        EMPLOYEES: { level: 'editor', features: {} },
      },
    };
    const { result: editorOnConfig } = renderHook(() => useRBAC(empEditor, 'configuration', VERTICALS));
    expect(editorOnConfig.current.canAccessConfig).toBe(false);
  });
});
