import React, { useState, useRef } from 'react';
import { IconEdit, IconTrash, IconChevronDown, IconUpload } from '../../components/ui/Icons';
import { resolvePriorityLabel } from '../../registry/verticalRegistry';
import {
  getStatusBadgeClass,
  getStatusBadgeVariant,
} from '../../services/employees/employeeStatusService';

/**
 * EmployeeCard
 * Grid/Tile view item for an employee. (North Star: TaskCard structure)
 */
const EmployeeCard = ({
  emp,
  onEdit,
  onView,
  onUpload,
  onDelete,
  onToggleStatus,
  statusMap,
  permissions = {},
  availableHubs,
  onUpdateHub,
  isSelected = false,
  onSelect,
  isExpanded: controlledIsExpanded,
  onToggleExpand,
  className = '',
  remarks = []
}) => {
  const [isEditingHub, setIsEditingHub] = useState(false);
  const [selectedHubId, setSelectedHubId] = useState(emp.hub_id || 'ALL');
  const statusVariant = getStatusBadgeVariant(emp.status, statusMap);
  const statusBadgeClass = getStatusBadgeClass(emp.status, statusMap);
  const [showRemarksDropdown, setShowRemarksDropdown] = useState(false);
  const [internalExpanded, setInternalExpanded] = useState(false);
  const lastTapRef = useRef(0);

  // Controlled-by-default, uncontrolled fallback so EmployeeCard supports tap-to-expand on touch devices
  const isExpanded = typeof controlledIsExpanded === 'boolean' ? controlledIsExpanded : internalExpanded;

  const isInteractiveTarget = (target) => Boolean(
    target?.closest('button, select, input, a, .task-selection-area, .card-remarks-dropdown')
  );

  const handleCardClick = (e) => {
    if (isInteractiveTarget(e.target)) return;
    if (onToggleExpand) {
      onToggleExpand();
    } else {
      setInternalExpanded((prev) => !prev);
    }
  };

  // Match TaskCard touch double-tap so phone users can still open View Details
  const handleTouchEnd = (e) => {
    if (isInteractiveTarget(e.target)) return;
    const now = Date.now();
    if (now - lastTapRef.current < 300 && now - lastTapRef.current > 30) {
      e.preventDefault();
      onView?.(emp);
    }
    lastTapRef.current = now;
  };

  const handleHubDoubleClick = (e) => {
    e.stopPropagation();
    if (!permissions.canUpdate) return;
    setIsEditingHub(true);
    setSelectedHubId(emp.hub_id || 'ALL');
  };

  const handleHubChange = async (e) => {
    e.stopPropagation();
    const newHubId = e.target.value;
    setSelectedHubId(newHubId);
    setIsEditingHub(false);
    if (onUpdateHub && newHubId !== (emp.hub_id || 'ALL')) {
      await onUpdateHub(emp.id, newHubId);
    }
  };

  const handleHubBlur = () => {
    setIsEditingHub(false);
  };

  return (
    <div
      id={`emp-card-${emp.id}`}
      className={`task-card-master employee-card emp-status-tone--${statusVariant} ${emp.status === 'Inactive' ? 'inactive' : ''} ${isSelected ? 'selected' : ''} ${isExpanded ? 'is-expanded' : ''} ${className}`}
      onClick={handleCardClick}
      onTouchEnd={handleTouchEnd}
      onDoubleClick={() => onView?.(emp)}
      title="Double-click to view"
    >
      {/* Row 0: Header (Selection) */}
      <div className="card-header-row">
        <div className="task-selection-area card-selection" onClick={(e) => { e.stopPropagation(); if (onSelect) onSelect(emp.id); }}>
          <div className={`selection-checkbox ${isSelected ? 'checked' : ''}`}>
            {isSelected && '✓'}
          </div>
        </div>
      </div>

      {/* Row 1: Metadata (Badges) */}
      <div className="card-row-1">
        <span className={statusBadgeClass}>
          {emp.status}
        </span>
        <span className="dept-badge">{emp.dept_code || 'NO DEPT'}</span>
        <span
          className={`hub-badge ${!emp.hub_id ? 'null-hub' : ''} ${isEditingHub ? 'editing' : ''}`}
          onDoubleClick={handleHubDoubleClick}
          title="Double-click to change primary hub"
        >
          {isEditingHub ? (
            <select
              value={selectedHubId}
              onChange={handleHubChange}
              onBlur={handleHubBlur}
              autoFocus
              onClick={(e) => e.stopPropagation()}
              className="hub-select-mini"
            >
              <option value="ALL">ALL</option>
              {availableHubs?.map(h => <option key={h.id} value={h.id}>{h.hub_code}</option>)}
            </select>
          ) : (
            emp.hub_code || 'NO HUB'
          )}
        </span>
        <span className="role-badge">{emp.role_code || 'NO ROLE'}</span>
        {emp.is_app_user ? (
          <span className="app-user-badge-mini" title="Has App Access">USER</span>
        ) : (
          <span className="badge-base badge-danger u-text-xs" title="Not onboarded">NOT USER</span>
        )}
        {emp.isDuplicate && <span className="duplicate-badge-mini">DUP</span>}
        {(!emp.account_number || !emp.ifsc_code || !emp.account_name) && (
          <span className="badge-base badge-danger u-text-xs">BANK NA</span>
        )}
        {!emp.pan_number && (
          <span className="badge-base badge-danger u-text-xs">PAN NA</span>
        )}
        {/* Signed declaration form not yet uploaded (flag maintained by DB trigger) */}
        {!emp.declaration_uploaded && (
          <span className="badge-base badge-danger u-text-xs" title="Signed declaration form not uploaded">DEC NA</span>
        )}
        {/* Temporary compliance badge: profile picture not yet uploaded */}
        {!emp.avatar_url && (
          <span className="badge-base badge-warning u-text-xs" title="Profile picture not uploaded">PRO NA</span>
        )}
        {emp.attendance_exempt && (
          <span className="badge-base badge-info u-text-xs" title="Excluded from daily Unmarked Attendance manager tasks">ATT EXEMPT</span>
        )}
      </div>

      {/* Row 2: Title (Name) */}
      <div className="card-row-2">
        <h3 className="card-task-name employee-card-name">
          {emp.full_name || 'Unnamed Employee'}
        </h3>
      </div>

      {/* Detail Row (Contact & Manager) — Manager stays visible; contact details expand on hover/tap */}
      <div className="employee-card-contact">
        <div className="employee-card-details">
          <div className="employee-card-details-meta">
            <span>ID: {emp.badge_id || emp.id?.slice(0, 8)}</span>
            {emp.hire_date && <span className="u-fw-600 u-text-brand-green">📅 Joined: {new Date(emp.hire_date).toLocaleDateString()}</span>}
            {emp.rejoin_date && <span className="u-fw-600">🔄 Rejoined: {new Date(emp.rejoin_date).toLocaleDateString()}</span>}
            {emp.exit_date && <span className="u-fw-600">🚪 Exit: {new Date(emp.exit_date).toLocaleDateString()}</span>}
          </div>
          <span>📞 {emp.phone || 'N/A'}</span>
          {emp.email && <span className="employee-card-email">✉️ {emp.email}</span>}
        </div>
        {emp.manager_name && emp.manager_name !== 'None' && (
          <div className="manager-info">👤 Mgr: {emp.manager_name}</div>
        )}
      </div>

      {/* Row 3: Controls (Actions) */}
      <div className="card-row-3">
        <div className="card-navigation">
          <button
            className={`role-select-btn halo-button ${showRemarksDropdown ? 'active' : ''}`}
            onClick={(e) => { e.stopPropagation(); setShowRemarksDropdown(!showRemarksDropdown); }}
            title="Toggle Remarks summary"
          >
            {showRemarksDropdown ? 'Hide Remarks' : `Remarks (${remarks.length})`}
          </button>
        </div>
        
        <div className="task-management-actions">
          {(permissions.canUpdate || permissions.canCreate) && (
            <>
              <button
                className="action-icon-btn"
                onClick={(e) => { e.stopPropagation(); onUpload(emp); }}
                title="Upload Documents"
              >
                <IconUpload size={14} />
              </button>
              <button
                className="action-icon-btn"
                onClick={(e) => { e.stopPropagation(); onEdit(emp); }}
                title="Edit Employee"
              >
                <IconEdit size={14} />
              </button>
            </>
          )}
          {permissions.canUpdate && (
            <button
              className={`action-icon-btn ${emp.status !== 'Active' ? 'u-text-brand-green' : ''}`}
              onClick={(e) => { e.stopPropagation(); onToggleStatus(emp.id, emp.status); }}
              title="Change Employee Status"
            >
              <IconChevronDown size={14} className={emp.status !== 'Active' ? 'u-rotate-180' : ''} />
            </button>
          )}
          {permissions.canDelete && (
            <button
              className="action-icon-btn delete"
              onClick={(e) => { e.stopPropagation(); onDelete(emp.id); }}
              title="Delete"
            >
              <IconTrash size={14} />
            </button>
          )}
        </div>
      </div>

      {showRemarksDropdown && (
        <div className="card-remarks-dropdown" onClick={(e) => e.stopPropagation()}>
          {remarks.length === 0 ? (
            <div className="remark-empty-state">No remarks assigned</div>
          ) : (
            remarks.map((r) => (
              <div key={r.id} className="remark-summary-item" title={r.description || r.text}>
                <span className="remark-summary-text">{r.text}</span>
                <div className="remark-summary-meta">
                  <span className={`result-badge badge-sm-uppercase pri-${(r.priority || 'Medium').toLowerCase()}`}>
                    {resolvePriorityLabel(r.priority, r.verticalId)}
                  </span>
                  <span className={`result-badge badge-sm-uppercase stage-${(r.stageId || 'BACKLOG').toLowerCase().replace(/_/g, '-')}`}>
                    {r.stageId || 'Backlog'}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

export default EmployeeCard;
