/**
 * verticalRegistry.js
 * Single source of truth for mapping activeVertical IDs → vertical-specific
 * React components and derived labels.
 *
 * Board Ownership Summary (see .agent/rules/verticals-and-boards-architecture.md):
 *   - CHARGING_HUBS + ['Hubs']        -> Charging Hubs -> Hubs Task Board
 *   - CHARGING_HUBS + ['Escalations'] -> Charging Hubs -> Escalations Task Board
 *                                        (& Home -> Track Requests). Canonical home
 *                                        for ALL attendance & operational escalations.
 *   - EMPLOYEES     + ['Employees']   -> Employees -> Remarks Manager (strictly
 *                                        personal remarks/mistakes assigned to the
 *                                        employee who made the mistake).
 *
 * RULE: When adding a new vertical, ONLY update this file.
 * No other file should contain vertical-routing ternaries.
 */
// Direct component imports (bypassing barrel index.js files) so Rollup can
// code-split lazy management pages and their CSS out of the main entry bundle.
import HubSubSidebar from '../verticals/ChargingHubs/HubSubSidebar';
import HubTaskForm from '../verticals/ChargingHubs/HubTaskForm';
import HubTaskTile from '../verticals/ChargingHubs/HubTaskTile';

import EmployeeSubSidebar from '../verticals/Employees/EmployeeSubSidebar';
import EmployeeRemarkForm from '../verticals/Employees/EmployeeRemarkForm';
import EmployeeTaskTile from '../verticals/Employees/EmployeeTaskTile';

import ClientSubSidebar from '../verticals/Clients/ClientSubSidebar';
import ClientTaskForm from '../verticals/Clients/ClientTaskForm';
import ClientTaskTile from '../verticals/Clients/ClientTaskTile';

import DataManagerSubSidebar from '../verticals/DataManager/DataManagerSubSidebar';
import BillingSubSidebar from '../verticals/Billing/BillingSubSidebar';

import { REMARK_GRADE_MAP } from '../verticals/Employees/remarksMapping';
import { EMPLOYEE_NAV_ITEMS, HUB_NAV_ITEMS, BILLING_NAV_ITEMS } from '../constants/verticalFeatures';

export { EMPLOYEE_NAV_ITEMS, HUB_NAV_ITEMS, BILLING_NAV_ITEMS };

/** All activeVertical values belonging to ChargingHubs vertical */
export const HUB_VIEWS = HUB_NAV_ITEMS.map(item => item.id);

/** All activeVertical values belonging to Employees vertical */
export const EMPLOYEE_VIEWS = EMPLOYEE_NAV_ITEMS.map(item => item.id);

/** All activeVertical values belonging to Billing vertical */
export const BILLING_VIEWS = BILLING_NAV_ITEMS.map(item => item.id);

/** All activeVertical values belonging to Clients vertical */
export const CLIENT_VIEWS = ['client_tasks', 'leads_funnel'];

/**
 * resolveVerticalComponents(activeVertical, verticals)
 * Returns { SidebarComponent, TaskFormComponent, TaskTileComponent }
 */
export function resolveVerticalComponents(activeVertical, verticals = {}) {
  const hubId    = verticals?.CHARGING_HUBS?.id;
  const empId    = verticals?.EMPLOYEES?.id;
  const billingId = verticals?.BILLING?.id || 'BILLING';
  const clientId = verticals?.CLIENTS?.id;
  const dataManagerId = verticals?.DATA_MANAGER?.id;

  const isHub    = activeVertical === hubId    || HUB_VIEWS.includes(activeVertical);
  const isEmp    = activeVertical === empId    || EMPLOYEE_VIEWS.includes(activeVertical);
  const isBilling = activeVertical === billingId || BILLING_VIEWS.includes(activeVertical);
  const isClient = activeVertical === clientId || CLIENT_VIEWS.includes(activeVertical);
  const isDataManager = activeVertical === dataManagerId || activeVertical === 'model_verification_board';

  if (isHub)     return { SidebarComponent: HubSubSidebar,      TaskFormComponent: HubTaskForm,      TaskTileComponent: HubTaskTile };
  if (isEmp)     return { SidebarComponent: EmployeeSubSidebar, TaskFormComponent: EmployeeRemarkForm, TaskTileComponent: EmployeeTaskTile };
  if (isBilling) return { SidebarComponent: BillingSubSidebar,  TaskFormComponent: null,             TaskTileComponent: null };
  if (isClient)  return { SidebarComponent: ClientSubSidebar,   TaskFormComponent: ClientTaskForm,   TaskTileComponent: ClientTaskTile };
  if (isDataManager) return { SidebarComponent: DataManagerSubSidebar, TaskFormComponent: null, TaskTileComponent: null };
  return { SidebarComponent: null, TaskFormComponent: null, TaskTileComponent: null };
}

/**
 * resolveVerticalRootId(activeVertical, verticals)
 * Returns the canonical root vertical ID for RBAC and task filtering.
 */
export function resolveVerticalRootId(activeVertical, verticals = {}) {
  const hubId    = verticals?.CHARGING_HUBS?.id;
  const empId    = verticals?.EMPLOYEES?.id;
  const billingId = verticals?.BILLING?.id || 'BILLING';
  const clientId = verticals?.CLIENTS?.id;
  const dataManagerId = verticals?.DATA_MANAGER?.id;

  if (activeVertical === hubId     || HUB_VIEWS.includes(activeVertical))     return hubId;
  if (activeVertical === empId     || EMPLOYEE_VIEWS.includes(activeVertical)) return empId;
  if (activeVertical === billingId || BILLING_VIEWS.includes(activeVertical)) return billingId;
  if (activeVertical === clientId  || CLIENT_VIEWS.includes(activeVertical))  return clientId;
  if (activeVertical === dataManagerId || activeVertical === 'model_verification_board') return dataManagerId || 'DATA_MANAGER';
  return (activeVertical || '').toUpperCase();
}

/**
 * resolveVerticalLabels(activeVertical, verticals)
 * Returns { label, boardLabel } for workspace header display.
 */
export function resolveVerticalLabels(activeVertical, verticals = {}) {
  const hubId    = verticals?.CHARGING_HUBS?.id;
  const empId    = verticals?.EMPLOYEES?.id;
  const billingId = verticals?.BILLING?.id || 'BILLING';
  const clientId = verticals?.CLIENTS?.id;

  const map = {
    hub_tasks:            { label: 'Hubs List', boardLabel: 'Hub Task Board' },
    daily_hub_tasks:      { label: 'Hubs List', boardLabel: 'Daily Task Board' },
    daily_task_templates: { label: 'Hubs List', boardLabel: 'Daily Task Templates' },
    escalation_tasks:     { label: 'Hubs List', boardLabel: 'Escalation Task Board' },
    employee_tasks:         { label: 'Employees', boardLabel: 'Remarks Manager' },
    employee_rules_board:   { label: 'Employees', boardLabel: 'Rules & Regulations' },
    employee_attendance_board: { label: 'Employees', boardLabel: 'Attendance Board' },
    employee_leave_wallet:  { label: 'Employees', boardLabel: 'Leave Manager' },
    attendance_self_service:    { label: 'Employees', boardLabel: 'Current Attendance' },
    meter_readings:         { label: 'Accounts',  boardLabel: 'Meter Readings' },
    meter_setup:            { label: 'Accounts',  boardLabel: 'Meter Setup' },
    zoho_invoicing:         { label: 'Accounts',  boardLabel: 'Zoho Draft Invoicing' },
    client_tasks:           { label: 'Clients',   boardLabel: 'Client Task Board' },
    leads_funnel:           { label: 'Clients',   boardLabel: 'Client Task Board' },
  };
  if (hubId)     map[hubId]     = { label: 'Hubs List', boardLabel: 'Hubs Task Board' };
  if (empId)     map[empId]     = { label: 'Employees', boardLabel: 'Remarks Manager' };
  if (billingId) map[billingId] = { label: 'Accounts',  boardLabel: 'Accounts Overview' };
  if (clientId)  map[clientId]  = { label: 'Clients',   boardLabel: 'Client Task Board' };
  const dataManagerId = verticals?.DATA_MANAGER?.id;
  if (dataManagerId) {
    map[dataManagerId] = { label: 'Data Manager', boardLabel: 'Data Sheet Board' };
    map['model_verification_board'] = { label: 'Data Manager', boardLabel: 'Model Verification Board' };
  }

  return map[activeVertical] || { label: verticals[activeVertical]?.label || '', boardLabel: 'Board' };
}

/**
 * resolveHeaderClickTarget(activeVertical, verticals, permissions)
 * Returns the navigation target when sub-sidebar header is clicked, or null.
 */
export function resolveHeaderClickTarget(activeVertical, verticals = {}, permissions = {}) {
  const hubId    = verticals?.CHARGING_HUBS?.id;
  const empId    = verticals?.EMPLOYEES?.id;
  const billingId = verticals?.BILLING?.id || 'BILLING';
  const clientId = verticals?.CLIENTS?.id;

  // Return to Employees Records Manager from any employee sub-view when permitted
  if (EMPLOYEE_VIEWS.includes(activeVertical) && permissions?.canAccessEmployees !== false) {
    return empId || null;
  }
  // Return to Billing Accounts overview when clicking the "Accounts" header button from any Billing sub-board
  if (BILLING_VIEWS.includes(activeVertical)) {
    return billingId;
  }
  if (CLIENT_VIEWS.includes(activeVertical)) return clientId || null;

  const isHubConfigView = (
    activeVertical === hubId ||
    activeVertical === 'hub_tasks' ||
    activeVertical === 'daily_hub_tasks' ||
    activeVertical === 'daily_task_templates'
  );
  if (isHubConfigView && permissions?.canAccessConfig) return 'hub_management';
  return null;
}

/**
 * Returns the title of the priority field (e.g., 'Remark Grade' or 'Priority')
 */
export function resolvePriorityTitle(verticalId) {
  if (verticalId === 'EMPLOYEES' || verticalId === 'employee_tasks') {
    return 'Remark Grade';
  }
  return 'Priority';
}

/**
 * Returns the mapped priority display value (e.g., 'Level 0' instead of 'Low')
 */
export function resolvePriorityLabel(priority, verticalId) {
  if (!priority) return '';
  if (verticalId === 'EMPLOYEES' || verticalId === 'employee_tasks') {
    return REMARK_GRADE_MAP[priority] || priority;
  }
  const up = priority.toUpperCase();
  if (up === 'URGENT') return 'UG';
  if (up === 'HIGH') return 'HI';
  if (up === 'MEDIUM' || up === 'NORMAL') return 'MM';
  if (up === 'LOW') return 'LO';
  return priority;
}

/**
 * Returns the modal title based on the active vertical and operation type
 */
export function resolveModalTitle(activeVertical, isEditing) {
  if (isEditing) {
    if (activeVertical === 'EMPLOYEES' || activeVertical === 'employee_tasks') {
      return 'Edit Remark';
    }
    return 'Edit Task';
  }

  if (activeVertical === 'EMPLOYEES' || activeVertical === 'employee_tasks') {
    return 'Add Remark';
  }
  if (activeVertical === 'escalation_tasks') {
    return 'Request Support';
  }
  return `Add New ${activeVertical?.replace('_', ' ')} Task`;
}

/**
 * Returns the label for the add button based on the vertical
 */
export function resolveAddButtonLabel(verticalId) {
  if (verticalId === 'EMPLOYEES' || verticalId === 'employee_tasks') {
    return 'Add Remark';
  }
  return 'Add Task';
}
