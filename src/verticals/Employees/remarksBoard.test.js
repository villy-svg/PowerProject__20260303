import { describe, it, expect } from 'vitest';
import {
  groupRemarksByEmployee,
  groupRemarksByEmployeeStatus,
  getRemarkStatusSortRank,
} from './remarksBoard';

const makeTask = (id, assignedTo, priority = 'Low', assigneeName = '') => ({
  id,
  assigned_to: assignedTo ? [assignedTo] : [],
  priority,
  assigneeName,
});

describe('remarksBoard status grouping', () => {
  it('orders status sections logically with Active on top: Active → On Hold → Pre-Joining → Inactive → Unassigned', () => {
    const statusMap = {
      'emp-inactive': { name: 'Zara Inactive', status: 'Inactive', isActive: false },
      'emp-pre': { name: 'Priya PreJoining', status: 'Pre-Joining', isActive: false },
      'emp-hold': { name: 'Omar OnHold', status: 'On Hold', isActive: false },
      'emp-active': { name: 'Asha Active', status: 'Active', isActive: true },
    };

    const tasks = [
      makeTask('t1', null, 'Urgent'),
      makeTask('t2', 'emp-inactive', 'Urgent'),
      makeTask('t3', 'emp-pre', 'High'),
      makeTask('t4', 'emp-hold', 'Medium'),
      makeTask('t5', 'emp-active', 'Low'),
    ];

    const sections = groupRemarksByEmployeeStatus(tasks, statusMap);
    expect(sections.map((s) => s.statusKey)).toEqual([
      'Active',
      'On Hold',
      'Pre-Joining',
      'Inactive',
      'Unassigned',
    ]);
    expect(sections[0].badgeClass).toContain('badge-success');
    expect(sections[1].badgeClass).toContain('badge-warning');
    expect(sections[2].badgeClass).toContain('badge-info');
    expect(sections[3].badgeClass).toContain('badge-danger');
    expect(sections[4].badgeClass).toBe('badge-base');
  });

  it('places custom DB statuses in logical capability-driven tiers', () => {
    const noticeDef = {
      code: 'Notice Period',
      label: 'Notice Period',
      allows_login: true,
      is_default_visible: true,
      sort_order: 15,
      badge_variant: 'warning',
    };
    const terminatedDef = {
      code: 'Terminated',
      label: 'Terminated',
      allows_login: false,
      is_default_visible: false,
      sort_order: 40,
      badge_variant: 'danger',
    };

    const statusMap = {
      'e-term': { name: 'Tom', status: 'Terminated', isActive: false, statusDef: terminatedDef },
      'e-inact': { name: 'Ian', status: 'Inactive', isActive: false },
      'e-hold': { name: 'Hana', status: 'On Hold', isActive: false },
      'e-notice': { name: 'Nia', status: 'Notice Period', isActive: false, statusDef: noticeDef },
      'e-act': { name: 'Amy', status: 'Active', isActive: true },
    };

    const tasks = [
      makeTask('t1', 'e-term', 'Low'),
      makeTask('t2', 'e-inact', 'Low'),
      makeTask('t3', 'e-hold', 'Low'),
      makeTask('t4', 'e-notice', 'Low'),
      makeTask('t5', 'e-act', 'Low'),
    ];

    const sections = groupRemarksByEmployeeStatus(tasks, statusMap);
    expect(sections.map((s) => s.statusKey)).toEqual([
      'Active',
      'Notice Period',
      'On Hold',
      'Inactive',
      'Terminated',
    ]);
  });

  it('orders employees within each status section by highest remark severity then A→Z', () => {
    const statusMap = {
      e1: { name: 'Charlie', status: 'Active', isActive: true },
      e2: { name: 'Alice', status: 'Active', isActive: true },
      e3: { name: 'Bob', status: 'Active', isActive: true },
    };

    const tasks = [
      makeTask('t1', 'e1', 'Low'),
      makeTask('t2', 'e2', 'High'),
      makeTask('t3', 'e3', 'Urgent'),
    ];

    const sections = groupRemarksByEmployeeStatus(tasks, statusMap);
    expect(sections).toHaveLength(1);
    expect(sections[0].totalRemarks).toBe(3);
    expect(sections[0].employees.map((e) => e.label)).toEqual(['Bob', 'Alice', 'Charlie']);
  });

  it('supports legacy statusMap shape ({ name, isActive }) and unknown employee IDs safely', () => {
    const legacyStatusMap = {
      e1: { name: 'Active Legacy', isActive: true },
      e2: { name: 'Inactive Legacy', isActive: false },
    };

    const tasks = [
      makeTask('t1', 'e2', 'Low'),
      makeTask('t2', 'e1', 'Low'),
      makeTask('t3', 'e-unloaded', 'Low', 'Unloaded Emp'),
    ];

    const sections = groupRemarksByEmployeeStatus(tasks, legacyStatusMap);
    expect(sections.map((s) => s.statusKey)).toEqual(['Active', 'Inactive']);
    expect(sections[0].employees.map((e) => e.label)).toEqual(['Active Legacy', 'Unloaded Emp']);
    expect(sections[1].employees.map((e) => e.label)).toEqual(['Inactive Legacy']);
  });

  it('omits empty status sections and returns empty array for no tasks', () => {
    expect(groupRemarksByEmployeeStatus([], {})).toEqual([]);
    expect(groupRemarksByEmployee([], {})).toEqual([]);
  });

  it('ranks Active ahead of Pre-Joining even though Pre-Joining has lower DB sort_order', () => {
    const activeRank = getRemarkStatusSortRank('Active');
    const preJoiningRank = getRemarkStatusSortRank('Pre-Joining');
    const onHoldRank = getRemarkStatusSortRank('On Hold');
    const inactiveRank = getRemarkStatusSortRank('Inactive');

    expect(activeRank.tier).toBeLessThan(onHoldRank.tier);
    expect(onHoldRank.tier).toBeLessThan(preJoiningRank.tier);
    expect(preJoiningRank.tier).toBeLessThan(inactiveRank.tier);
  });
});
