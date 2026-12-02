import { describe, it, expect, vi } from 'vitest';
import { hierarchyUtils, MAX_HIERARCHY_DEPTH } from './hierarchyUtils';

describe('hierarchyUtils', () => {
  const flatOrg = [
    { id: 'ceo', parent_id: null, name: 'CEO' },
    { id: 'vp-b', parent_id: 'ceo', name: 'VP Beta' },
    { id: 'vp-a', parent_id: 'ceo', name: 'VP Alpha' },
    { id: 'mgr-1', parent_id: 'vp-a', name: 'Manager 1' },
    { id: 'ic-1', parent_id: 'mgr-1', name: 'IC 1' },
  ];

  describe('buildTree', () => {
    it('builds nested tree structures and treats missing parents as roots', () => {
      const data = [
        ...flatOrg,
        { id: 'orphan', parent_id: 'non-existent', name: 'Orphan' },
      ];
      const roots = hierarchyUtils.buildTree(data);

      expect(roots).toHaveLength(2);
      expect(roots[0].id).toBe('ceo');
      expect(roots[0].children).toHaveLength(2);
      expect(roots[0].children[1].children[0].children[0].id).toBe('ic-1');
      expect(roots[1].id).toBe('orphan');
    });
  });

  describe('getAncestors & getDescendants', () => {
    it('returns ancestors root-most first and all nested descendants', () => {
      const ancestors = hierarchyUtils.getAncestors(flatOrg, 'ic-1');
      expect(ancestors.map(n => n.id)).toEqual(['ceo', 'vp-a', 'mgr-1']);

      const descendants = hierarchyUtils.getDescendants(flatOrg, 'ceo');
      expect(descendants.map(n => n.id)).toEqual(['vp-b', 'vp-a', 'mgr-1', 'ic-1']);

      expect(hierarchyUtils.getDescendants(null, 'ceo')).toEqual([]);
      expect(hierarchyUtils.getDescendants(flatOrg, 'ceo', 'id', 'parent_id', 0)).toEqual([]);
    });

    it('terminates safely on cyclic graphs and respects MAX_HIERARCHY_DEPTH', () => {
      const cyclic = [
        { id: 'a', parent_id: 'b' },
        { id: 'b', parent_id: 'a' },
      ];
      expect(hierarchyUtils.getAncestors(cyclic, 'a').map(n => n.id)).toEqual(['b']);
      expect(hierarchyUtils.getDescendants(cyclic, 'a').map(n => n.id)).toEqual(['b']);

      // Build a chain deeper than MAX_HIERARCHY_DEPTH (10)
      const deepChain = Array.from({ length: 15 }, (_, idx) => ({
        id: `n-${idx}`,
        parent_id: idx === 0 ? null : `n-${idx - 1}`,
      }));
      expect(hierarchyUtils.getAncestors(deepChain, 'n-14')).toHaveLength(MAX_HIERARCHY_DEPTH);
      expect(hierarchyUtils.getDescendants(deepChain, 'n-0')).toHaveLength(MAX_HIERARCHY_DEPTH);
    });
  });

  describe('detectCycle', () => {
    it('flags self-parenting and descendant-parenting, allows valid reparenting', () => {
      expect(hierarchyUtils.detectCycle(flatOrg, 'vp-a', 'vp-a')).toBe(true);
      expect(hierarchyUtils.detectCycle(flatOrg, 'vp-a', 'ic-1')).toBe(true);
      expect(hierarchyUtils.detectCycle(flatOrg, 'ic-1', 'vp-b')).toBe(false);
      expect(hierarchyUtils.detectCycle(flatOrg, 'ic-1', null)).toBe(false);
    });
  });

  describe('sortByHierarchy', () => {
    it('flattens in DFS order with depth metadata and optional sibling sortFn', () => {
      const sorted = hierarchyUtils.sortByHierarchy(
        flatOrg,
        'id',
        'parent_id',
        (a, b) => a.name.localeCompare(b.name)
      );

      expect(sorted.map(n => `${n.id}@${n.depth}`)).toEqual([
        'ceo@0',
        'vp-a@1',
        'mgr-1@2',
        'ic-1@3',
        'vp-b@1',
      ]);
    });
  });

  describe('walkAncestors & areAncestorsExpanded', () => {
    const taskChain = [
      { id: 't-root', parentTask: null },
      { id: 't-mid', parentTask: 't-root' },
      { id: 't-leaf', parentTask: 't-mid' },
    ];
    const taskMap = new Map(taskChain.map(t => [t.id, t]));

    it('walks ancestors via Map or Array and supports early stop on false', () => {
      const visited = [];
      hierarchyUtils.walkAncestors(taskChain[2], taskMap, (parent, depth) => {
        visited.push(`${parent.id}:${depth}`);
      });
      expect(visited).toEqual(['t-mid:1', 't-root:2']);

      const stopSpy = vi.fn(() => false);
      hierarchyUtils.walkAncestors(taskChain[2], taskChain, stopSpy);
      expect(stopSpy).toHaveBeenCalledTimes(1);
      expect(stopSpy).toHaveBeenCalledWith(taskChain[1], 1);
    });

    it('checks whether every ancestor is expanded and handles cycles safely', () => {
      expect(hierarchyUtils.areAncestorsExpanded(taskChain[2], taskMap, new Set(['t-root', 't-mid']))).toBe(true);
      expect(hierarchyUtils.areAncestorsExpanded(taskChain[2], taskMap, new Set(['t-mid']))).toBe(false);
      expect(hierarchyUtils.areAncestorsExpanded(taskChain[0], taskMap, new Set())).toBe(true);

      const cyclicMap = new Map([
        ['x', { id: 'x', parentTask: 'y' }],
        ['y', { id: 'y', parentTask: 'x' }],
      ]);
      expect(hierarchyUtils.areAncestorsExpanded(cyclicMap.get('x'), cyclicMap, new Set(['x', 'y']))).toBe(true);
    });

    it('buildTree recovers cyclic subgraphs without dropping nodes or looping', () => {
      const cyclic = [
        { id: 'a', manager_id: 'b' },
        { id: 'b', manager_id: 'a' },
        { id: 'c', manager_id: 'b' },
      ];
      const roots = hierarchyUtils.buildTree(cyclic, 'id', 'manager_id');
      expect(roots.length).toBe(1);
      const ids = [];
      const collect = (nodes) => nodes.forEach(n => { ids.push(n.id); collect(n.children || []); });
      collect(roots);
      expect(ids.sort()).toEqual(['a', 'b', 'c']);
    });
  });
});
