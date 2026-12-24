import { READING_STATUS_BADGE } from '../../../services/billing/billingMeterReadingsService';

/**
 * Shared Billing formatters, partner dropdown builders, and RBAC permission helpers.
 */

export const getReadingStatusMeta = (status, fallbackLabel = '') => {
  if (!status) return { label: fallbackLabel || '—', cls: '' };
  return READING_STATUS_BADGE[status] || { label: status, cls: '' };
};

export const formatCurrency = (amount, currencyCode = 'INR') => {
  const num = Number(amount) || 0;
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: currencyCode || 'INR',
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `${currencyCode || 'INR'} ${num.toFixed(2)}`;
  }
};

/**
 * Builds standardized BaseDropdown options from active Billing partners.
 * Supports optional leading All / Unassigned / None items and label modes:
 *   - 'name_code' (default): "Partner Name (CODE)" (falls back to name when code absent)
 *   - 'name': "Partner Name"
 *   - 'code': "CODE" (falls back to name when code absent)
 */
export const buildActivePartnerOptions = (
  partners = [],
  {
    includeAllLabel = null,
    allValue = '',
    includeUnassignedLabel = null,
    unassignedValue = '__unassigned__',
    includeNoneLabel = null,
    noneValue = '',
    labelMode = 'name_code',
  } = {}
) => {
  const options = [];
  if (includeAllLabel) options.push({ value: allValue, label: includeAllLabel });
  if (includeUnassignedLabel) {
    options.push({ value: unassignedValue, label: includeUnassignedLabel });
  }
  if (includeNoneLabel) options.push({ value: noneValue, label: includeNoneLabel });

  (Array.isArray(partners) ? partners : [])
    .filter((p) => p && p.is_active !== false)
    .forEach((p) => {
      let label;
      if (labelMode === 'code') {
        label = p.partner_code || p.partner_name;
      } else if (labelMode === 'name') {
        label = p.partner_name;
      } else {
        label = p.partner_code ? `${p.partner_name} (${p.partner_code})` : p.partner_name;
      }
      options.push({ value: p.id, label });
    });

  return options;
};

export const canManageBillingPartners = (permissions, user = null) =>
  Boolean(
    permissions?.canAccessConfig ||
    permissions?.canDeleteMeterReadings ||
    permissions?.canDeleteMeterSetup ||
    user?.roleId === 'master_admin'
  );

export const canAccessMeterSetup = (permissions) =>
  permissions?.canAccessMeterSetup !== false &&
  (permissions?.canReadMeterSetup ?? permissions?.canRead) !== false;

export const canCreateMeters = (permissions, user = null) =>
  Boolean((permissions?.canCreateMeterSetup ?? permissions?.canCreate) || user?.roleId === 'master_admin');

export const canUpdateMeters = (permissions, user = null) =>
  Boolean((permissions?.canUpdateMeterSetup ?? permissions?.canUpdate) || user?.roleId === 'master_admin');
