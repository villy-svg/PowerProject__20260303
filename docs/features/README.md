# Feature Registry — PowerProject

This is the **living index** of all Product/Technical Requirements Documents (PRDs/TRDs)
maintained in `docs/features/`. It is the first file a new AI model or developer should
read when joining this project.

> **AI Instruction:** This file MUST be updated every time a new `docs/features/*.md` file
> is created, or when an existing file's status changes. Update the Status column and the
> "Tables/Components Touched" column. This enables conflict detection — before planning any
> new feature, scan this table to see if another planned/in-progress feature touches the
> same tables or components.

---

## How to Read This Registry

| Column | Meaning |
|---|---|
| **Feature** | Clickable link to the PRD/TRD document |
| **Status** | Current lifecycle stage |
| **Last Updated** | Date the document was last meaningfully changed |
| **Tables Touched** | Supabase tables this feature reads/writes |
| **Components Touched** | Key React components or hooks affected |
| **Owner Session** | AI session or developer who created/owns the plan |

**Status values:**
- `Draft` — Plan is being written, not yet approved
- `In Review` — User is actively reviewing and debating the plan
- `Approved` — User has confirmed the strategy; execution may begin
- `Implemented` — Code has been shipped; document has implementation notes
- `Deferred` — Agreed to not build this yet; reason is noted in the document
- `Superseded` — This plan was replaced by a newer document (link to replacement)

---

## ⚠️ Conflict Detection Protocol

Before creating a new plan, check this table. If your new feature touches any table or
component already listed under a `Draft`, `In Review`, or `Approved` feature, you MUST:

1. Read that feature's PRD/TRD document fully.
2. Note the conflict in Phase 1 of your new document under "1a. Technical Dependencies."
3. Alert the user: "Feature X (currently in [Status]) also touches [table/component].
   We need to sequence these carefully to avoid merge conflicts or logic collisions."

---

## Feature Index

| Feature | Status | Last Updated | Tables Touched | Components Touched | Owner Session |
|---|---|---|---|---|---|
| [Employee Attendance Board Optimization](./employee_attendance_board_optimization.md) | Implemented | 2026-11-20 | None | `EmployeeAttendanceBoard.jsx`, `AttendanceGrid.jsx`, `MasterPageHeader.jsx` | Antigravity session |
| [Signup & Login Flow](./signup_login_flow.md) | Implemented | 2026-08-22 | `hr_employees`, etc. | `Auth` components | Unknown |
| [Employee Declaration Form & DEC NA Tag](./employee_declaration_form.md) | Implemented | 2026-10-23 | `submissions`, `submissions_backup`, `employees` | `EmployeeForm.jsx`, `EmployeeDocumentSection.jsx`, `EmployeeCard.jsx`, `EmployeeListRow.jsx`, `EmployeeManagement.jsx`, `EmployeeCSVDownload.jsx`, `submissionService.js`, `entity-archive/index.ts` | Antigravity session |
| [Mobile Profile "Update App" Button](./ota_manual_update_trigger.md) | Implemented | 2026-12-28 | None | `UserProfile.jsx`, `MobileProfileSheet.jsx`, `OTARestartModal.jsx`, `OTAContext.jsx`, `useOTAUpdate.js`, `otaUpdateService.js`, `appVersion.js`, `App.jsx` | Antigravity session |
| [Remarks Manager Grouping, Collapsible Rows & Grade Tags](./remarks_manager_grouping_and_tags.md) | Implemented | 2026-11-13 | None | `TaskController.jsx`, `TaskKanbanView.jsx`, `TaskListView.jsx`, `ListViewRow.jsx`, `TaskCard.jsx`, `remarksBoard.js` | Antigravity session |
| [Board Menu Control Standardization & Modularization](./board_menu_standardization.md) | Implemented | 2026-11-18 | None | `src/components/ui/board-menu/*`, `TaskController.jsx`, `HubManagement.jsx`, `HubFunctionManagement.jsx`, `DailyTasksManagement.jsx`, `MasterPageHeader.css`, `globalTheme.css` | Antigravity session |
| [Tutorial Rich Text Formatting, Alignment & Associated CSS Audit](./tutorial_text_alignment_and_css_audit.md) | Implemented | 2026-11-19 | `employee_rules` (existing `metadata` JSONB) | `TutorialSlideshowViewer.jsx`, `TutorialFormModal.jsx`, `TutorialHub.jsx`, `TutorialSlideshowViewer.css`, `EmployeeRulesBoard.jsx`, `Icons.jsx`, `App.jsx` | Antigravity session |
| [Attendance Board — Mobile Redesign & Cleanup](./attendance_board_mobile_and_cleanup.md) | Implemented | 2026-11-20 | `daily_attendances`, `attendance_edit_requests`, `employees` (read/insert only) | `EmployeeAttendanceBoard.jsx`, `AttendanceBoardHeader.jsx`, `AttendanceGrid.jsx`, `AttendanceMobileList.jsx`, `AttendanceApprovalDrawer.jsx`, `AttendanceSuggestEditModal.jsx`, `SingleEmployeeBulkUpdateModal.jsx`, `useAttendanceBoard.js` | Antigravity session |
| [Unmarked Attendance Manager Tasks](./unmarked_attendance_manager_tasks.md) | Implemented | 2026-12-01 | `daily_attendances`, `attendance_edit_requests`, `tasks`, `employees`, `user_profiles`, `feature_access` | `TaskCard.jsx`, `ListViewRow.jsx`, `TaskTreeView.jsx`, `TaskListView.jsx`, `CentralisedTaskBoard.jsx`, `ExecutiveSummary.jsx`, `SubmissionHistory.jsx`, `WorkspaceModals.jsx`, `unmarkedAttendanceTaskService.js`, `hierarchyUtils.js`, `hierarchyService.js`, `taskUtils.js` | Antigravity session |
| [RBAC Tooltip Sync & Governance](./rbac_tooltips_and_access_simulator.md) | Implemented | 2026-11-27 | None | `rbacCatalog.js`, `RoleTooltip.jsx`, `RoleTooltip.css`, `UserEditorModal.jsx`, `UserManagement.css`, `.agent/rules/rbac-and-security.md`, `.agent/skills/rbac-documentation-sync/SKILL.md` | Antigravity session |
| [Zoho Books Draft Invoicing Integration](./zoho_books_draft_invoicing.md) | Implemented | 2026-12-02 | `verticals`, `user_profiles`, `billing_zoho_draft_invoices`, `billing_zoho_catalog_cache` | `zoho-books-service/index.ts`, `zohoBooksService.js`, `ZohoInvoicingBoard.jsx`, `ContentRouter.jsx`, `verticals.js`, `verticalFeatures.js`, `useRBAC.js`, `rbacCatalog.js` | Antigravity session |
| [Extensible Employee States & "On Hold" Lifecycle](./employee_extensible_states.md) | Implemented | 2026-12-01 | `employee_status_definitions` (new), `employees`, `user_profiles`, `vertical_access`, `feature_access`, `tasks`, `employee_history`, `security_audit_logs` | `employeeStatusService.js`, `employeeRequestService.js`, `employeeService.js`, `attendanceService.js`, `useEmployees.js`, `useAssignees.js`, `EmployeeManagement.jsx`, `EmployeeStatusChangeModal.jsx`, `EmployeeCard.jsx`, `EmployeeListRow.jsx`, `EmployeeFormSections.jsx`, `EmployeeTree.jsx`, `SubmissionHistory.jsx`, `fieldFormatters.js`, `rbacCatalog.js` | Antigravity session |
| [Employee Missing-Docs Filters & Attendance Exemption Toggle](./employee_missing_docs_filters_and_attendance_exempt_ui.md) | Implemented | 2026-12-01 | `employees` (existing columns + existing `rpc_set_employee_attendance_exempt`) | `EmployeeManagement.jsx`, `EmployeeCard.jsx`, `EmployeeListRow.jsx`, `EmployeeForm.jsx`, `EmployeeFormSections.jsx`, `employeeUtils.js`, `attendanceExemptionService.js`, `Employees.css`, `EmployeeForm.css`, `rbacCatalog.js` | Antigravity session |
| [Attendance Joining Date Bound](./attendance_joining_date_bound.md) | Implemented | 2026-12-02 | `employees` (read), `daily_attendances`, `attendance_edit_requests` | `EmployeeAttendanceBoard.jsx`, `AttendanceGrid.jsx`, `AttendanceMobileList.jsx`, `AttendanceSuggestEditModal.jsx`, `SingleEmployeeBulkUpdateModal.jsx`, `attendanceService.js`, `attendanceDateUtils.js`, `unmarkedAttendanceCopyUtils.js` | Antigravity session |
| [Employee Full Lifecycle (Pre-Joining, Date of Exit & Rejoiner Tracking)](./employee_full_lifecycle.md) | Implemented | 2026-12-02 | `employee_status_definitions`, `employees`, `employee_history`, `daily_attendances`, `attendance_edit_requests`, `tasks` | `EmployeeStatusChangeModal.jsx`, `EmployeeForm.jsx`, `EmployeeFormSections.jsx`, `EmployeeManagement.jsx`, `EmployeeCard.jsx`, `EmployeeListRow.jsx`, `EmployeeCSVDownload.jsx`, `SubmissionHistory.jsx`, `EmployeeAttendanceBoard.jsx`, `AttendanceGrid.jsx`, `AttendanceMobileList.jsx`, `SingleEmployeeBulkUpdateModal.jsx`, `employeeStatusService.js`, `employeeService.js`, `employeeRequestService.js`, `attendanceDateUtils.js`, `unmarkedAttendanceCopyUtils.js`, `rbacCatalog.js` | Antigravity session |
| [Mobile Modals, Forms & Pickers UX Overhaul](./mobile_modals_and_forms_ux_overhaul.md) | Implemented | 2026-12-03 | None | `index.html`, `useVisualViewport.js`, `App.jsx`, `MobileLayout.jsx`, `MobileLayout.css`, `BaseDropdown.jsx`, `DropdownSystem.css`, `TaskModal.css`, `ManagementForms.css`, `systemModals.css`, `EmployeeStatusChangeModal.css`, `ZohoInvoicingBoard.css`, `RejectionModal.css`, `HubTaskForm.jsx` | Antigravity session |
| [Magic Task Creator](./magic_task_creator.md) | Implemented | 2026-12-22 | `tasks`, `task_context_links`, `hubs`, `hub_functions`, `employees` (existing, no schema changes) | `src/features/magic-task-creator/*`, `TaskController.jsx`, `useTaskController.js`, `HubTaskForm.jsx`, `MasterPageHeader.jsx`, `MobileHeader.jsx` | Antigravity session |
| [Smart Search & Contextual Auto-Filter](./smart_search_auto_filter.md) | Implemented | 2026-12-22 | None (client-side filtering on existing fetched state) | `src/features/smart-search/*`, `SearchBar.jsx`, `MasterPageHeader.jsx`, `DesktopHeader.jsx`, `MobileHeader.jsx`, `TaskController.jsx`, `useTaskFilters.js`, `EmployeeManagement.jsx`, `EmployeeAttendanceBoard.jsx`, `HubManagement.jsx`, `HubFunctionManagement.jsx`, `UserManagement.jsx`, `DepartmentManagement.jsx`, `EmployeeRoleManagement.jsx`, `RuleManagement.jsx`, `TutorialHub.jsx` | Antigravity session |
| [Attendance Board Download](./attendance_board_download.md) | Implemented | 2026-12-22 | `employees`, `daily_attendances`, `attendance_edit_requests`, `hubs`, `departments` (read-only, already loaded) | `EmployeeAttendanceBoard.jsx`, `AttendanceBoardHeader.jsx`, `EmployeeAttendanceBoard.css`, `Icons.jsx`, `attendanceExportUtils.js`, `rbacCatalog.js` | Antigravity session |
| [Billing — Operator Meter Capture & WhatsApp Share (1C)](./billing_operator_meter_capture.md) | Implemented | 2026-12-23 | `hubs`, `billing_tentative_partners`, `billing_hub_meters`, `billing_meter_readings`, `billing_meter_reading_events`, `billing-meter-photos` (existing, no schema changes) | `billingMeterCaptureService.js`, `MeterReadingCapture.jsx`, `MeterReadingCapture.css`, `MeterReadingsBoard.jsx` | Antigravity session |
| [Billing — Meter Readings & Meter Setup Split + RBAC](./billing_meter_setup_rbac_split.md) | Implemented | 2026-12-23 | `billing_hub_meters`, `billing_meter_assignment_history`, `billing_tentative_partners` (RLS policies + helper functions only) | `verticalFeatures.js`, `useRBAC.js`, `verticalRegistry.js`, `ContentRouter.jsx`, `rbacCatalog.js`, `BillingSubSidebar.jsx`, `BillingAccountsOverview.jsx`, `MeterReadingsBoard.jsx`, `MeterSetupBoard.jsx`, `HubMetersSetup.jsx` | Antigravity session |
| [Billing — Meter Reading Maker-Checker Approval & Controls (1D)](./billing_meter_maker_checker_approval.md) | Implemented | 2026-12-27 | `billing_meter_readings` (+ `accepted_anomaly_flags`, `anomalies_accepted_*`), `billing_meter_reading_events`, `billing_hub_meters`, `billing_tentative_partners` (RPCs + accept-anomaly split + inline meter linking) | `billingMeterApprovalService.js`, `useMeterReviewActions.js`, `MeterReviewDrawer.jsx`, `MeterReadingsBoard.jsx`, `MeterReadingsNavigator.jsx`, `MeterReadingCapture.jsx`, `CaptureReviewForm.jsx`, `MeterHistoryModal.jsx`, `rbacCatalog.js` | Antigravity session |
| [Roster Manager (Pre-Filled Hub Roster, 7-Day Phone Strip & Faded Board Shifts)](./roster_manager.md) | Implemented | 2026-12-28 | `employee_schedule_plans`, `employee_schedule_plan_entries` (+ `shift_type`), `vw_latest_approved_schedules`, `daily_attendances` | `AttendanceBoardHeader.jsx`, `RosterManagerModal.jsx`, `AttendanceSelfService.jsx`, `UpcomingRosterCard.jsx`, `AttendanceGrid.jsx`, `AttendanceMobileList.jsx`, `useAttendanceBoard.js`, `rosterWorkbookUtils.js`, `rosterService.js`, `rbacCatalog.js` | Antigravity session |
| [Leave Application Manager Tasks (Maker-Checker)](./leave_application_manager_tasks.md) | Implemented | 2026-12-30 | `tasks`, `task_context_links`, `attendance_edit_requests`, `daily_attendances`, `employee_leave_ledgers` | `unmarkedAttendanceTaskService.js`, `QuickMarkAttendance.jsx`, `QuickMarkAttendance.css`, `UnmarkedAttendanceActionPanel.jsx`, `UnmarkedAttendanceActionPanel.css`, `rbacCatalog.js` | Antigravity session |
| [Cross-Platform Push Notifications (PWA, Web, iOS A2HS & Android) + Permission Prompt](./cross_platform_push_notifications.md) | Implemented | 2026-12-30 | `fcm_tokens`, `notifications`, `notification_web_push_subscriptions` | `App.jsx`, `AuthContext.jsx`, `PushNotificationContext.jsx`, `HomeMobileTray.jsx`, `NotificationBell.jsx`, `NotificationPermissionModal.jsx`, `UserProfile.jsx`, `MobileProfileSheet.jsx`, `usePushNotifications.js`, `pushNotificationService.js`, `serviceWorkerService.js`, `src/sw.js`, `vite.config.js`, `send-push/index.ts` | Antigravity session |

---

## Deferred Features

Features that have been planned but consciously set aside. Do not build these without
re-reading the document and getting fresh approval.

| Feature | Deferred On | Reason Summary |
|---|---|---|
| _(none yet)_ | — | — |

---

## Superseded Plans

Old plans that have been replaced. Kept here for historical audit trail.

| Old Feature | Superseded By | Date |
|---|---|---|
| _(none yet)_ | — | — |
