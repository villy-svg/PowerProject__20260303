import { describe, it, expect } from 'vitest';
import {
  parseMagicTaskInput,
  matchAssigneeQuery,
  getMentionQueryAtCursor,
  insertMentionAtCursor,
  buildMagicTaskPayload,
} from './parseMagicTaskInput';

const MOCK_CATALOG = {
  assignees: [
    { id: 'emp-raju', full_name: 'Raju Kumar', emp_code: 'EMP001', badge_id: '10', seniority_level: 3, manager_id: 'emp-mgr' },
    { id: 'emp-mgr', full_name: 'Vikram Singh', emp_code: 'EMP002', badge_id: '5', seniority_level: 7, manager_id: null },
    { id: 'emp-anita-1', full_name: 'Anita Sharma', emp_code: 'EMP003', badge_id: '12', seniority_level: 2, manager_id: 'emp-mgr' },
    { id: 'emp-anita-2', full_name: 'Anita Rao', emp_code: 'EMP004', badge_id: '15', seniority_level: 2, manager_id: 'emp-mgr' },
  ],
  hubs: [
    { id: 'hub-kia', name: 'KIA Hub', hub_code: 'KIA', city: 'Bangalore' },
    { id: 'hub-tsr', name: 'TSR Hub', hub_code: 'TSR', city: 'Bangalore' },
    { id: 'hub-hyd', name: 'HYD Hub', hub_code: 'HYD1', city: 'Hyderabad' },
    { id: 'hub-in', name: 'IN Short Hub', hub_code: 'IN', city: 'Bangalore' },
    { id: 'hub-multi-blr', name: 'MULTI', hub_code: 'MULTI-BANGALORE', city: 'Bangalore' },
  ],
  functions: [
    { name: 'Facility', function_code: 'FAC' },
    { name: 'Operations', function_code: 'OPS' },
  ],
};

describe('parseMagicTaskInput', () => {
  it('parses "@raju get water cleaning done in KIA, TSR hubs" accurately', () => {
    const draft = parseMagicTaskInput('@raju get water cleaning done in KIA, TSR hubs', MOCK_CATALOG);

    expect(draft.title).toBe('Get water cleaning done');
    expect(draft.assigneeIds).toEqual(['emp-raju']);
    expect(draft.hubIds).toEqual(['hub-kia', 'hub-tsr']);
    expect(draft.city).toBe('Bangalore');
    expect(draft.hasMixedCities).toBe(false);
    expect(draft.isMultiHub).toBe(true);
    expect(draft.priority).toBe('Medium');
    expect(draft.orchestrationPreview).toHaveLength(2);
    expect(draft.canSubmit).toBe(true);
  });

  it('extracts priority tokens and #function tags', () => {
    const draft = parseMagicTaskInput('@raju check inverter at KIA #FAC !urgent', MOCK_CATALOG);

    expect(draft.title).toBe('Check inverter');
    expect(draft.priority).toBe('Urgent');
    expect(draft.functionName).toBe('Facility');
    expect(draft.hubIds).toEqual(['hub-kia']);
    expect(draft.canSubmit).toBe(true);
  });

  it('does not falsely match lowercase 2-letter prepositions against 2-letter hub codes', () => {
    const draft = parseMagicTaskInput('@raju clean water tank in KIA', MOCK_CATALOG);

    expect(draft.hubIds).toEqual(['hub-kia']);
    expect(draft.hubIds).not.toContain('hub-in');
  });

  it('flags ambiguous @mentions and allows resolution via overrides', () => {
    const ambiguous = parseMagicTaskInput('@anita inspect charger in KIA', MOCK_CATALOG);

    expect(ambiguous.ambiguousMentions).toHaveLength(1);
    expect(ambiguous.ambiguousMentions[0].candidates).toHaveLength(2);
    expect(ambiguous.canSubmit).toBe(false);

    const resolved = parseMagicTaskInput('@anita inspect charger in KIA', MOCK_CATALOG, {
      resolvedMentions: { anita: 'emp-anita-2' },
    });
    expect(resolved.ambiguousMentions).toHaveLength(0);
    expect(resolved.assigneeIds).toEqual(['emp-anita-2']);
    expect(resolved.canSubmit).toBe(true);
  });

  it('tracks unresolved @mentions without crashing', () => {
    const draft = parseMagicTaskInput('@ghostperson clean KIA', MOCK_CATALOG);

    expect(draft.unresolvedMentions).toEqual(['@ghostperson']);
    expect(draft.assigneeIds).toEqual([]);
    expect(draft.title).toBe('Clean');
  });

  it('detects mixed cities across hubs', () => {
    const draft = parseMagicTaskInput('Audit power in KIA, HYD1', MOCK_CATALOG);

    expect(draft.hubIds).toEqual(['hub-kia', 'hub-hyd']);
    expect(draft.city).toBe('Bangalore');
    expect(draft.hasMixedCities).toBe(true);
  });

  it('disables submit when title is empty (only tokens typed)', () => {
    const draft = parseMagicTaskInput('@raju KIA TSR', MOCK_CATALOG);

    expect(draft.title).toBe('');
    expect(draft.canSubmit).toBe(false);
  });

  it('respects manual overrides for priority, removed hubs, and removed assignees', () => {
    const draft = parseMagicTaskInput('@raju clean water in KIA, TSR', MOCK_CATALOG, {
      priority: 'High',
      removedHubIds: ['hub-tsr'],
      removedAssigneeIds: ['emp-raju'],
    });

    expect(draft.priority).toBe('High');
    expect(draft.hubIds).toEqual(['hub-kia']);
    expect(draft.assigneeIds).toEqual([]);
  });
});

describe('mention cursor helpers', () => {
  it('detects active @mention query at cursor and inserts selected employee', () => {
    const input = 'Check @raj in KIA';
    const range = getMentionQueryAtCursor(input, 10);
    expect(range).toEqual({ query: 'raj', start: 6, end: 10 });

    const { text, nextCursor } = insertMentionAtCursor(input, range, MOCK_CATALOG.assignees[0]);
    expect(text).toBe('Check @Raju_Kumar in KIA');
    expect(nextCursor).toBe('Check @Raju_Kumar '.length);
  });

  it('matches assignees by first name before loose substrings', () => {
    const matches = matchAssigneeQuery('raju', MOCK_CATALOG.assignees);
    expect(matches.map((m) => m.id)).toEqual(['emp-raju']);
  });
});

describe('buildMagicTaskPayload', () => {
  it('builds a multi-hub payload with MULTI hub_id and orchestration_mapping', () => {
    const draft = parseMagicTaskInput('@raju get water cleaning done in KIA, TSR hubs', MOCK_CATALOG);
    const payload = buildMagicTaskPayload(draft, {
      activeVertical: 'hub_tasks',
      allHubs: MOCK_CATALOG.hubs,
      allEmployees: MOCK_CATALOG.assignees,
      multiHub: MOCK_CATALOG.hubs[4],
    });

    expect(payload.hub_id).toBe('hub-multi-blr');
    expect(payload.hub_ids).toEqual(['hub-kia', 'hub-tsr']);
    expect(payload.text).toBe('MULTI : Get water cleaning done');
    expect(payload.orchestration_mapping).toHaveLength(2);
    expect(payload.assigned_to).toEqual(['emp-raju']);
  });

  it('expands manager hierarchy and skips orchestration on escalation_tasks board', () => {
    const draft = parseMagicTaskInput('@raju water leakage at KIA', MOCK_CATALOG);
    const payload = buildMagicTaskPayload(draft, {
      activeVertical: 'escalation_tasks',
      allHubs: MOCK_CATALOG.hubs,
      allEmployees: MOCK_CATALOG.assignees,
    });

    // Vikram (badge 5) is manager of Raju (badge 10), so Vikram is leader at index 0
    expect(payload.assigned_to).toEqual(['emp-mgr', 'emp-raju']);
    expect(payload.orchestration_mapping).toEqual([]);
    expect(payload.text).toBe('KIA : Water leakage');
  });
});
