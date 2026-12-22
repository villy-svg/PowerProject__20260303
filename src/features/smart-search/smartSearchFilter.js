/**
 * smartSearchFilter.js
 * Pure, deterministic smart-search query parser and contextual matcher
 * for Task Boards and all Records Management views.
 *
 * Supported tokens:
 *  - @name         → Assignee (tasks) or person name/code/email (records)
 *  - !urgent/!high/!medium/!low → Task priority (or remark grade)
 *  - #tag          → Hub code, function, department, role, category, or status tag
 *  - key:value     → Explicit attribute filter (hub:, city:, status:, stage:, role:, dept:, fn:)
 *  - plain words   → Multi-term AND matching across all contextual fields
 */

const PRIORITY_ALIASES = {
  urgent: 'urgent',
  p0: 'urgent',
  high: 'high',
  p1: 'high',
  medium: 'medium',
  med: 'medium',
  p2: 'medium',
  low: 'low',
  p3: 'low',
};

const FIELD_KEY_ALIASES = {
  hub: 'hub',
  city: 'city',
  status: 'status',
  stage: 'stage',
  role: 'role',
  dept: 'dept',
  department: 'dept',
  fn: 'function',
  function: 'function',
  priority: 'priority',
};

const toLower = (val) => (val === null || val === undefined ? '' : String(val).trim().toLowerCase());

/**
 * Parses a raw search string into structured tokens + free-text terms.
 */
export function parseSmartSearchQuery(rawQuery = '') {
  const raw = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  const fieldFilters = {
    hub: [],
    city: [],
    status: [],
    stage: [],
    role: [],
    dept: [],
    function: [],
  };

  if (!raw) {
    return {
      raw: '',
      isActive: false,
      mentions: [],
      priorities: [],
      tags: [],
      fieldFilters,
      terms: [],
      chips: [],
    };
  }

  const mentions = [];
  const priorities = [];
  const tags = [];
  const terms = [];
  const chips = [];

  const tokens = raw.split(/\s+/).filter(Boolean);

  for (const token of tokens) {
    // 1. @mention
    if (token.startsWith('@') && token.length > 1) {
      const val = token.slice(1).replace(/_/g, ' ').trim().toLowerCase();
      if (val) {
        mentions.push(val);
        chips.push({ type: 'mention', label: `@${val}` });
      }
      continue;
    }

    // 2. !priority
    if (token.startsWith('!') && token.length > 1) {
      const mapped = PRIORITY_ALIASES[token.slice(1).toLowerCase()];
      if (mapped) {
        if (!priorities.includes(mapped)) priorities.push(mapped);
        chips.push({ type: 'priority', label: mapped.toUpperCase() });
        continue;
      }
    }

    // 3. #tag
    if (token.startsWith('#') && token.length > 1) {
      const val = token.slice(1).replace(/_/g, ' ').trim().toLowerCase();
      if (val) {
        tags.push(val);
        chips.push({ type: 'tag', label: `#${val}` });
      }
      continue;
    }

    // 4. key:value
    const colonIdx = token.indexOf(':');
    if (colonIdx > 0 && colonIdx < token.length - 1) {
      const rawKey = token.slice(0, colonIdx).toLowerCase();
      const canonicalKey = FIELD_KEY_ALIASES[rawKey];
      const rawVal = token.slice(colonIdx + 1).replace(/_/g, ' ').trim().toLowerCase();
      if (canonicalKey && rawVal) {
        if (canonicalKey === 'priority') {
          const mapped = PRIORITY_ALIASES[rawVal] || rawVal;
          if (!priorities.includes(mapped)) priorities.push(mapped);
          chips.push({ type: 'priority', label: mapped.toUpperCase() });
        } else {
          fieldFilters[canonicalKey].push(rawVal);
          chips.push({ type: 'field', label: `${canonicalKey}:${rawVal}` });
        }
        continue;
      }
    }

    // 5. Free-text term
    const cleanTerm = token.replace(/^[,.;]+|[,.;]+$/g, '').toLowerCase();
    if (cleanTerm) {
      terms.push(cleanTerm);
    }
  }

  return {
    raw,
    isActive: true,
    mentions,
    priorities,
    tags,
    fieldFilters,
    terms,
    chips,
  };
}

/**
 * Extracts normalized searchable strings from a task object (tolerant of both
 * camelCase normalized tasks and raw snake_case fields).
 */
function extractTaskFields(task) {
  const hubItems = Array.isArray(task?.hubData) ? task.hubData : [];
  const hubStrings = [
    task?.hub_code,
    task?.hubCode,
    task?.hubName,
    task?.hub_name,
    ...hubItems.flatMap((h) => [h?.hub_code, h?.name, h?.city]),
  ]
    .map(toLower)
    .filter(Boolean);

  const cityStrings = [
    task?.city,
    ...hubItems.map((h) => h?.city),
  ]
    .map(toLower)
    .filter(Boolean);

  const assigneeDetails = Array.isArray(task?.assigneeDetails) ? task.assigneeDetails : [];
  const assigneeNames = Array.isArray(task?.assigneeNames) ? task.assigneeNames : [];
  const assignedToNames = Array.isArray(task?.assigned_to_names) ? task.assigned_to_names : [];
  const employeeList = Array.isArray(task?.employees) ? task.employees : [];

  const assigneeStrings = [
    ...assigneeNames,
    ...assignedToNames,
    ...assigneeDetails.flatMap((a) => [a?.full_name, a?.name, a?.emp_code, a?.badge_id, a?.email]),
    ...employeeList.flatMap((e) => [e?.full_name, e?.name, e?.emp_code]),
    task?.assigneeName,
    task?.createdByName,
  ]
    .map(toLower)
    .filter(Boolean);

  const text = toLower(task?.text);
  const description = toLower(task?.description);
  const priority = toLower(task?.priority);
  const stage = toLower(task?.stageId || task?.stage_id);
  const fn = toLower(task?.function);

  const haystack = [
    text,
    description,
    priority,
    stage,
    fn,
    ...hubStrings,
    ...cityStrings,
    ...assigneeStrings,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    text,
    description,
    priority,
    stage,
    fn,
    hubStrings,
    cityStrings,
    assigneeStrings,
    haystack,
  };
}

/**
 * Checks whether a single task satisfies a parsed smart search query.
 */
export function matchesTaskSmartSearch(task, parsed) {
  if (!parsed?.isActive) return true;
  if (!task) return false;

  const fields = extractTaskFields(task);

  if (parsed.priorities.length > 0) {
    const matchesPrio = parsed.priorities.some((p) => fields.priority === p || fields.priority.includes(p));
    if (!matchesPrio) return false;
  }

  if (parsed.mentions.length > 0) {
    const assigneeHaystack = fields.assigneeStrings.join(' ');
    for (const mention of parsed.mentions) {
      if (!assigneeHaystack.includes(mention) && !fields.text.includes(mention)) {
        return false;
      }
    }
  }

  if (parsed.tags.length > 0) {
    const tagHaystack = [...fields.hubStrings, ...fields.cityStrings, fields.fn, fields.stage, fields.text].join(' ');
    for (const tag of parsed.tags) {
      if (!tagHaystack.includes(tag)) return false;
    }
  }

  if (parsed.fieldFilters.hub.length > 0) {
    const hubHaystack = [...fields.hubStrings, fields.text].join(' ');
    if (!parsed.fieldFilters.hub.every((h) => hubHaystack.includes(h))) return false;
  }

  if (parsed.fieldFilters.city.length > 0) {
    const cityHaystack = fields.cityStrings.join(' ');
    if (!parsed.fieldFilters.city.every((c) => cityHaystack.includes(c))) return false;
  }

  if (parsed.fieldFilters.stage.length > 0) {
    if (!parsed.fieldFilters.stage.every((s) => fields.stage.includes(s))) return false;
  }

  if (parsed.fieldFilters.function.length > 0) {
    if (!parsed.fieldFilters.function.every((f) => fields.fn.includes(f))) return false;
  }

  if (parsed.terms.length > 0) {
    for (const term of parsed.terms) {
      if (!fields.haystack.includes(term)) return false;
    }
  }

  return true;
}

/**
 * Filters a list of tasks using smart search query.
 */
export function filterTasksBySmartSearch(tasks = [], rawQuery = '') {
  const parsed = parseSmartSearchQuery(rawQuery);
  if (!parsed.isActive) return tasks;
  return (tasks || []).filter((t) => matchesTaskSmartSearch(t, parsed));
}

/**
 * Extracts normalized searchable strings from any management record
 * (Employee, Attendance row, Hub, Hub Function, User, Department, Role, Rule, Tutorial).
 */
function extractRecordFields(rec, extraValues = []) {
  const personStrings = [
    rec?.full_name,
    rec?.name,
    rec?.emp_code,
    rec?.badge_id,
    rec?.email,
    rec?.phone,
    rec?.contact_name,
  ]
    .map(toLower)
    .filter(Boolean);

  const hubStrings = [
    rec?.hub_code,
    rec?.hub_name,
    rec?.hubName,
    rec?.hubs?.hub_code,
    rec?.hubs?.name,
    rec?.hub?.hub_code,
    rec?.hub?.name,
  ]
    .map(toLower)
    .filter(Boolean);

  const cityStrings = [
    rec?.city,
    rec?.hubs?.city,
    rec?.hub?.city,
  ]
    .map(toLower)
    .filter(Boolean);

  const roleStrings = [
    rec?.role_code,
    rec?.role_name,
    rec?.role_id,
    rec?.employee_roles?.role_code,
    rec?.employee_roles?.name,
    rec?.role?.name,
    rec?.role?.role_code,
  ]
    .map(toLower)
    .filter(Boolean);

  const deptStrings = [
    rec?.dept_code,
    rec?.dept_name,
    rec?.department,
    rec?.departments?.dept_code,
    rec?.departments?.name,
  ]
    .map(toLower)
    .filter(Boolean);

  const statusStrings = [
    rec?.status,
    rec?.attendance_status,
    rec?.account_status,
    rec?.is_active === false ? 'inactive' : (rec?.is_active === true ? 'active' : ''),
  ]
    .map(toLower)
    .filter(Boolean);

  const otherStrings = [
    rec?.title,
    rec?.description,
    rec?.category,
    rec?.search_text,
    rec?.function_code,
    rec?.company_name,
    rec?.address,
    ...(Array.isArray(extraValues) ? extraValues : []),
  ]
    .map(toLower)
    .filter(Boolean);

  const haystack = [
    ...personStrings,
    ...hubStrings,
    ...cityStrings,
    ...roleStrings,
    ...deptStrings,
    ...statusStrings,
    ...otherStrings,
  ].join(' ');

  return {
    personStrings,
    hubStrings,
    cityStrings,
    roleStrings,
    deptStrings,
    statusStrings,
    otherStrings,
    haystack,
  };
}

/**
 * Checks whether a single management record satisfies a parsed smart search query.
 */
export function matchesRecordSmartSearch(record, parsed, extraValues = []) {
  if (!parsed?.isActive) return true;
  if (!record) return false;

  const fields = extractRecordFields(record, extraValues);

  if (parsed.mentions.length > 0) {
    const personHaystack = fields.personStrings.join(' ');
    for (const mention of parsed.mentions) {
      if (!personHaystack.includes(mention)) return false;
    }
  }

  if (parsed.tags.length > 0) {
    const tagHaystack = [
      ...fields.hubStrings,
      ...fields.roleStrings,
      ...fields.deptStrings,
      ...fields.statusStrings,
      ...fields.otherStrings,
    ].join(' ');
    for (const tag of parsed.tags) {
      if (!tagHaystack.includes(tag)) return false;
    }
  }

  if (parsed.fieldFilters.hub.length > 0) {
    const hubHaystack = [...fields.hubStrings, ...fields.personStrings].join(' ');
    if (!parsed.fieldFilters.hub.every((h) => hubHaystack.includes(h))) return false;
  }

  if (parsed.fieldFilters.city.length > 0) {
    const cityHaystack = fields.cityStrings.join(' ');
    if (!parsed.fieldFilters.city.every((c) => cityHaystack.includes(c))) return false;
  }

  if (parsed.fieldFilters.status.length > 0) {
    const matchesStatus = parsed.fieldFilters.status.every((target) =>
      fields.statusStrings.some((s) => s === target || s.startsWith(target))
    );
    if (!matchesStatus) return false;
  }

  if (parsed.fieldFilters.role.length > 0) {
    const roleHaystack = fields.roleStrings.join(' ');
    if (!parsed.fieldFilters.role.every((r) => roleHaystack.includes(r))) return false;
  }

  if (parsed.fieldFilters.dept.length > 0) {
    const deptHaystack = fields.deptStrings.join(' ');
    if (!parsed.fieldFilters.dept.every((d) => deptHaystack.includes(d))) return false;
  }

  if (parsed.terms.length > 0) {
    for (const term of parsed.terms) {
      if (!fields.haystack.includes(term)) return false;
    }
  }

  return true;
}

/**
 * Filters a list of management records using smart search query.
 */
export function filterRecordsBySmartSearch(records = [], rawQuery = '', getExtraValues = null) {
  const parsed = parseSmartSearchQuery(rawQuery);
  if (!parsed.isActive) return records;
  return (records || []).filter((rec) =>
    matchesRecordSmartSearch(rec, parsed, typeof getExtraValues === 'function' ? getExtraValues(rec) : [])
  );
}
