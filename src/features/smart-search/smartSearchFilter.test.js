import { describe, it, expect } from 'vitest';
import {
  parseSmartSearchQuery,
  filterTasksBySmartSearch,
  filterRecordsBySmartSearch,
} from './smartSearchFilter';

const SAMPLE_TASKS = [
  {
    id: 't-1',
    text: 'KIA : Get water cleaning done',
    description: 'Clean overhead tank',
    priority: 'High',
    stageId: 'IN_PROGRESS',
    function: 'Facility',
    city: 'Bangalore',
    hubData: [{ hub_code: 'KIA', name: 'KIA Hub', city: 'Bangalore' }],
    assigneeNames: ['Raju Kumar'],
  },
  {
    id: 't-2',
    text: 'TSR : Inspect inverter unit',
    description: 'Routine check',
    priority: 'Medium',
    stageId: 'REVIEW',
    function: 'Operations',
    city: 'Bangalore',
    hubData: [{ hub_code: 'TSR', name: 'TSR Hub', city: 'Bangalore' }],
    assigneeNames: ['Anita Sharma'],
  },
  {
    id: 't-3',
    text: 'HYD1 : Replace charger cable',
    description: 'Urgent bay 2 failure',
    priority: 'Urgent',
    stageId: 'BACKLOG',
    function: 'Maintenance',
    city: 'Hyderabad',
    hubData: [{ hub_code: 'HYD1', name: 'Hyderabad Hub', city: 'Hyderabad' }],
    assigneeNames: ['Raju Kumar'],
  },
];

const SAMPLE_EMPLOYEES = [
  {
    id: 'e-1',
    full_name: 'Raju Kumar',
    emp_code: 'PP-101',
    status: 'Active',
    hub_code: 'KIA',
    role_code: 'SUP',
    dept_code: 'OPS',
    hubs: { hub_code: 'KIA', name: 'KIA Hub', city: 'Bangalore' },
  },
  {
    id: 'e-2',
    full_name: 'Anita Sharma',
    emp_code: 'PP-102',
    status: 'Inactive',
    hub_code: 'TSR',
    role_code: 'MGR',
    dept_code: 'HR',
    hubs: { hub_code: 'TSR', name: 'TSR Hub', city: 'Bangalore' },
  },
];

describe('parseSmartSearchQuery', () => {
  it('extracts @mentions, !priority, #tags, key:value filters, and free-text terms', () => {
    const parsed = parseSmartSearchQuery('@raju !high #facility city:bangalore water cleaning');

    expect(parsed.isActive).toBe(true);
    expect(parsed.mentions).toEqual(['raju']);
    expect(parsed.priorities).toEqual(['high']);
    expect(parsed.tags).toEqual(['facility']);
    expect(parsed.fieldFilters.city).toEqual(['bangalore']);
    expect(parsed.terms).toEqual(['water', 'cleaning']);
    expect(parsed.chips).toHaveLength(4);
  });

  it('returns inactive result for empty or whitespace queries', () => {
    expect(parseSmartSearchQuery('   ').isActive).toBe(false);
    expect(parseSmartSearchQuery('').isActive).toBe(false);
  });
});

describe('filterTasksBySmartSearch', () => {
  it('filters tasks by combined @assignee, hub code, and !priority tokens', () => {
    const res = filterTasksBySmartSearch(SAMPLE_TASKS, '@raju KIA !high');
    expect(res.map((t) => t.id)).toEqual(['t-1']);
  });

  it('supports multi-term AND search across title, hub, and assignee', () => {
    const res = filterTasksBySmartSearch(SAMPLE_TASKS, 'raju hyderabad cable');
    expect(res.map((t) => t.id)).toEqual(['t-3']);
  });

  it('supports explicit stage: and hub: field filters', () => {
    const res = filterTasksBySmartSearch(SAMPLE_TASKS, 'stage:review hub:TSR');
    expect(res.map((t) => t.id)).toEqual(['t-2']);
  });

  it('returns original array reference when query is empty', () => {
    expect(filterTasksBySmartSearch(SAMPLE_TASKS, '')).toBe(SAMPLE_TASKS);
  });
});

describe('filterRecordsBySmartSearch', () => {
  it('filters employee records contextually by hub, status, @mention, and #role', () => {
    expect(filterRecordsBySmartSearch(SAMPLE_EMPLOYEES, 'KIA status:active').map((e) => e.id)).toEqual(['e-1']);
    expect(filterRecordsBySmartSearch(SAMPLE_EMPLOYEES, '@anita #MGR').map((e) => e.id)).toEqual(['e-2']);
    expect(filterRecordsBySmartSearch(SAMPLE_EMPLOYEES, 'PP-101 bangalore').map((e) => e.id)).toEqual(['e-1']);
  });

  it('handles records with null/undefined fields without crashing', () => {
    const sparse = [{ id: 'x-1', name: null, status: undefined }];
    expect(filterRecordsBySmartSearch(sparse, 'test')).toEqual([]);
  });
});
