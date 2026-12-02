import { describe, it, expect } from 'vitest';
import { normalizeTask, mapTaskToRow } from './taskNormalizer';

describe('taskNormalizer', () => {
  describe('normalizeTask', () => {
    it('maps snake_case DB rows to camelCase app shape with joined relations', () => {
      const dbRow = {
        id: 'task-1',
        text: 'Inspect hub chargers',
        vertical_id: 'vert-ops',
        stage_id: 'REVIEW',
        priority: 'HIGH',
        description: 'Check all 4 bays',
        hub_id: 'hub-1',
        city: 'Bengaluru',
        function: 'Facility',
        parent_task_id: 'task-parent',
        task_board: '["Hubs Daily", "Ops"]',
        created_at: '2026-04-01T10:00:00Z',
        updated_at: '2026-04-02T10:00:00Z',
        created_by: 'user-1',
        last_updated_by: 'user-2',
        assignees: [
          { id: 'emp-1', full_name: 'Priya Sharma', badge_id: '001', employee_roles: { seniority_level: 8 } },
          { id: 'emp-2', full_name: 'Ravi Kumar', badge_id: '002', employee_roles: null },
        ],
        hubs: [
          { id: 'hub-1', name: 'Koramangala', hub_code: 'BLR-1', city: 'Bengaluru' },
          { id: 'hub-2', name: 'Indiranagar', hub_code: 'BLR-2', city: 'Bengaluru' },
        ],
        clients: [{ id: 'cli-1', name: 'Acme' }],
        employees: [{ id: 'emp-9', full_name: 'Target Emp' }],
        children: [{ id: 'child-1' }, { id: 'child-2' }],
        submissions: [
          { id: 'sub-1', submission_number: 1, submitted_by: 'user-a', status: 'rejected' },
          { id: 'sub-2', submission_number: 3, submitted_by: 'user-b', status: 'pending' },
          { id: 'sub-3', submission_number: 2, submitted_by: 'user-c', status: 'rejected' },
        ],
        metadata: { entity_links: { partner_id: ['part-1'], vendor_id: ['vend-1'] } },
      };

      const normalized = normalizeTask(dbRow);

      expect(normalized.verticalId).toBe('vert-ops');
      expect(normalized.stageId).toBe('REVIEW');
      expect(normalized.parentTask).toBe('task-parent');
      expect(normalized.isSubTask).toBe(true);
      expect(normalized.childCount).toBe(2);

      // Multi-assignee & seniority fallback
      expect(normalized.assigned_to).toEqual(['emp-1', 'emp-2']);
      expect(normalized.assigneeName).toBe('Priya Sharma, Ravi Kumar');
      expect(normalized.assigneeMeta[0].seniority_level).toBe(8);
      expect(normalized.assigneeMeta[1].seniority_level).toBe(1);

      // Multi-hub
      expect(normalized.hub_ids).toEqual(['hub-1', 'hub-2']);
      expect(normalized.hubNames).toEqual(['Koramangala', 'Indiranagar']);
      expect(normalized.hubCodes).toEqual(['BLR-1', 'BLR-2']);

      // task_board JSON parsing & isDailyTask flag
      expect(normalized.task_board).toEqual(['Hubs Daily', 'Ops']);
      expect(normalized.isDailyTask).toBe(true);

      // Latest submission picked by highest submission_number
      expect(normalized.latestSubmission.id).toBe('sub-2');
      expect(normalized.submissions).toHaveLength(3);
      expect(normalized.submissionBy).toBe('user-b');

      // Entity links
      expect(normalized.client_id).toEqual(['cli-1']);
      expect(normalized.employee_id).toEqual(['emp-9']);
      expect(normalized.partner_id).toEqual(['part-1']);
      expect(normalized.vendor_id).toEqual(['vend-1']);
    });

    it('handles scalar/null task_board, missing joins, and metadata fallbacks safely', () => {
      const minimalRow = {
        id: 'task-2',
        text: 'Simple task',
        vertical_id: 'v-1',
        stage_id: 'BACKLOG',
        assigned_to: 'emp-solo',
        task_board: 'Hubs Daily',
        metadata: {
          entity_links: { client_id: ['cli-meta'], employee_id: ['emp-meta'] },
          submission_by: 'user-meta',
        },
      };

      const normalized = normalizeTask(minimalRow);
      expect(normalized.assigned_to).toEqual(['emp-solo']);
      expect(normalized.task_board).toEqual(['Hubs Daily']);
      expect(normalized.isDailyTask).toBe(true);
      expect(normalized.isSubTask).toBe(false);
      expect(normalized.childCount).toBe(0);
      expect(normalized.latestSubmission).toBeNull();
      expect(normalized.submissionBy).toBe('user-meta');
      expect(normalized.client_id).toEqual(['cli-meta']);
      expect(normalized.employee_id).toEqual(['emp-meta']);

      const nullBoard = normalizeTask({ id: 'task-3', task_board: null });
      expect(nullBoard.task_board).toEqual([]);
      expect(nullBoard.isDailyTask).toBe(false);
    });
  });

  describe('mapTaskToRow', () => {
    it('maps camelCase app task back to DB snake_case contract', () => {
      const row = mapTaskToRow({
        text: 'Audit fleet',
        verticalId: 'v-1',
        stageId: 'IN_PROGRESS',
        hub_id: '',
        assigned_to: ['emp-primary', 'emp-secondary'],
        parentTask: 'parent-1',
        lastUpdatedBy: 'user-7',
        task_board: ['Ops'],
        client_id: 'cli-1',
        partner_id: ['part-1'],
        submissionBy: 'user-7',
        metadata: { customFlag: true },
      });

      expect(row.vertical_id).toBe('v-1');
      expect(row.stage_id).toBe('IN_PROGRESS');
      expect(row.hub_id).toBeNull();
      expect(row.assigned_to).toBe('emp-primary');
      expect(row.parent_task_id).toBe('parent-1');
      expect(row.last_updated_by).toBe('user-7');
      expect(row.metadata).toEqual({
        customFlag: true,
        entity_links: {
          client_id: ['cli-1'],
          partner_id: ['part-1'],
          vendor_id: [],
          employee_id: [],
        },
        submission_by: 'user-7',
      });
    });
  });
});
