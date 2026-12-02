import React from 'react';
import { IconChevronDown, IconChevronRight, IconEdit, IconTrash } from '../../components/ui/Icons';
import { statusIsDefaultVisible } from '../../services/employees/employeeStatusService';

/**
 * EmployeeTreeCard
 * A simplified card for the hierarchy tree view.
 * Displays Name, Role Code, Dept Code, and Hub Code with aligned toggle and actions.
 */
const EmployeeTreeCard = ({ 
  emp, 
  user,
  onEdit, 
  onView,
  onDelete, 
  permissions = {},
  statusMap,
  isSelected = false,
  onSelect,
  className = '',
  hasChildren,
  isExpanded,
  onToggle
}) => {
  const isCurrentUser = Boolean(
    user && (
      (user.employeeId && emp.id && emp.id === user.employeeId) ||
      (user.id && emp.user_id && emp.user_id === user.id) ||
      (user.email && emp.email && emp.email.toLowerCase() === user.email.toLowerCase())
    )
  );
  const isAccessibleReportee = Boolean(emp.user_id && user?.reporteeUserIds?.includes(emp.user_id));
  const isInactiveVisual = !statusIsDefaultVisible(emp.status, statusMap);

  return (
    <div 
      className={`employee-tree-card ${isInactiveVisual ? 'inactive' : ''} ${isSelected ? 'selected' : ''} ${isCurrentUser ? 'is-current-user' : ''} ${isAccessibleReportee ? 'is-accessible-reportee' : ''} ${className}`}
      onDoubleClick={() => (onView ? onView(emp) : onEdit?.(emp))}
    >
      {/* Tree Expand/Collapse Toggle */}
      <div className="tree-toggle-container">
        {hasChildren ? (
          <button 
            type="button"
            className="tree-toggle-btn" 
            onClick={(e) => { e.stopPropagation(); onToggle(); }}
            title={isExpanded ? 'Collapse branch' : 'Expand branch'}
            aria-label={isExpanded ? `Collapse ${emp.full_name}` : `Expand ${emp.full_name}`}
            aria-expanded={isExpanded}
          >
            {isExpanded ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
          </button>
        ) : (
          <span className="tree-toggle-spacer" aria-hidden="true" />
        )}
      </div>

      {/* Selection Checkbox */}
      {onSelect && (
        <div className="selection-area tree-card-selection" onClick={(e) => { e.stopPropagation(); onSelect(emp.id); }}>
          <div className={`selection-checkbox ${isSelected ? 'checked' : ''}`}>
            {isSelected && '✓'}
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="tree-card-content">
        <div className="tree-card-header">
          <h3 className="tree-card-name" title={emp.full_name}>
            {emp.full_name}
          </h3>
          {hasChildren && (
            <span className="reportee-count-badge" title={`${emp.children?.length || 0} direct reportees`}>
              {emp.children?.length || 0}
            </span>
          )}
          {isCurrentUser && <span className="current-user-badge">YOU</span>}
        </div>
        
        <div className="tree-card-details">
          {emp.dept_code && <span className="dept-badge">{emp.dept_code}</span>}
          <span className="role-badge">{emp.role_code || 'NO ROLE'}</span>
          <span className="hub-badge">{emp.hub_code || 'NO HUB'}</span>
        </div>
      </div>

      {/* Hover Actions */}
      <div className="tree-card-actions">
        {(permissions.canUpdate || permissions.canCreate) && (
          <button 
            type="button"
            className="card-edit-button" 
            onClick={(e) => { e.stopPropagation(); if (onEdit) onEdit(emp); }} 
            title="Edit Employee"
            aria-label={`Edit ${emp.full_name}`}
          >
            <IconEdit size={14} />
          </button>
        )}
        {permissions.canDelete && (
          <button 
            type="button"
            className="card-delete-button" 
            onClick={(e) => { e.stopPropagation(); if (onDelete) onDelete(emp.id); }} 
            title="Delete Employee"
            aria-label={`Delete ${emp.full_name}`}
          >
            <IconTrash size={14} />
          </button>
        )}
      </div>
    </div>
  );
};

export default EmployeeTreeCard;
