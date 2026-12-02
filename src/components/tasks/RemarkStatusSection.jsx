import React from 'react';
import { IconChevronDown, IconChevronRightSingle } from '../ui/Icons';

/**
 * RemarkStatusSection
 * Shared collapsible employee-status group wrapper (Active, On Hold, Pre-Joining,
 * Inactive, Unassigned, etc.) used by both Kanban and List views on Remarks Manager.
 */
const RemarkStatusSection = ({ statusGroup, isCollapsed, onToggle, children }) => {
  const empCount = statusGroup.employees.length;
  const remarkCount = statusGroup.totalRemarks;
  const isDimmed = !statusGroup.isDefaultVisible && !statusGroup.isUnassigned;

  return (
    <section
      className={`remark-status-group${isDimmed ? ' remark-status-group--dimmed' : ''}`}
      data-status={statusGroup.statusKey}
    >
      <button
        type="button"
        className="remark-status-header"
        aria-expanded={!isCollapsed}
        onClick={onToggle}
      >
        <span className="remark-status-header-left">
          <span className="remark-status-chevron" aria-hidden="true">
            {isCollapsed ? <IconChevronRightSingle size={14} /> : <IconChevronDown size={14} />}
          </span>
          <span className={statusGroup.badgeClass}>{statusGroup.label}</span>
          <span className="remark-status-meta">
            {statusGroup.isUnassigned
              ? `${remarkCount} ${remarkCount === 1 ? 'remark' : 'remarks'}`
              : `${empCount} ${empCount === 1 ? 'employee' : 'employees'} · ${remarkCount} ${remarkCount === 1 ? 'remark' : 'remarks'}`}
          </span>
        </span>
        <span className="remark-status-divider" aria-hidden="true" />
      </button>
      {!isCollapsed && <div className="remark-status-body">{children}</div>}
    </section>
  );
};

export default RemarkStatusSection;
