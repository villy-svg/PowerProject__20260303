/**
 * Employee ID Card Service
 * On-demand read-only fetcher for the signed-in user's digital ID card.
 * Keeps @prod-critical profileService.js untouched and avoids extra boot queries.
 *
 * Canonical location: src/services/employees/employeeIdCardService.js
 */
import { supabase } from '../core/supabaseClient';

/**
 * Unwrap a Supabase foreign-key relation that may arrive as an object or single-element array.
 * @param {Object|Object[]|null|undefined} rel
 * @returns {Object|null}
 */
const unwrapRelation = (rel) => {
  if (!rel) return null;
  return Array.isArray(rel) ? (rel[0] || null) : rel;
};

/**
 * Format an underscore-delimited role identifier into a readable Title Case label.
 * @param {string|null|undefined} rawRole
 * @returns {string}
 */
export const formatRoleLabel = (rawRole) => {
  if (!rawRole || typeof rawRole !== 'string') return 'Team Member';
  return rawRole
    .trim()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
};

/**
 * Format an ISO / YYYY-MM-DD date string into "DD MMM YYYY" for display on the ID card.
 * @param {string|null|undefined} dateStr
 * @returns {string|null}
 */
export const formatIdCardDate = (dateStr) => {
  if (!dateStr) return null;
  const isoDateMatch = typeof dateStr === 'string' && /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  const parsed = isoDateMatch
    ? new Date(Date.UTC(Number(isoDateMatch[1]), Number(isoDateMatch[2]) - 1, Number(isoDateMatch[3])))
    : new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
};

/**
 * Compute up to 2 uppercase initials from a user's display name.
 * @param {string|null|undefined} name
 * @returns {string}
 */
export const getUserInitials = (name) => {
  const safeName = typeof name === 'string' ? name.trim() : '';
  if (!safeName) return 'PP';
  const parts = safeName.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

/**
 * Build a normalized ID card object directly from AuthContext's user object.
 * Used as fallback for accounts without a linked employee record or during offline dev bypass.
 * @param {Object|null|undefined} user
 * @returns {Object}
 */
export const buildFallbackIdCard = (user) => {
  const safeUser = user || {};
  return {
    fullName: safeUser.name || 'PowerPod User',
    email: safeUser.email || '',
    phone: '',
    empCode: '',
    badgeId: '',
    status: safeUser.isActive === false ? 'Inactive' : 'Active',
    hireDate: null,
    roleName: formatRoleLabel(safeUser.employeeRole || safeUser.roleId || safeUser.role),
    roleCode: safeUser.employeeRole ? String(safeUser.employeeRole).toUpperCase() : '',
    departmentName: safeUser.department || '',
    departmentCode: '',
    hubName: '',
    hubCode: '',
    hubCity: '',
    avatarUrl: '',
    userId: safeUser.id || '',
    employeeId: safeUser.employeeId || null,
    hasEmployeeRecord: false,
  };
};

/**
 * Build a concise, human-readable verification payload encoded inside the ID card QR code.
 * @param {Object|null|undefined} card
 * @returns {string}
 */
export const buildIdCardQrPayload = (card) => {
  if (!card) return 'POWERPOD ID';
  const lines = [
    'POWERPOD DIGITAL ID',
    `Name: ${card.fullName || 'Unknown'}`,
  ];
  if (card.badgeId) lines.push(`Badge ID: ${card.badgeId}`);
  if (card.empCode) lines.push(`Emp Code: ${card.empCode}`);
  if (card.roleName) lines.push(`Role: ${card.roleName}`);
  if (card.departmentName || card.departmentCode) {
    lines.push(`Dept: ${card.departmentName || card.departmentCode}`);
  }
  if (card.hubName || card.hubCode) {
    lines.push(`Hub: ${card.hubName || card.hubCode}`);
  }
  if (card.status) lines.push(`Status: ${card.status}`);
  return lines.join('\n');
};

/**
 * Fetch full employee ID card metadata on demand for the currently signed-in user.
 * @param {Object|null|undefined} user - Effective user object from AuthContext.
 * @returns {Promise<Object>} Normalized ID card data ready for presentation.
 */
export const fetchUserIdCardDetails = async (user) => {
  const fallback = buildFallbackIdCard(user);
  if (!user?.employeeId) {
    return fallback;
  }

  // Offline dev bypass uses a synthetic employeeId that does not exist in Supabase
  if (import.meta.env.DEV && user.employeeId === 'dev-bypass-employee-id') {
    return {
      ...fallback,
      empCode: 'DEV001',
      badgeId: '2626ADMO001',
      departmentName: 'Operations',
      departmentCode: 'OPS',
      hubName: 'All Hubs',
      hubCode: 'ALL',
      hasEmployeeRecord: true,
    };
  }

  const { data, error } = await supabase
    .from('employees')
    .select(`
      id,
      full_name,
      emp_code,
      badge_id,
      phone,
      email,
      status,
      hire_date,
      hub_id,
      avatar_url,
      employee_roles ( name, role_code ),
      departments ( name, dept_code ),
      hubs ( name, hub_code, city )
    `)
    .eq('id', user.employeeId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!data) {
    return fallback;
  }

  const roleRel = unwrapRelation(data.employee_roles);
  const deptRel = unwrapRelation(data.departments);
  const hubRel = unwrapRelation(data.hubs);

  return {
    fullName: data.full_name || fallback.fullName,
    email: data.email || fallback.email,
    phone: data.phone || '',
    empCode: data.emp_code || '',
    badgeId: data.badge_id || '',
    status: data.status || fallback.status,
    hireDate: data.hire_date || null,
    roleName: roleRel?.name || formatRoleLabel(roleRel?.role_code || user.employeeRole || user.roleId),
    roleCode: roleRel?.role_code || fallback.roleCode,
    departmentName: deptRel?.name || fallback.departmentName,
    departmentCode: deptRel?.dept_code || '',
    hubName: hubRel?.name || '',
    hubCode: hubRel?.hub_code || (data.hub_id ? '' : 'ALL'),
    hubCity: hubRel?.city || '',
    avatarUrl: data.avatar_url || '',
    userId: user.id || '',
    employeeId: data.id,
    hasEmployeeRecord: true,
  };
};
