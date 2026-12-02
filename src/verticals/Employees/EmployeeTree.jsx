import React, { useState, useMemo, useRef, useEffect } from 'react';
import { hierarchyUtils } from '../../utils/hierarchyUtils';
import { statusIsDefaultVisible } from '../../services/employees/employeeStatusService';
import EmployeeTreeCard from './EmployeeTreeCard';
import './Employees.css';

/**
 * EmployeeTree
 * 
 * Visualizes the organizational structure as a nested tree.
 * Features:
 * - Simplified compact cards (Name, Role, Hub).
 * - Collapsible branches with +/- toggles.
 * - Defaults to showing current user's upstream path.
 */
const isSameUser = (emp, user) => {
  if (!emp || !user) return false;
  if (user.employeeId && emp.id && emp.id === user.employeeId) return true;
  if (user.id && emp.user_id && emp.user_id === user.id) return true;
  if (user.email && emp.email && emp.email.toLowerCase() === user.email.toLowerCase()) return true;
  return false;
};

const EmployeeTree = ({ 
  employees = [], 
  user, 
  onEdit,
  onView,
  onDelete,
  permissions = {},
  statusMap,
  showInactive = false,
  selectedIds = [],
  onSelect
}) => {
  const [expandedIds, setExpandedIds] = useState(new Set());
  const [showOthersIds, setShowOthersIds] = useState(new Set());
  const hasInitializedRef = useRef(false);

  const visibleEmployees = useMemo(
    () => (showInactive ? employees : employees.filter(e => statusIsDefaultVisible(e.status, statusMap))),
    [employees, showInactive, statusMap]
  );

  // Build tree from flat data (cycle-safe via hierarchyUtils.buildTree)
  const treeData = useMemo(() => {
    return hierarchyUtils.buildTree(visibleEmployees, 'id', 'manager_id');
  }, [visibleEmployees]);

  // All nodes that have at least one child (used for Expand All / Collapse All)
  const expandableIds = useMemo(() => {
    const ids = [];
    const visited = new Set();
    const walk = (nodes) => {
      for (const n of nodes) {
        if (visited.has(n.id)) continue;
        visited.add(n.id);
        if (n.children && n.children.length > 0) {
          ids.push(n.id);
          walk(n.children);
        }
      }
    };
    walk(treeData);
    return ids;
  }, [treeData]);

  // Identify the "Management Line" (Path from Roots to Current User)
  const pathIds = useMemo(() => {
    if (!user || !visibleEmployees.length) return new Set();
    const currentUser = visibleEmployees.find(e => isSameUser(e, user));
    if (!currentUser) return new Set();
    const ancestors = hierarchyUtils.getAncestors(visibleEmployees, currentUser.id, 'id', 'manager_id');
    return new Set([...ancestors.map(a => a.id), currentUser.id]);
  }, [user, visibleEmployees]);

  useEffect(() => {
    if (pathIds.size > 0 && !hasInitializedRef.current) {
      setExpandedIds(new Set(pathIds));
      hasInitializedRef.current = true;
    }
  }, [pathIds]);

  const toggleNode = (nodeId) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  };

  const toggleShowOthers = (parentId) => {
    setShowOthersIds(prev => {
      const next = new Set(prev);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  };

  const handleExpandAll = () => {
    setExpandedIds(new Set(expandableIds));
    setShowOthersIds(new Set(expandableIds));
  };

  const handleCollapseAll = () => {
    setExpandedIds(new Set());
    setShowOthersIds(new Set());
  };

  const renderNode = (node, visited = new Set()) => {
    if (!node || visited.has(node.id)) return null;
    const nextVisited = new Set(visited);
    nextVisited.add(node.id);

    const children = node.children || [];
    const hasChildren = children.length > 0;
    const isExpanded = expandedIds.has(node.id);
    const isOnPath = pathIds.has(node.id);
    const isShowingOthers = showOthersIds.has(node.id);

    // Focused View Logic: On the management line, separate the direct path child from sibling reportees
    let primaryChildren = children;
    let otherChildren = [];

    if (isOnPath) {
      const pathChild = children.find(c => pathIds.has(c.id));
      if (pathChild) {
        primaryChildren = [pathChild];
        otherChildren = children.filter(c => c.id !== pathChild.id);
      } else {
        // Terminal point of current user's path: treat all reportees as collapsible siblings
        primaryChildren = [];
        otherChildren = children;
      }
    }

    return (
      <div key={node.id} className={`tree-node-wrapper ${hasChildren ? (isExpanded ? 'is-expanded' : 'is-collapsed') : 'is-leaf'}`}>
        <div className="card-container">
          <EmployeeTreeCard 
            emp={node}
            user={user}
            onEdit={onEdit}
            onView={onView}
            onDelete={onDelete}
            permissions={permissions}
            statusMap={statusMap}
            isSelected={selectedIds.includes(node.id)}
            onSelect={onSelect}
            hasChildren={hasChildren}
            isExpanded={isExpanded}
            onToggle={() => toggleNode(node.id)}
          />
        </div>
        
        {hasChildren && isExpanded && (
          <div className="tree-children">
            {/* Render direct management line child (or all children if not on focused path) */}
            {primaryChildren.map(child => renderNode(child, nextVisited))}
            
            {/* Show "+N other reportees" trigger when sibling reportees are collapsed */}
            {otherChildren.length > 0 && !isShowingOthers && (
              <div className="show-others-item">
                <button 
                  type="button"
                  className="show-others-btn" 
                  onClick={() => toggleShowOthers(node.id)}
                >
                  <span className="others-count">+{otherChildren.length}</span>
                  <span>other {otherChildren.length === 1 ? 'reportee' : 'reportees'}</span>
                </button>
              </div>
            )}

            {/* Render sibling reportees when expanded */}
            {otherChildren.length > 0 && isShowingOthers && (
              <>
                <div className="others-header">
                  <span className="others-label">Other Reportees ({otherChildren.length})</span>
                  <button type="button" className="hide-others-link" onClick={() => toggleShowOthers(node.id)}>Hide</button>
                </div>
                {otherChildren.map(child => renderNode(child, nextVisited))}
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  if (!visibleEmployees.length) {
    return <div className="empty-state">{showInactive ? 'No employees found.' : 'No active employees found.'}</div>;
  }

  return (
    <div className="employee-tree-container">
      <div className="employee-tree-toolbar">
        <span className="employee-tree-summary">
          {visibleEmployees.length} {showInactive ? 'total' : 'active'} · {treeData.length} top-level
        </span>
        {expandableIds.length > 0 && (
          <div className="employee-tree-toolbar-actions">
            <button type="button" className="halo-button tree-toolbar-btn" onClick={handleExpandAll}>
              Expand All
            </button>
            <button type="button" className="halo-button tree-toolbar-btn" onClick={handleCollapseAll}>
              Collapse All
            </button>
          </div>
        )}
      </div>

      <div className="tree-root-group">
        {treeData.map(rootNode => (
          <div key={rootNode.id} className="tree-root">
            {renderNode(rootNode)}
          </div>
        ))}
      </div>
    </div>
  );
};

export default EmployeeTree;
