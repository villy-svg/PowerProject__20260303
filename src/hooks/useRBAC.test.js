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

  it('does not treat explicit canAccessHubTasks="none" as truthy for canAccessEscalationTasks', () => {
    const restrictedUser = {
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

    const { result } = renderHook(() => useRBAC(restrictedUser, 'escalation_tasks', VERTICALS));
    expect(result.current.canAccessEscalationTasks).toBe(false);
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
});
