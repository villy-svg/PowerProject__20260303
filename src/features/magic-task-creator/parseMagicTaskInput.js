import { orchestrationService } from '../../services/tasks/orchestrationService';
import { taskUtils } from '../../utils/taskUtils';

const PRIORITY_TOKENS = [
  { regex: /(?:^|\s)!(urgent|p0)\b/gi, value: 'Urgent' },
  { regex: /(?:^|\s)!(high|p1)\b/gi, value: 'High' },
  { regex: /(?:^|\s)!(medium|med|p2)\b/gi, value: 'Medium' },
  { regex: /(?:^|\s)!(low|p3)\b/gi, value: 'Low' },
  { regex: /\b(urgent\s+priority|high\s+priority|medium\s+priority|low\s+priority)\b/gi, value: null },
];

const PRIORITY_WORD_MAP = {
  urgent: 'Urgent',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

const escapeRegex = (str) => String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Matches a single @mention query against assignable employees.
 * Uses tiered matching so exact / first-name matches win over loose substrings.
 */
export function matchAssigneeQuery(query, assignees = []) {
  const q = (query || '').trim().toLowerCase();
  if (!q || !Array.isArray(assignees) || assignees.length === 0) return [];

  // Tier 1: Exact full name, emp_code, or badge_id
  const exact = assignees.filter((emp) => {
    const full = (emp.full_name || '').trim().toLowerCase();
    const code = (emp.emp_code || '').trim().toLowerCase();
    const badge = String(emp.badge_id || '').trim().toLowerCase();
    return full === q || (code && code === q) || (badge && badge === q);
  });
  if (exact.length > 0) return exact;

  // Tier 2: Exact first-name match (e.g. @raju -> "Raju Kumar")
  const firstExact = assignees.filter((emp) => {
    const first = (emp.full_name || '').trim().toLowerCase().split(/\s+/)[0];
    return first === q;
  });
  if (firstExact.length > 0) return firstExact;

  // Tier 3: Prefix match on full name or any word in name
  const prefix = assignees.filter((emp) => {
    const full = (emp.full_name || '').trim().toLowerCase();
    if (full.startsWith(q)) return true;
    return full.split(/\s+/).some((part) => part.startsWith(q));
  });
  if (prefix.length > 0) return prefix;

  // Tier 4: Substring match on full name or email
  return assignees.filter((emp) => {
    const full = (emp.full_name || '').trim().toLowerCase();
    const email = (emp.email || '').trim().toLowerCase();
    return full.includes(q) || email.includes(q);
  });
}

/**
 * Detects if the text cursor is currently inside an active `@mention` token.
 * Returns { query, start, end } or null.
 */
export function getMentionQueryAtCursor(text = '', cursorPos = 0) {
  if (typeof text !== 'string') return null;
  const safeCursor = Math.max(0, Math.min(cursorPos, text.length));
  const beforeCursor = text.slice(0, safeCursor);
  const match = beforeCursor.match(/(?:^|\s)@([^\s@,]*)$/);
  if (!match) return null;

  const query = match[1] || '';
  const start = safeCursor - query.length - 1; // index of '@'
  return { query, start, end: safeCursor };
}

/**
 * Replaces the active `@query` token at cursor with a resolved employee mention.
 */
export function insertMentionAtCursor(text = '', mentionRange, employee) {
  if (!mentionRange || !employee) return { text, nextCursor: text.length };
  const tokenName = (employee.full_name || '').trim().replace(/\s+/g, '_');
  const replacement = `@${tokenName} `;
  const before = text.slice(0, mentionRange.start);
  const after = text.slice(mentionRange.end).replace(/^\s*/, '');
  const nextText = `${before}${replacement}${after}`;
  return {
    text: nextText,
    nextCursor: before.length + replacement.length,
  };
}

/**
 * Cleans up leftover filler words/punctuation around stripped hub/mention tokens
 * so "@raju get water cleaning done in KIA, TSR hubs" becomes "Get water cleaning done".
 */
function cleanTaskTitle(raw) {
  let cleaned = (raw || '')
    // Replace placeholder markers left by stripped hub/function tokens
    .replace(/\s*__HUB_TOKEN__\s*/g, ' __HUB_TOKEN__ ')
    // Collapse multiple adjacent hub markers separated by commas, &, 'and', or spaces
    .replace(/__HUB_TOKEN__(?:[\s,&]+(?:and\b)?[\s,&]*__HUB_TOKEN__)+/gi, '__HUB_GROUP__')
    .replace(/__HUB_TOKEN__/g, '__HUB_GROUP__')
    // Strip prepositions + optional "hub"/"hubs" surrounding the hub group
    .replace(/\b(?:in|at|for|across|from|to)\s+(?:the\s+)?__HUB_GROUP__(?:\s+hubs?)?\b/gi, ' ')
    .replace(/\b__HUB_GROUP__(?:\s+hubs?)?\b/gi, ' ')
    // Strip any dangling trailing/leading punctuation or orphan connectors
    .replace(/^[\s,.;:\-–—]+/, '')
    .replace(/[\s,.;:\-–—]+$/, '')
    .replace(/\s+(?:in|at|for|across|hub|hubs)\s*$/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (cleaned.length > 0) {
    cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  return cleaned;
}

/**
 * Pure deterministic parser for Magic Task Creator.
 *
 * @param {string} rawText
 * @param {{ assignees?: Array, hubs?: Array, functions?: Array }} catalog
 * @param {{
 *   priority?: string | null,
 *   functionName?: string | null,
 *   addedAssigneeIds?: string[],
 *   removedAssigneeIds?: string[],
 *   addedHubIds?: string[],
 *   removedHubIds?: string[],
 *   resolvedMentions?: Record<string, string>,
 * }} overrides
 */
export function parseMagicTaskInput(rawText = '', catalog = {}, overrides = {}) {
  const text = typeof rawText === 'string' ? rawText : '';
  const allAssignees = Array.isArray(catalog?.assignees) ? catalog.assignees : [];
  const allHubs = (Array.isArray(catalog?.hubs) ? catalog.hubs : []).filter(
    (h) => h && h.name !== 'MULTI' && !String(h.hub_code || '').toUpperCase().startsWith('MULTI-')
  );
  const allFunctions = Array.isArray(catalog?.functions) ? catalog.functions : [];

  const removedAssigneeSet = new Set(overrides?.removedAssigneeIds || []);
  const removedHubSet = new Set(overrides?.removedHubIds || []);
  const resolvedMentionsMap = overrides?.resolvedMentions || {};

  let working = text;

  // 1. Extract Priority
  let detectedPriority = null;
  for (const rule of PRIORITY_TOKENS) {
    working = working.replace(rule.regex, (fullMatch, captured) => {
      if (!detectedPriority) {
        if (rule.value) {
          detectedPriority = rule.value;
        } else if (captured) {
          const firstWord = captured.trim().toLowerCase().split(/\s+/)[0];
          detectedPriority = PRIORITY_WORD_MAP[firstWord] || null;
        }
      }
      return ' ';
    });
  }
  const priority = overrides?.priority || detectedPriority || 'Medium';

  // 2. Extract @mentions (supports @raju and @Raju_Kumar inserted by autocomplete)
  const matchedAssigneesMap = new Map();
  const ambiguousMentions = [];
  const unresolvedMentions = [];

  working = working.replace(/(?:^|\s)@([^\s@,.;!?]+)/g, (fullMatch, rawToken) => {
    const normalizedQuery = rawToken.replace(/_/g, ' ').trim();
    if (!normalizedQuery) return fullMatch;

    // Check if user already disambiguated this mention key
    const resolvedId = resolvedMentionsMap[normalizedQuery.toLowerCase()];
    if (resolvedId) {
      const emp = allAssignees.find((a) => a.id === resolvedId);
      if (emp && !removedAssigneeSet.has(emp.id)) {
        matchedAssigneesMap.set(emp.id, emp);
      }
      return ' ';
    }

    const candidates = matchAssigneeQuery(normalizedQuery, allAssignees);
    if (candidates.length === 1) {
      const emp = candidates[0];
      if (!removedAssigneeSet.has(emp.id)) {
        matchedAssigneesMap.set(emp.id, emp);
      }
      return ' ';
    }

    if (candidates.length > 1) {
      const queryKey = normalizedQuery.toLowerCase();
      if (!ambiguousMentions.some((m) => m.query.toLowerCase() === queryKey)) {
        ambiguousMentions.push({
          query: normalizedQuery,
          rawToken: `@${rawToken}`,
          candidates: candidates.slice(0, 6),
        });
      }
      return ' ';
    }

    unresolvedMentions.push(`@${rawToken}`);
    // Keep unresolved text out of title only if it clearly looks like a mention attempt
    return ' ';
  });

  // Merge manually added assignees
  (overrides?.addedAssigneeIds || []).forEach((id) => {
    if (removedAssigneeSet.has(id)) return;
    const emp = allAssignees.find((a) => a.id === id);
    if (emp) matchedAssigneesMap.set(emp.id, emp);
  });

  // 3. Extract #function (matched against hub_functions)
  let detectedFunction = '';
  if (allFunctions.length > 0) {
    working = working.replace(/(?:^|\s)#([^\s#,.;!?]+)/g, (fullMatch, rawTag) => {
      const tagLower = rawTag.replace(/_/g, ' ').trim().toLowerCase();
      const fn = allFunctions.find(
        (f) =>
          (f.function_code && f.function_code.trim().toLowerCase() === tagLower) ||
          (f.name && f.name.trim().toLowerCase() === tagLower)
      );
      if (fn) {
        detectedFunction = fn.name;
        return ' ';
      }
      return fullMatch;
    });
  }
  const functionName =
    overrides?.functionName !== undefined && overrides?.functionName !== null
      ? overrides.functionName
      : detectedFunction;

  // 4. Extract Hubs (#hub_code or word-boundary hub_code)
  // Match longest codes first so e.g. BLR10 matches before BLR1, while tracking
  // original character index so hubs stay in the exact order the user typed them.
  const sortedHubs = [...allHubs].sort(
    (a, b) => String(b.hub_code || '').length - String(a.hub_code || '').length
  );

  const preHubText = working;
  const matchedHubEntries = [];
  for (const hub of sortedHubs) {
    const code = (hub.hub_code || '').trim();
    if (!code) continue;

    const escapedCode = escapeRegex(code);
    // 1-2 character codes require exact UPPERCASE or '#' prefix to avoid matching English words ("in", "at", "to")
    const flags = code.length <= 2 ? 'g' : 'gi';
    const hashRegex = new RegExp(`(^|\\s)#${escapedCode}\\b`, 'gi');
    const bareRegex = new RegExp(`(^|[\\s,(])${escapedCode}(?=$|[\\s,.)!?;:])`, flags);

    let found = false;
    working = working.replace(hashRegex, (m, lead) => {
      found = true;
      return `${lead}__HUB_TOKEN__`;
    });
    working = working.replace(bareRegex, (m, lead) => {
      found = true;
      return `${lead}__HUB_TOKEN__`;
    });

    if (found && !removedHubSet.has(hub.id)) {
      const hashMatch = new RegExp(`(^|\\s)#${escapedCode}\\b`, 'i').exec(preHubText);
      const bareMatch = new RegExp(`(^|[\\s,(])${escapedCode}(?=$|[\\s,.)!?;:])`, code.length <= 2 ? '' : 'i').exec(preHubText);
      const orderIndex = Math.min(
        hashMatch ? hashMatch.index : Number.MAX_SAFE_INTEGER,
        bareMatch ? bareMatch.index : Number.MAX_SAFE_INTEGER
      );
      matchedHubEntries.push({ hub, orderIndex });
    }
  }

  matchedHubEntries.sort((a, b) => a.orderIndex - b.orderIndex);
  const matchedHubsMap = new Map(matchedHubEntries.map((entry) => [entry.hub.id, entry.hub]));

  // Merge manually added hubs
  (overrides?.addedHubIds || []).forEach((id) => {
    if (removedHubSet.has(id)) return;
    const hub = allHubs.find((h) => h.id === id);
    if (hub) matchedHubsMap.set(hub.id, hub);
  });

  const assignees = Array.from(matchedAssigneesMap.values());
  const hubs = Array.from(matchedHubsMap.values());

  // 5. Auto-deduce city & multi-city check
  const cities = [...new Set(hubs.map((h) => h.city).filter(Boolean))];
  const city = cities[0] || '';
  const hasMixedCities = cities.length > 1;

  // 6. Clean title
  const title = cleanTaskTitle(working);

  // 7. Compute live orchestration preview for multi-hub / multi-assignee
  const hubIds = hubs.map((h) => h.id);
  const assigneeIds = assignees.map((a) => a.id);
  const orchestrationPreview =
    hubIds.length > 1 || assigneeIds.length > 1
      ? orchestrationService.calculateOrchestration(hubIds, assigneeIds, allAssignees)
      : [];

  return {
    rawText: text,
    title,
    priority,
    functionName,
    assignees,
    assigneeIds,
    hubs,
    hubIds,
    city,
    hasMixedCities,
    ambiguousMentions,
    unresolvedMentions,
    orchestrationPreview,
    isMultiHub: hubIds.length > 1,
    hasContent: text.trim().length > 0,
    canSubmit: title.length > 0 && ambiguousMentions.length === 0,
  };
}

/**
 * Converts a parsed MagicTaskDraft into the exact submission payload expected by
 * useTaskController.handleSaveTask (mirroring HubTaskForm.jsx 100%).
 */
export function buildMagicTaskPayload(draft, { activeVertical, allHubs = [], allEmployees = [], multiHub = null }) {
  const isEscalation = activeVertical === 'escalation_tasks';
  const hubIds = draft.hubIds || [];
  const isMultiHub = hubIds.length > 1;
  const primaryHub = allHubs.find((h) => h.id === hubIds[0]) || draft.hubs?.[0] || null;
  const resolvedMultiHub =
    multiHub || allHubs.find((h) => h.city === draft.city && h.name === 'MULTI') || null;

  // Escalation hierarchy expansion (identical to HubTaskForm.jsx)
  let finalAssignees = [...(draft.assigneeIds || [])];
  if (isEscalation) {
    const expandedSet = new Set(finalAssignees);
    for (const assigneeId of finalAssignees) {
      let currentId = assigneeId;
      while (currentId) {
        const emp = allEmployees.find((e) => e.id === currentId || e.employeeId === currentId);
        if (emp && emp.manager_id && !expandedSet.has(emp.manager_id)) {
          expandedSet.add(emp.manager_id);
          currentId = emp.manager_id;
        } else {
          currentId = null;
        }
      }
    }
    finalAssignees = Array.from(expandedSet);
  }

  const leader = orchestrationService.getSeniorMostAssignee(finalAssignees, allEmployees);
  const sortedAssigneeIds = [...finalAssignees].sort((a, b) => {
    if (a === leader?.id) return -1;
    if (b === leader?.id) return 1;
    return 0;
  });

  const orchestrationMapping =
    !isEscalation && (hubIds.length > 1 || sortedAssigneeIds.length > 1)
      ? orchestrationService.calculateOrchestration(hubIds, sortedAssigneeIds, allEmployees)
      : [];

  const finalTaskText = taskUtils.formatTaskText(draft.title, {
    assetCode: isMultiHub ? 'MULTI' : primaryHub?.hub_code,
    cityCode: primaryHub?.city || draft.city,
    functionName: draft.functionName,
    forcePrefix: hubIds.length > 0,
  });

  return {
    text: finalTaskText,
    priority: draft.priority || 'Medium',
    description: '',
    assigned_to: sortedAssigneeIds,
    parentTask: '',
    city: draft.city || '',
    hub_ids: hubIds,
    hub_id: isMultiHub ? (resolvedMultiHub?.id || null) : (hubIds[0] || null),
    function: draft.functionName || '',
    assigned_client_id: '',
    task_board: [],
    orchestration_mapping: orchestrationMapping,
    files: [],
  };
}
