/**
 * src/constants/rbacCatalog.js
 *
 * SINGLE SOURCE OF TRUTH for all RBAC tooltip descriptions, Master role
 * capabilities, Scope/Level card explanations, and BoardRBACModal label
 * normalization across PowerProject.
 *
 * GOVERNANCE RULE (.agent/rules/rbac-and-security.md §6 & rbac-documentation-sync skill):
 * Whenever ANY RBAC flag, RLS policy, RPC authorization check, Sphere of Influence
 * rule, Maker-Checker rule, or role-specific override changes anywhere in the
 * codebase, THIS FILE MUST BE UPDATED IN THE SAME CHANGE to prevent drift
 * between actual permissions and what Master Admins see in tooltips.
 */

/* --------------------------------------------------------------------------
   Base badge metadata per permission level / scope
   -------------------------------------------------------------------------- */
export const ROLE_BASE = {
  none:        { headline: 'No Access',            color: 'var(--text-color)' },
  viewer:      { headline: 'Read-Only Access',     color: 'var(--brand-blue)' },
  contributor: { headline: 'Read + Create',        color: 'var(--brand-emerald)' },
  editor:      { headline: 'Read + Create + Edit', color: 'var(--brand-amber)' },
  admin:       { headline: 'Full Access',          color: 'var(--priority-urgent)' },
  // inherit: used for the I button in feature-level modals — clears any explicit override
  inherit:     { headline: 'Inherited Access',     color: 'var(--brand-blue)' },
  // Scope badges for Step 1 of UserEditorModal
  master:      { headline: 'Global Access Scope',  color: 'var(--brand-amber)' },
  vertical:    { headline: 'Assigned Scope Only',  color: 'var(--brand-blue)' },
};

/* --------------------------------------------------------------------------
   Step 1: Scope Card Descriptions (UserEditorModal)
   -------------------------------------------------------------------------- */
export const SCOPE_ACCESS = {
  master: {
    can: [
      'Automatic access to all unlocked verticals & features at the chosen Capability Level',
      'Bypasses Sphere of Influence (Seniority ≤ 6) on task & remark visibility',
      'Master Admin also unlocks System Configuration, User/Role Management & overrides',
    ],
    cannot: [
      'Cannot restrict individual verticals or features (all unlocked boards inherit the global level)',
    ],
    summary: 'Best for executives, org-wide auditors, or system administrators who need uniform access across every vertical.',
  },
  vertical: {
    can: [
      'Granular per-vertical and per-feature access configured in Step 3',
      'Capability Level in Step 2 acts as the maximum ceiling for all verticals & features',
      'Feature overrides are capped by their parent vertical level (intersection)',
    ],
    cannot: [
      'Cannot manage Users/Roles (Master Admin only)',
      'Junior staff (Seniority ≤ 6) remain subject to Sphere of Influence on task boards',
    ],
    summary: 'Standard scope for department staff, supervisors, and vertical managers.',
  },
};

/* --------------------------------------------------------------------------
   Step 2 (when Scope = Vertical): Capability Level Ceiling Descriptions
   -------------------------------------------------------------------------- */
export const LEVEL_CARD_ACCESS = {
  viewer: {
    can: [
      'Caps all assigned verticals & features at Viewer (Read-Only)',
      'Allows self-service attendance check-in/out, self-only future Leave requests (7–60 days ahead, Maker-Checker), & self-only bank/PAN update requests (if Employees assigned)',
      'Allows raising Escalations (if Hubs assigned)',
    ],
    cannot: [
      'Cannot be granted Contributor, Editor, or Admin on any vertical or feature',
      'Cannot access System Configuration or User/Role Management',
    ],
    summary: 'Strict read-only ceiling for field staff or read-only stakeholders.',
  },
  contributor: {
    can: [
      'Allows verticals & features to be set up to Contributor (Read + Create)',
      'Unlocks Live Attendance monitoring & Attendance Edit Maker for downward reportees (Employees)',
      'Allows creating tasks, remarks, and onboarding new employees',
    ],
    cannot: [
      'Cannot be granted Editor or Admin on any vertical or feature',
      'Cannot edit existing records via modal or approve requests (stage/parent updates & Proof of Work on own/assigned tasks only)',
    ],
    summary: 'Ceiling for team leads and field staff who log new records without editing/approving.',
  },
  editor: {
    can: [
      'Allows verticals & features to be set up to Editor (Read + Create + Update)',
      'Unlocks Approval / Checker rights on Employees (bank/PAN, any-to-any status changes, attendance edits & closure tasks)',
      'Allows upward-manager Maker action on Unmarked Attendance, Week-Off, & Leave Application closure tasks',
    ],
    cannot: [
      'Cannot be granted Admin (no Delete rights, no System Configuration)',
      'Cannot bypass Master Admin-only overrides (direct bank edits, direct employee status changes, Force Checkout)',
    ],
    summary: 'Ceiling for HR managers, operations supervisors, and senior leads.',
  },
  admin: {
    can: [
      'Allows verticals & features to be set up to Admin (Full CRUD)',
      'Unlocks System Configuration tiles for assigned Admin verticals (Hubs, Functions, QR, Depts, Roles, Rules, Billing Partners)',
    ],
    cannot: [
      'Cannot manage Users/Roles, Presets, or Board RBAC (Master Admin only)',
      'Cannot bypass Master Admin-only overrides (document delete, Force Checkout, orphan attendance tasks, Sphere bypass)',
    ],
    summary: 'Highest vertical ceiling. Grant only to vertical heads who manage configuration & deletions.',
  },
};

/* --------------------------------------------------------------------------
   Step 2 (when Scope = Master) & Master Scope Notice Banner
   -------------------------------------------------------------------------- */
export const MASTER_ROLE_ACCESS = {
  viewer: {
    headline: 'Master Viewer (Global Read-Only)',
    can: [
      'Read-only access across unlocked Hubs & Billing boards; self-only on Employees List & Attendance Board',
      'Bypasses Sphere of Influence (sees all tasks & remarks regardless of seniority)',
      'Submit self-service attendance check-in/out, self-only future Leave requests (7–60 days ahead, Maker-Checker), & self-only bank/PAN update requests',
      'Raise Escalation tasks & update stage/Proof of Work on own/assigned tasks',
    ],
    cannot: [
      'Create, edit existing records via modal, or delete general records',
      'Approve employee bank/status-change requests or attendance edits',
      'Access System Configuration or User/Role Management',
    ],
    summary: 'Global read-only visibility across Hubs & Billing (self-only on Employees) without modification or configuration rights.',
  },
  contributor: {
    headline: 'Master Contributor (Global Read + Create)',
    can: [
      'Read + Create access across all unlocked verticals & boards',
      'Bypasses Sphere of Influence (sees all tasks, remarks, and org-wide Attendance Board)',
      'Monitor Live Attendance tab & submit attendance edit requests (Maker)',
      'Onboard new employees, upload employee documents, & add initial bank details; create tasks & remarks',
    ],
    cannot: [
      'Edit existing records via modal or delete records (stage/parent updates & Proof of Work on own/assigned tasks only)',
      'Approve employee requests or attendance edits (Checker)',
      'Access System Configuration or User/Role Management',
    ],
    summary: 'Global data entry and org-wide visibility without edit, delete, or approval authority.',
  },
  editor: {
    headline: 'Master Editor (Global Read + Create + Edit)',
    can: [
      'Read + Create + Edit across all unlocked verticals & boards',
      'Bypasses Sphere of Influence across all boards',
      'Approve/reject Employee Bank/PAN updates & any-to-any Status Change requests (no self-approval)',
      'Approve/reject Attendance Edit Requests & Closure tasks (Checker — no self-approval)',
      'Copy unmarked attendances for 2+ day old dates on Desktop Attendance Board',
      'Act as upward-manager Maker on Unmarked Attendance, Week-Off, & Leave Application closure tasks',
    ],
    cannot: [
      'Permanently delete records or employee documents, or edit Remarks assigned to yourself (Admin only)',
      'Change employee statuses directly (all transitions require Maker-Checker approval)',
      'Access System Configuration, User/Role Management, or Force Checkout',
    ],
    summary: 'Global operations & HR authority with approval rights, but no delete or system configuration access.',
  },
  admin: {
    headline: 'Master Admin (Unrestricted System Control)',
    can: [
      'Full CRUD across all verticals, boards, and System Configuration',
      'Manage Users, Roles, Presets, Mass Sync, and Board RBAC',
      'Bypasses all Sphere of Influence & Maker-Checker self-approval restrictions',
      'Direct bank/PAN updates, Date of Exit edits, & immediate employee status changes (or submit for Maker-Checker)',
      'Toggle Unmarked Attendance task exemptions (attendance_exempt) per employee & manage Hub Rosters (all-hubs template download & publish on Attendance Board)',
      'Permanently delete employee documents & Force Checkout on Live Attendance',
      'View & resolve Orphan Attendance tasks; bulk-import historical Meter Readings, submit/edit baseline & historical backfill readings, recalculate Meter History chains, re-open approved readings, & audited self-approval / anomaly-accept override',
      'Global Startup Tutorials toggle, Hub Board Clear/Fix/Archive tools, Factory Reset Tasks, Sandbox Mode & Dev Tools',
    ],
    cannot: [
      'Cannot deactivate, demote, delete, or ban their own account or the last active Master Admin',
    ],
    summary: 'Complete system authority. Grant only to top-level administrators.',
  },
};

/* --------------------------------------------------------------------------
   Contextual Descriptions — Verticals & Features
   Unlocked verticals/features are audited 1:1 against actual guards & RLS.
   Locked verticals/features are retained for legacy compatibility only.
   -------------------------------------------------------------------------- */
export const RAW_CONTEXT = {
  /* ── UNLOCKED VERTICALS ── */
  'Hubs': {
    none: {
      can: [],
      cannot: ['View any Hubs boards or Hub Configuration'],
      summary: 'Completely blocked from the Hubs vertical — no boards will be visible.',
    },
    viewer: {
      can: [
        'View hub task boards & escalations (Tasks limited by Sphere of Influence if Seniority ≤ 6)',
        'Raise and submit new Escalation tasks (granted to anyone with Hubs access)',
        'Move stage on tasks you created or are assigned to',
      ],
      cannot: [
        'Create Hub tasks, edit task details via modal, edit others\' tasks, or delete records',
        'Access Hub Configuration (Hubs, Functions, Cleaning QR)',
      ],
      summary: 'For oversight roles and general staff who view assigned work and raise escalations.',
    },
    contributor: {
      can: [
        'View Hubs boards (Tasks limited by Sphere of Influence if Seniority ≤ 6)',
        'Create new Hub tasks, Escalation tasks, CSV import tasks, and subtasks/clones on own or assigned tasks',
        'Move stage / hierarchy on tasks you created or are assigned to',
      ],
      cannot: [
        'Edit task details via modal, edit others\' tasks, delete records, or access Hub Configuration',
      ],
      summary: 'For field staff who log new hub tasks and escalations without modifying existing records.',
    },
    editor: {
      can: [
        'View, create, reassign, and update Hub tasks & Escalation records (Tasks limited by Sphere if Seniority ≤ 6)',
      ],
      cannot: [
        'Delete tasks or access Hub Configuration (Hubs, Functions, Cleaning QR)',
      ],
      summary: 'For hub supervisors who actively manage task flow and escalation resolution.',
    },
    admin: {
      can: [
        'Full CRUD across all unlocked Hubs boards (create, edit, reassign, delete)',
        'Access Hub Configuration (Hub Administration, Hub Functions, Cleaning QR Generator)',
      ],
      cannot: [
        'Vertical Admins with Seniority ≤ 6 still follow Sphere of Influence (only Master Scope bypasses Sphere)',
      ],
      summary: 'Full operational and configuration authority over the Hubs vertical.',
    },
  },

  'Employees': {
    none: {
      can: [],
      cannot: ['View any Employees boards or Employee Configuration'],
      summary: 'Completely blocked from the Employees vertical.',
    },
    viewer: {
      can: [
        'View YOUR OWN profile only on Employees List & YOUR OWN history on Attendance Board',
        'Submit self-service attendance check-in/out (Current Attendance), self-only future Leave requests (7–60 days ahead, Maker-Checker on Attendance Board), & self-only bank/PAN update requests',
        'Read published Rules & Regulations; view Remarks (limited by Sphere if Seniority ≤ 6)',
      ],
      cannot: [
        'Browse other employees, view Live Attendance tab, edit past/today attendance, or edit/delete records',
      ],
      summary: 'Standard self-service access for general employees.',
    },
    contributor: {
      can: [
        'Browse employee directory, onboard new employees, and add initial bank details',
        'View Attendance Board for self + downward reporting tree (reportees) & suggest attendance edits (Maker)',
        'Access Live Attendance tab on Current Attendance; submit new Remarks (Sphere applies if Seniority ≤ 6)',
        'Read published Rules & Regulations',
      ],
      cannot: [
        'Edit existing employee profiles, approve bank/status-change/attendance requests, or delete records',
      ],
      summary: 'For team leads who monitor their reportees\' attendance, log remarks, and onboard staff.',
    },
    editor: {
      can: [
        'Create & update employee profiles; submit any-to-any status change, bank/PAN, and profile picture update requests',
        'Approve/reject pending Employee Bank/PAN, Status Change, and Profile Picture requests (no self-approval or approving own/master records)',
        'Org-wide Attendance Board: submit edit requests (Maker), approve/reject edits & closure tasks (Checker; no self-approval), copy unmarked attendances on 2+ day old dates (Desktop), and act as upward-manager Maker on Unmarked Attendance, Week-Off, & Leave Application closure tasks',
        'Create & edit Remarks for other employees (Sphere applies if Seniority ≤ 6; remarks assigned to yourself are Admin-only); read Rules & Regulations',
      ],
      cannot: [
        'Delete employee/attendance/remark records or access Employee Configuration',
        'Bypass approval for bank updates, profile picture updates, attendance edits, or employee status changes (Master Admin only)',
      ],
      summary: 'For HR managers who maintain employee data and approve attendance & HR requests.',
    },
    admin: {
      can: [
        'Full CRUD over Employees List and Remarks Manager; org-wide Attendance Board Maker/Checker & copying unmarked attendances on 2+ day old dates (Desktop)',
        'Approve/reject bank/PAN, profile picture, & any-to-any status change requests (no self-approval); act as Maker/Checker on attendance closure tasks',
        'Access Employee Configuration (Departments, Employee Roles, Rule Management)',
      ],
      cannot: [
        'Direct bank/profile-picture edits without approval, Date of Exit edits, direct employee status changes, document deletion, Force Checkout, and Orphan attendance tasks remain Master Admin only',
      ],
      summary: 'Complete vertical authority over Employees and Employee Configuration.',
    },
  },

  /* ── UNLOCKED EMPLOYEES FEATURES ── */
  'Employees List': {
    none: {
      can: [],
      cannot: ['View or access the Employees List'],
      summary: 'Blocked from the Employees List.',
    },
    viewer: {
      can: [
        'View YOUR OWN employee profile only (other employees are hidden)',
        'Submit self-only bank/PAN detail & profile picture update requests (via View ID; requires approval)',
      ],
      cannot: [
        'Browse other employees, onboard staff, edit profiles, or change status/delete records',
      ],
      summary: 'Self-only profile view for standard employees.',
    },
    contributor: {
      can: [
        'Browse all employee profiles, roles, and department assignments',
        'Onboard and register new employee records',
        'Upload employee documents & declaration forms; add initial bank/PAN details & profile picture during onboarding',
      ],
      cannot: [
        'Edit existing profiles, request status changes, approve requests, or delete records',
      ],
      summary: 'For HR staff who onboard new employees without editing existing profiles.',
    },
    editor: {
      can: [
        'Browse, onboard (with Rejoiner Detection & automatic Pre-Joining for future DOJ), and update employee profiles',
        'Submit bank/PAN, profile picture, & any-to-any employee status change requests with mandatory Date of Exit / Rejoining Date (all transitions require Maker-Checker approval)',
        'Approve/reject pending Bank/PAN, Profile Picture, & Status Change requests (when Employees vertical is Editor+; no self-approval)',
      ],
      cannot: [
        'Permanently delete employee records or employee documents (Master Admin only)',
        'Apply bank updates, profile picture updates, or employee status changes without approval (Master Admin only)',
      ],
      summary: 'For HR managers who maintain the directory and review employee change requests.',
    },
    admin: {
      can: [
        'Full CRUD — add, edit, and permanently remove employee records',
        'Toggle Unmarked Attendance task exemptions (attendance_exempt) in Employee Form',
        'Approve/reject pending Bank/PAN, Profile Picture, & any-to-any Status Change requests (no self-approval)',
      ],
      cannot: [
        'Direct bank/profile-picture updates without approval, Date of Exit edits, direct employee status changes, and deleting employee documents remain Master Admin only',
      ],
      summary: 'Full directory authority (Master Admin still holds direct bank/photo/status-change/document-delete overrides).',
    },
  },

  'Remarks Manager': {
    none: {
      can: [],
      cannot: ['View or submit employee remarks'],
      summary: 'Blocked from the Remarks Manager.',
    },
    viewer: {
      can: [
        'View remarks and their history (Limited by Sphere of Influence if Seniority ≤ 6)',
        'Submit Proof of Work on remarks assigned to you',
      ],
      cannot: [
        'Create new remarks, edit/re-grade any remarks (including those assigned to you — Admin only), or delete remarks',
      ],
      summary: 'Read-only oversight (plus Proof of Work on own assigned remarks). Junior staff (Seniority ≤ 6) only see remarks tied to them or their reportees.',
    },
    contributor: {
      can: [
        'View remarks (Limited by Sphere of Influence if Seniority ≤ 6)',
        'Submit new remarks and move stage on remarks you created (unless assigned to you)',
        'Submit Proof of Work on remarks assigned to you',
      ],
      cannot: [
        'Edit remark details via modal, re-grade/delete remarks assigned to yourself (Admin only), or edit others\' remarks',
      ],
      summary: 'For team leads logging remarks. Remarks assigned to yourself are locked to Admin only (Proof of Work remains enabled).',
    },
    editor: {
      can: [
        'View remarks (Limited by Sphere of Influence if Seniority ≤ 6)',
        'Submit new remarks and edit/re-grade remark entries assigned to other employees',
        'Submit Proof of Work on remarks assigned to you',
      ],
      cannot: [
        'Edit, re-grade, self-review, or delete remarks assigned to yourself (Admin only)',
        'Delete remark entries',
      ],
      summary: 'For managers maintaining others\' remarks. Any remark assigned to yourself can only be changed by an Admin.',
    },
    admin: {
      can: [
        'Full CRUD — add, edit, re-grade, and permanently delete remark entries (including remarks assigned to yourself)',
      ],
      cannot: [
        'Vertical Admins with Seniority ≤ 6 still follow Sphere of Influence (only Master Scope bypasses Sphere)',
      ],
      summary: 'Complete authority over the Remarks Manager — only Admins can modify remarks assigned to themselves.',
    },
  },

  'Attendance Board': {
    none: {
      can: [],
      cannot: ['View, mark, or approve/reject Attendance Board records & closure tasks'],
      summary: 'Blocked from the Attendance Board.',
    },
    viewer: {
      can: [
        'View YOUR OWN historical attendance records & faded future planned shifts only, and download your own attendance (.xlsx) on Desktop',
        'Apply for YOUR OWN future Leave (7 to 60 days ahead, single or multi-day via +) — creates a Leave Application closure task for your manager (strictly Maker-Checker; read-only tracking in Home → Track Requests)',
        'Re-submit over an existing pending future leave request (supersedes the previous pending request upon confirmation)',
      ],
      cannot: [
        'View other employees\' attendance, download/upload Roster templates, mark past/today/under-7-day dates, or request non-leave statuses (Present/Week-Off/Absent)',
        'Act as Maker on Unmarked Attendance, Week-Off, or Leave Application closure tasks or approve any edit requests',
      ],
      summary: 'Self-only attendance history & future Leave requests (7–60 days ahead, Maker-Checker approval required).',
    },
    contributor: {
      can: [
        'View attendance records & faded today/future planned shifts for YOURSELF + YOUR DOWNWARD REPORTING TREE (reportees) only',
        'Download scoped attendance reports (.xlsx) & pre-filled Roster Template (.xlsx) for your visible team on Desktop',
        'Suggest single-day or Multi-Day (+ Multi) attendance edits for your team (Maker — requires Checker approval)',
        'Act as Maker on assigned Unmarked Attendance, Week-Off, & Leave Application closure tasks for direct reportees',
      ],
      cannot: [
        'View employees outside your reporting tree, upload/publish Roster (.xlsx), approve edits (Checker), or copy unmarked attendances',
      ],
      summary: 'For team leads viewing their own downward team, downloading team roster templates, and suggesting attendance corrections.',
    },
    editor: {
      can: [
        'View & download attendance records (.xlsx on Desktop) ORG-WIDE (all active employees), including faded today/future planned shifts',
        'Download pre-filled org-wide Roster Template (.xlsx on Desktop)',
        'Suggest single-day or Multi-Day attendance edits (Maker — requires Checker approval)',
        'Review & approve/reject pending attendance edits, leave requests, & closure tasks (Checker — no self-approval)',
        'Copy unmarked attendances for 2+ day old dates on Desktop (requires Editor+ on both Employees vertical & Attendance Board)',
        'Act as upward reporting manager Maker on Unmarked Attendance, Week-Off, & Leave Application closure tasks',
      ],
      cannot: [
        'Upload/publish Roster (.xlsx — frontend-locked to Master Admin for now), bypass Maker-Checker for direct edits, delete attendance records, self-approve own requests, or view Orphan attendance tasks (Master Admin only)',
      ],
      summary: 'For HR managers & senior upward managers who review, approve, and close attendance records.',
    },
    admin: {
      can: [
        'Org-wide Attendance Board access — view (including faded today/future planned shifts), download (.xlsx on Desktop), suggest edits (Maker), and approve/reject edits & leave requests (Checker; no self-approval)',
        'Download pre-filled org-wide Roster Template (.xlsx on Desktop)',
        'Copy unmarked attendances for 2+ day old dates on Desktop (when Employees vertical is Editor+)',
        'Act as Maker or Checker on Unmarked Attendance, Week-Off, & Leave Application closure tasks',
      ],
      cannot: [
        'No UI delete for attendance entries; Roster Manager upload (frontend-locked for now), Orphan attendance tasks & self-approval bypass remain Master Admin only',
      ],
      summary: 'Complete vertical authority over the Attendance Board.',
    },
  },

  'Rules & Regulations': {
    none: {
      can: [],
      cannot: ['View company rules and policy documents'],
      summary: 'Blocked from Rules & Regulations.',
    },
    viewer: {
      can: ['Read and search all published company rules and policy documents'],
      cannot: ['Create, edit, or delete rules'],
      summary: 'Read-only access to the HR policy library.',
    },
    contributor: {
      can: ['Read and search all published company rules and policy documents'],
      cannot: ['This board is read-only for all roles — rules are managed under Configuration → Rule Management'],
      summary: 'Read-only on this board (creating/editing rules requires Configuration access).',
    },
    editor: {
      can: ['Read and search all published company rules and policy documents'],
      cannot: ['This board is read-only for all roles — rules are managed under Configuration → Rule Management'],
      summary: 'Read-only on this board (creating/editing rules requires Configuration access).',
    },
    admin: {
      can: [
        'Read and search all published company rules and policy documents',
        'Manage rules via Configuration → Rule Management (requires Vertical Admin / Master Admin canAccessConfig)',
      ],
      cannot: [],
      summary: 'Board is read-only; publishing, editing, and deleting rules happens in Configuration → Rule Management.',
    },
  },

  'Current Attendance': {
    none: {
      can: [],
      cannot: ['Check in/out or view Live Attendance'],
      summary: 'Blocked from Current Attendance.',
    },
    viewer: {
      can: [
        'Submit self-service attendance check-in / check-out, Week-Off prompts, & view your own upcoming 7-day planned roster (non-binding)',
      ],
      cannot: [
        'View the Live Attendance tab or Force Checkout other employees',
      ],
      summary: 'Single-tab self-service check-in/out for field employees.',
    },
    contributor: {
      can: [
        'Submit self-service attendance check-in / check-out & view your own upcoming 7-day planned roster',
        'Unlocks the Live Attendance tab to monitor today\'s active hub sessions',
      ],
      cannot: [
        'Force Checkout other employees (Master Admin only)',
      ],
      summary: 'For supervisors who log their own attendance and monitor live hub check-ins.',
    },
    editor: {
      can: [
        'Submit self-service attendance check-in / check-out & view your own upcoming 7-day planned roster',
        'Monitor today\'s active hub sessions on the Live Attendance tab',
      ],
      cannot: [
        'Force Checkout other employees (Master Admin only); attendance corrections happen on Attendance Board',
      ],
      summary: 'Same live monitoring as Contributor; use Attendance Board for corrections.',
    },
    admin: {
      can: [
        'Submit self-service attendance check-in / check-out & view your own upcoming 7-day planned roster',
        'Monitor today\'s active hub sessions on the Live Attendance tab',
      ],
      cannot: [
        'Force Checkout on Live Attendance is strictly Master Admin only',
      ],
      summary: 'Live check-in monitoring (Force Checkout remains Master Admin only).',
    },
  },

  /* ── UNLOCKED CHARGING HUBS FEATURES ── */
  'Hub Tasks Board': {
    none: {
      can: [],
      cannot: ['View or interact with Hub Tasks'],
      summary: 'Blocked from the Hub Tasks Board.',
    },
    viewer: {
      can: [
        'View hub tasks, priorities, and statuses (Limited by Sphere of Influence if Seniority ≤ 6)',
        'Move stage on tasks you created or are assigned to',
      ],
      cannot: [
        'Create new tasks, CSV import tasks, add subtasks/clones, edit task details via modal, edit others\' tasks, or delete tasks',
      ],
      summary: 'Read-only oversight. Junior staff (Seniority ≤ 6) only see tasks tied to them or their reportees.',
    },
    contributor: {
      can: [
        'View hub tasks (Limited by Sphere of Influence if Seniority ≤ 6)',
        'Create new hub tasks, CSV import tasks; add subtasks & clone own or assigned tasks',
        'Move stage / hierarchy on tasks you created or are assigned to',
      ],
      cannot: [
        'Edit task details via modal, edit others\' tasks, drag-and-drop hierarchy for others\' tasks (unless Seniority > 6), or delete tasks',
      ],
      summary: 'For field staff raising tasks. Visibility restricted by Sphere of Influence for Seniority ≤ 6.',
    },
    editor: {
      can: [
        'View hub tasks (Limited by Sphere of Influence if Seniority ≤ 6)',
        'Create, reassign, and update hub task records and statuses',
      ],
      cannot: [
        'Delete hub tasks',
      ],
      summary: 'For hub supervisors managing task execution. Visibility restricted by Sphere of Influence for Seniority ≤ 6.',
    },
    admin: {
      can: [
        'Full CRUD — create, edit, reassign, and permanently delete hub tasks',
      ],
      cannot: [
        'Vertical Admins with Seniority ≤ 6 still follow Sphere of Influence (only Master Scope bypasses Sphere)',
      ],
      summary: 'Complete authority over the Hub Tasks Board.',
    },
  },

  'Escalation Task Board': {
    none: {
      can: [],
      cannot: ['View or raise Escalation tasks'],
      summary: 'Blocked from the Escalation Task Board.',
    },
    viewer: {
      can: [
        'View escalations (Limited by Sphere of Influence if Seniority ≤ 6)',
        'Raise and submit new escalation entries (enabled for all users with Escalation/Hubs access)',
        'Move stage on escalations you created or are assigned to',
      ],
      cannot: [
        'Edit escalation details via modal, update/resolve others\' escalations, or delete escalation records',
      ],
      summary: 'Allows general staff to request support and track their own/team escalations.',
    },
    contributor: {
      can: [
        'View escalations (Limited by Sphere of Influence if Seniority ≤ 6)',
        'Raise and submit new escalation entries; move stage on own/assigned escalations',
      ],
      cannot: [
        'Edit escalation details via modal, update/resolve others\' escalations, or delete escalation records',
      ],
      summary: 'For field staff flagging issues. Visibility restricted by Sphere of Influence for Seniority ≤ 6.',
    },
    editor: {
      can: [
        'View escalations (Limited by Sphere of Influence if Seniority ≤ 6)',
        'Raise new entries and update/resolve escalation records and statuses',
      ],
      cannot: [
        'Delete escalation records',
      ],
      summary: 'For supervisors managing escalation resolution. Sphere of Influence applies if Seniority ≤ 6.',
    },
    admin: {
      can: [
        'Full CRUD — raise, update, resolve, and permanently delete escalation tasks',
      ],
      cannot: [
        'Vertical Admins with Seniority ≤ 6 still follow Sphere of Influence (only Master Scope bypasses Sphere)',
      ],
      summary: 'Complete authority over the Escalation Task Board.',
    },
  },

  /* ── UNLOCKED BILLING VERTICAL & FEATURES ── */
  'Billing': {
    none: {
      can: [],
      cannot: ['Access the Billing vertical or Meter Readings'],
      summary: 'Completely blocked from the Billing vertical.',
    },
    viewer: {
      can: [
        'View Billing → Meter Readings, hub meters, tentative partners, and reading history (read-only)',
      ],
      cannot: [
        'Capture or submit meter readings',
        'Approve, correct, or reject meter readings',
        'Add, move, or retire hub meters or tentative partners',
      ],
      summary: 'Read-only visibility into Billing Meter Readings.',
    },
    contributor: {
      can: [
        'View Meter Readings and hub meter checklists',
        'Capture meter photos, submit readings, share to WhatsApp, and resubmit revision-requested entries (Maker)',
        'Add, bulk-import, and duplicate new hub meters (unless Meter Setup is restricted)',
      ],
      cannot: [
        'Approve, correct, or reject any meter reading',
        'Submit baseline or historical backfill readings (Master Admin only)',
        'Edit, reorder, move, or retire existing hub meters, or manage tentative partners',
      ],
      summary: 'For field operators (Makers) who capture readings and can register new hub meters.',
    },
    editor: {
      can: [
        'Everything Contributor can do',
        'Verify, approve, link unlisted submissions to active hub meters, correct (with reason), accept anomalies (data anomalies only, with reason), or reject other users’ meter readings (Checker — no self-approval)',
        'Add, reorder, move, or retire hub meters',
      ],
      cannot: [
        'Self-approve or accept anomalies on own submitted readings',
        'Submit or edit baseline / historical backfill readings (Master Admin only)',
        'Manage Tentative Partners or re-open already approved readings',
      ],
      summary: 'For hub/ops reviewers (Checkers) who verify readings and manage hub meters.',
    },
    admin: {
      can: [
        'Full operational access to Billing → Meter Readings across all hubs (including linking unlisted submissions to active hub meters and accepting anomalies — data anomalies only, with reason)',
        'Manage Partner & Account Directory, Tentative Partners, and Hub Meters (including moves and permanent spoilt retirement)',
      ],
      cannot: [
        'Self-approve or accept anomalies on own submissions, submit/edit baseline or historical backfill readings, bulk-import historical readings, recalculate history chains, or re-open approved readings (Master Admin only)',
        'No UI delete for meter readings or hub meters; cannot reactivate or relocate a meter once permanently marked spoilt_retired',
      ],
      summary: 'Complete vertical authority over Billing, Partner Directory, and Meter operations.',
    },
  },

  'Meter Readings': {
    none: {
      can: [],
      cannot: ['View, capture, or verify Meter Readings'],
      summary: 'Blocked from Meter Readings.',
    },
    viewer: {
      can: [
        'View Meter Readings ledger, hub meters, tentative partners, and reading photos (read-only)',
      ],
      cannot: [
        'Submit new meter readings or upload meter photos',
        'Approve, correct, or reject readings',
        'Manage hub meters or tentative partners',
      ],
      summary: 'Read-only access to Meter Readings.',
    },
    contributor: {
      can: [
        'Capture meter photos, submit readings, and share to WhatsApp (mobile opens directly in Capture-only mode without Navigator)',
        'Flag unlisted meters on site and resubmit readings flagged as Revision Requested',
      ],
      cannot: [
        'Access Navigator on phone (desktop Navigator remains view-only)',
        'Mark readings as Meter Replaced / Reset or Unable to Read / Faulty (Editor+)',
        'Approve, correct, or reject any meter reading',
        'Submit baseline or historical backfill readings (Master Admin only)',
        'Add, move, or retire hub meters or tentative partners',
      ],
      summary: 'Field operator (Maker) access to capture and submit meter readings.',
    },
    editor: {
      can: [
        'Everything Contributor can do, plus Navigator access on phone & desktop',
        'Flag Meter Replaced / Reset or Unable to Read / Faulty readings during capture',
        'Review, approve, link unlisted submissions to active hub meters, inline-correct (with reason), accept anomalies (data anomalies only, with reason), request revision, or reject other users’ submissions (Checker)',
      ],
      cannot: [
        'Self-approve or accept anomalies on own submitted readings (Maker-Checker enforced server-side)',
        'Submit or edit baseline / historical backfill readings (Master Admin only)',
        'Create/edit Tentative Partners or re-open approved readings',
        'Manage Hub Meters registry (requires separate Meter Setup access)',
      ],
      summary: 'Checker access to capture and verify other users’ meter readings.',
    },
    admin: {
      can: [
        'Full operational access to Meter Readings across all hubs (Navigator, Capture, and CSV Export)',
        'Review, approve, link unlisted submissions to active hub meters, inline-correct (with reason), accept anomalies (data anomalies only, with reason), request revision, or reject other users’ submissions',
        'Manage Partner & Account Directory and Tentative Partners',
      ],
      cannot: [
        'Self-approve or accept anomalies on own submissions, submit/edit baseline or historical backfill readings, recalculate history chains, or re-open approved readings (Master Admin only)',
        'Bulk-import historical meter readings (Master Admin only)',
        'No UI delete for meter readings; add, edit, move, or retire Hub Meters if Meter Setup is explicitly restricted',
      ],
      summary: 'Complete administrative authority over Meter Readings.',
    },
  },

  'Meter Setup': {
    none: {
      can: [],
      cannot: ['View or manage Hub Meters setup'],
      summary: 'Blocked from Meter Setup.',
    },
    viewer: {
      can: [
        'View the Hub Meters directory (Active, Spare, and Retired meters) and assignment history (read-only)',
      ],
      cannot: [
        'Add, bulk import, or duplicate meters',
        'Edit meter details, reassign partners, reorder walking order, move, or retire meters',
        'Delete meter records',
      ],
      summary: 'Read-only visibility into the Hub Meters registry.',
    },
    contributor: {
      can: [
        'View the Hub Meters directory and assignment history',
        'Add new meters, bulk paste/CSV import meters, and duplicate existing meters',
      ],
      cannot: [
        'Edit existing meters, reassign default partners, or reorder walking order',
        'Move meters between hubs, move to spare pool, or permanently retire spoilt meters',
        'Delete meter records',
      ],
      summary: 'Can register and bulk-import new hub meters without modifying existing assets.',
    },
    editor: {
      can: [
        'Everything Contributor can do',
        'Edit meter code, label, zone, mapped machines, unit, multiplier, and default partner',
        'Reorder physical walking order, move meters between hubs/spare pool, and permanently retire spoilt meters',
      ],
      cannot: [
        'Delete meter records or manage Tentative Partners (Admin only)',
        'Reactivate or relocate a meter once permanently marked spoilt_retired',
      ],
      summary: 'Full operational management of hub meters and meter lifecycle.',
    },
    admin: {
      can: [
        'Manage Hub Meters across all hubs (add, bulk import, edit, reorder, move, spare, permanently retire spoilt meters)',
        'Manage Partner & Account Directory and Tentative Partners',
      ],
      cannot: [
        'No UI delete for meter records (retire via spoilt_retired); cannot reactivate or relocate a meter once permanently marked spoilt_retired',
      ],
      summary: 'Complete administrative authority over Meter Setup.',
    },
  },

  'Zoho Draft Invoicing': {
    none: {
      can: [],
      cannot: ['View draft invoice history or create Zoho Books draft invoices'],
      summary: 'Blocked from Zoho Draft Invoicing.',
    },
    viewer: {
      can: [
        'View draft invoices created from PowerProject and open them in Zoho Books',
      ],
      cannot: [
        'Create new draft invoices in Zoho Books',
        'Sync Zoho Books customers, items, or taxes',
        'Delete local draft history entries',
      ],
      summary: 'Read-only access to the Zoho Draft Invoicing log.',
    },
    contributor: {
      can: [
        'View draft invoice history and search cached Zoho customers, items, and taxes',
        'Create new Draft Invoices in Zoho Books (1 API call per draft; never auto-sent)',
        'Run manual Zoho Books catalog sync',
      ],
      cannot: [
        'Delete local draft history entries or finalize/send invoices from PowerProject',
      ],
      summary: 'Can create Draft Invoices in Zoho Books and refresh the cached Zoho catalog.',
    },
    editor: {
      can: [
        'View draft invoice history and create new Draft Invoices in Zoho Books',
        'Run manual Zoho Books catalog sync',
      ],
      cannot: [
        'Delete local draft history entries or finalize/send invoices from PowerProject',
      ],
      summary: 'Can create Draft Invoices in Zoho Books and refresh the cached Zoho catalog.',
    },
    admin: {
      can: [
        'View history, create Draft Invoices in Zoho Books, sync Zoho catalog, and remove local draft history entries',
      ],
      cannot: [
        'Sending/finalizing or deleting invoices in Zoho Books itself must be done in Zoho Books',
      ],
      summary: 'Full control over Zoho Draft Invoicing inside PowerProject.',
    },
  },

  /* ── LOCKED VERTICALS & FEATURES (Retained for legacy compatibility — do not actively modify) ── */
  'Clients': {
    none:        { can: [], summary: 'Completely blocked from the Clients vertical.' },
    viewer:      { can: ['Browse client profiles and service contracts', 'View active tasks and leads funnel (Tasks limited by Sphere of Influence if Seniority ≤ 6)'], summary: 'For senior stakeholders. Note: Junior staff only see client tasks tied to them or their reportees.' },
    contributor: { can: ['View Client data (Tasks limited if Seniority ≤ 6)', 'Add new clients, raise client tasks, and add leads to the funnel'], summary: 'Suited for business development staff who capture new clients and leads. Task visibility is restricted by Sphere of Influence for Junior staff.' },
    editor:      { can: ['View Client data (Tasks limited if Seniority ≤ 6)', 'Create and update client profiles, tasks, and leads funnel entries'], summary: 'For account managers who maintain and update ongoing client relationships. Task visibility is restricted by Sphere of Influence for Junior staff.' },
    admin:       { can: ['Full control over all Clients features', 'Create, edit, and delete clients, tasks, and leads'], summary: 'Grants complete authority over the Clients vertical. Master Admins bypass all Sphere limitations.' },
  },
  'Partners': {
    viewer:      { can: ['View partner profiles and associated data (read-only)'], summary: 'Read-only visibility into partner relationships.' },
    contributor: { can: ['View all partner data', 'Add new partner records'], summary: 'Can register new partners but cannot modify existing ones.' },
    editor:      { can: ['View, add, and modify partner profiles and records'], summary: 'For partner managers who maintain and update partner relationships.' },
    admin:       { can: ['Full CRUD over all Partners data'], summary: 'Complete authority over Partners.' },
  },
  'Vendors': {
    viewer:      { can: ['View vendor profiles and associated data (read-only)'], summary: 'Read-only visibility into vendor relationships.' },
    contributor: { can: ['View all vendor data', 'Add new vendor records'], summary: 'Can register new vendors but cannot modify existing ones.' },
    editor:      { can: ['View, add, and modify vendor profiles and records'], summary: 'For vendor managers who maintain and update vendor relationships.' },
    admin:       { can: ['Full CRUD over all Vendors data'], summary: 'Complete authority over Vendors.' },
  },
  'Data': {
    viewer:      { can: ['View data sheets and model verification records (Limited by Sphere if Seniority ≤ 6)'], summary: 'For stakeholders. Note: Junior staff only see records tied to them or their reportees.' },
    contributor: { can: ['View data records (Limited if Seniority ≤ 6)', 'Submit new data sheet entries and model verification requests'], summary: 'For analysts. Record visibility is restricted by Sphere of Influence for Junior staff.' },
    editor:      { can: ['View data records (Limited if Seniority ≤ 6)', 'Submit and update data sheets and verification records'], summary: 'For data managers. Record visibility is restricted by Sphere of Influence for Junior staff.' },
    admin:       { can: ['Full control over all Data Manager features', 'Create, edit, and delete data and verification records'], summary: 'Complete authority over the Data vertical. Master Admins bypass all Sphere limitations.' },
  },
  'Clients List': {
    viewer:      { can: ['Browse all client profiles and contact details', 'View service history and billing model info'], summary: 'For read-only stakeholders who review the client roster.' },
    contributor: { can: ['Browse all client profiles', 'Register new client profiles'], summary: 'For staff who onboard new clients but should not edit existing ones.' },
    editor:      { can: ['Browse all client profiles', 'Register new clients and update existing profiles'], summary: 'For account managers who maintain the client roster.' },
    admin:       { can: ['Full CRUD — add, edit, and permanently remove client profiles'], summary: 'Complete authority over the Clients List.' },
  },
  'Client Tasks Board': {
    viewer:      { can: ['View client tasks, priorities, and completion statuses (Limited by Sphere of Influence if Seniority ≤ 6)'], summary: 'For oversight roles. Note: Junior staff only see tasks assigned to/created by them or their reportees.' },
    contributor: { can: ['View client tasks (Limited if Seniority ≤ 6)', 'Create new client task assignments'], summary: 'For staff who raise tasks. Visibility restricted by Sphere of Influence for Junior staff.' },
    editor:      { can: ['View client tasks (Limited if Seniority ≤ 6)', 'Create, reassign, and update task records and statuses'], summary: 'For task managers. Visibility restricted by Sphere of Influence for Junior staff.' },
    admin:       { can: ['Full CRUD — create, edit, reassign, and delete client tasks'], summary: 'Complete authority over the Client Tasks Board. Master Admins bypass all Sphere limitations.' },
  },
  'Leads Funnel': {
    viewer:      { can: ['View all leads and their current funnel stage (Limited by Sphere of Influence if Seniority ≤ 6)'], summary: 'For stakeholders. Note: Junior staff only see leads assigned to/created by them or their reportees.' },
    contributor: { can: ['View leads (Limited if Seniority ≤ 6)', 'Add new leads into the funnel'], summary: 'For BDEs capturing leads. Visibility restricted by Sphere of Influence for Junior staff.' },
    editor:      { can: ['View leads (Limited if Seniority ≤ 6)', 'Add new leads and move them through funnel stages', 'Update lead details and status'], summary: 'For sales managers. Visibility restricted by Sphere of Influence for Junior staff.' },
    admin:       { can: ['Full CRUD — add, update, progress, and delete leads from the funnel'], summary: 'Complete authority over the Leads Funnel. Master Admins bypass all Sphere limitations.' },
  },
  'Daily Task Board': {
    viewer:      { can: ['View all daily task assignments, checklists, and completion logs (Limited by Sphere of Influence if Seniority ≤ 6)'], summary: 'For oversight roles. Note: Junior staff only see tasks assigned to/created by them or their reportees.' },
    contributor: { can: ['View daily tasks (Limited if Seniority ≤ 6)', 'Submit task completion entries'], summary: 'For field agents logging completions. Visibility restricted by Sphere of Influence for Junior staff.' },
    editor:      { can: ['View daily tasks (Limited if Seniority ≤ 6)', 'Submit and update daily task records and completion statuses'], summary: 'For team leads correcting logs. Visibility restricted by Sphere of Influence for Junior staff.' },
    admin:       { can: ['Full CRUD — manage all daily tasks and completion records'], summary: 'Complete authority over the Daily Task Board. Master Admins bypass all Sphere limitations.' },
  },
  'Daily Task Template': {
    viewer:      { can: ['Browse all configured daily task templates and their task items'], summary: 'For staff who reference templates without modifying them.' },
    contributor: { can: ['Browse all templates', 'Submit new template proposals'], summary: 'For staff who can suggest new templates but cannot publish or edit.' },
    editor:      { can: ['Browse templates', 'Create new templates and modify existing ones'], summary: 'For operations leads who maintain and configure the task template library.' },
    admin:       { can: ['Full CRUD — add, edit, and delete daily task templates'], summary: 'Complete authority over task templates.' },
  },
  'Data Sheet Board': {
    viewer:      { can: ['View and browse data sheets and their entries (Limited by Sphere if Seniority ≤ 6)'], summary: 'For stakeholders. Note: Junior staff only see records tied to them or their reportees.' },
    contributor: { can: ['View data sheets (Limited if Seniority ≤ 6)', 'Submit new data entries to existing sheets'], summary: 'For analysts. Record visibility is restricted by Sphere of Influence for Junior staff.' },
    editor:      { can: ['View data sheets (Limited if Seniority ≤ 6)', 'Submit new entries and modify existing data records'], summary: 'For data managers. Record visibility is restricted by Sphere of Influence for Junior staff.' },
    admin:       { can: ['Full CRUD — add, edit, and delete data sheet records'], summary: 'Complete authority over the Data Sheet Board. Master Admins bypass all Sphere limitations.' },
  },
  'Model Verification Board': {
    viewer:      { can: ['View model verification requests and their current verification status (Limited by Sphere if Seniority ≤ 6)'], summary: 'For auditors. Note: Junior staff only see requests tied to them or their reportees.' },
    contributor: { can: ['View verification records (Limited if Seniority ≤ 6)', 'Submit new model verification requests'], summary: 'For analysts. Record visibility is restricted by Sphere of Influence for Junior staff.' },
    editor:      { can: ['View verification records (Limited if Seniority ≤ 6)', 'Submit requests and update verification findings'], summary: 'For QA leads. Record visibility is restricted by Sphere of Influence for Junior staff.' },
    admin:       { can: ['Full CRUD — manage, process, and delete model verification records'], summary: 'Complete authority over the Model Verification Board. Master Admins bypass all Sphere limitations.' },
  },
};

/* --------------------------------------------------------------------------
   Generic Fallback Descriptions
   -------------------------------------------------------------------------- */
export const GENERIC_ACCESS = {
  none:        { can: [], cannot: ['View any records', 'Create, edit, or delete anything'], summary: 'This user will be completely blocked from this area.' },
  viewer:      { can: ['View & browse records', 'Search & filter data'], cannot: ['Create new records', 'Edit existing data', 'Delete records'], summary: 'For stakeholders who need read-only visibility.' },
  contributor: { can: ['View & browse records', 'Create new entries'], cannot: ['Edit existing records', 'Delete records'], summary: 'For staff who submit new data but should not modify past entries.' },
  editor:      { can: ['View & browse records', 'Create new entries', 'Edit & update existing records'], cannot: ['Delete records'], summary: 'For trusted members who fully manage day-to-day data.' },
  admin:       { can: ['View, create, edit, and delete all records'], cannot: [], summary: 'Full CRUD. Grant only to trusted administrators for this area.' },
  inherit:     { can: ['Access determined by the parent vertical permission'], cannot: [], summary: 'Removes any feature-level override. The user\'s access level reverts to whatever is set at the vertical level.' },
};

/* --------------------------------------------------------------------------
   Canonical Label Normalization
   Ensures labels from DB verticals, DesktopSidebar, MobileSidebar,
   HubManagement, TaskController, and UserEditorModal ALL resolve to the
   exact canonical key in RAW_CONTEXT (preventing silent generic fallbacks).
   -------------------------------------------------------------------------- */
/* Non-identical aliases only; case-insensitive matches for RAW_CONTEXT keys are derived automatically */
const CONTEXT_ALIASES = {
  'hub': 'Hubs',
  'hub manager': 'Hubs',
  'charging hubs': 'Hubs',
  'charging_hubs': 'Hubs',
  'employee': 'Employees',
  'employee manager': 'Employees',
  'client': 'Clients',
  'client manager': 'Clients',
  'partner': 'Partners',
  'partner manager': 'Partners',
  'vendor': 'Vendors',
  'vendor manager': 'Vendors',
  'data manager': 'Data',
  'data_manager': 'Data',
  'client task board': 'Client Tasks Board',
  'hub task board': 'Hub Tasks Board',
  'hubs task board': 'Hub Tasks Board',
  'escalation board': 'Escalation Task Board',
  'daily task templates': 'Daily Task Template',
  'employee list': 'Employees List',
  'meter_readings': 'Meter Readings',
  'meter_setup': 'Meter Setup',
  'hub meters setup': 'Meter Setup',
  'zoho invoicing': 'Zoho Draft Invoicing',
  'zoho_invoicing': 'Zoho Draft Invoicing',
  'invoicing': 'Zoho Draft Invoicing',
};

const CANONICAL_LOWER_MAP = Object.keys(RAW_CONTEXT).reduce((acc, key) => {
  acc[key.toLowerCase()] = key;
  return acc;
}, {});

/**
 * Resolves any vertical or feature display label to its canonical RAW_CONTEXT key.
 * @param {string} label
 * @returns {string}
 */
export const normalizeContextName = (label) => {
  if (!label || typeof label !== 'string') return '';
  const trimmed = label.trim();
  if (RAW_CONTEXT[trimmed]) return trimmed;
  const lower = trimmed.toLowerCase();
  return CANONICAL_LOWER_MAP[lower] || CONTEXT_ALIASES[lower] || trimmed;
};

const NON_ROLE_TOOLTIP_MAP = {
  scope: (level) => ({
    badge: level?.toUpperCase() || 'SCOPE',
    entry: SCOPE_ACCESS[level] || GENERIC_ACCESS.none,
  }),
  level: (level, base) => ({
    badge: level?.toUpperCase() || 'LEVEL',
    headline: `${base.headline} (Max Ceiling)`,
    entry: LEVEL_CARD_ACCESS[level] || GENERIC_ACCESS[level] || GENERIC_ACCESS.none,
  }),
  master: (level) => ({
    badge: `MASTER ${level?.toUpperCase() || ''}`.trim(),
    entry: MASTER_ROLE_ACCESS[level] || GENERIC_ACCESS[level] || GENERIC_ACCESS.none,
  }),
};

/**
 * Resolves tooltip content ({ badge, headline, color, can, cannot, summary }) for any tooltipType + level + contextName.
 * @param {{ tooltipType?: 'role'|'scope'|'level'|'master', level: string, contextName?: string }} params
 */
export const resolveTooltipContent = ({ tooltipType = 'role', level, contextName }) => {
  const base = ROLE_BASE[level] || ROLE_BASE.none;
  const nonRoleResolver = NON_ROLE_TOOLTIP_MAP[tooltipType];

  if (nonRoleResolver) {
    const { badge, headline, entry } = nonRoleResolver(level, base);
    return {
      badge,
      headline: headline || entry.headline || base.headline,
      color: base.color,
      can: entry.can || [],
      cannot: entry.cannot || [],
      summary: entry.summary || '',
    };
  }

  // Default: 'role' (vertical or feature permission button)
  const canonicalName = normalizeContextName(contextName);
  const ctx     = RAW_CONTEXT[canonicalName]?.[level];
  const ctxNone = RAW_CONTEXT[canonicalName]?.['none'];
  const generic = GENERIC_ACCESS[level] || GENERIC_ACCESS.none;

  return {
    badge: level?.toUpperCase() || 'NONE',
    headline: base.headline,
    color: base.color,
    canonicalContextName: canonicalName || contextName,
    can: ctx?.can ?? generic.can,
    cannot: ctx
      ? (ctx.cannot || [])
      : (level === 'none' && ctxNone ? (ctxNone.cannot || []) : generic.cannot),
    summary: ctx?.summary ?? (level === 'none' && ctxNone ? ctxNone.summary : generic.summary),
  };
};
