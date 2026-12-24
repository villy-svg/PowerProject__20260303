// @prod-critical
import React, { useState, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { resolveTooltipContent } from '../../constants/rbacCatalog';
import './RoleTooltip.css';

/**
 * RoleTooltip
 *
 * Portal-based hover tooltip for RBAC role-level buttons, Scope cards,
 * Capability Level cards, and Master Role options.
 * Renders into document.body via createPortal (escapes all overflow clipping).
 * Uses position:fixed with viewport-relative coordinates from getBoundingClientRect().
 *
 * All capability copy & label normalization live in `src/constants/rbacCatalog.js`
 * (Single Source of Truth — see `.agent/rules/rbac-and-security.md §6`).
 *
 * Includes viewport edge detection:
 * - Flips below the anchor when too close to the top.
 * - Shifts left/right if too close to the edge of the screen, while keeping the caret pointing at the anchor.
 */

const TOOLTIP_WIDTH = 280;
const HALF_WIDTH = TOOLTIP_WIDTH / 2;
const VIEWPORT_PAD = 10;
const TOOLTIP_HEIGHT_ESTIMATE = 260; // px — used for viewport edge detection

function renderPermList(items, variant, icon) {
  if (!items.length) return null;
  return (
    <ul className={`role-tooltip-list role-tooltip-list--${variant}`}>
      {items.map((item, i) => (
        <li key={i}>
          <span className={`perm-icon perm-icon--${variant === 'can' ? 'yes' : 'no'}`}>{icon}</span>
          {item}
        </li>
      ))}
    </ul>
  );
}

const RoleTooltip = ({
  level,
  contextName,
  isFeature,
  tooltipType = 'role',
  fullWidth = false,
  children,
}) => {
  const [isVisible, setIsVisible] = useState(false);
  const [coords, setCoords]       = useState({ top: 0, left: 0, flipBelow: false, caretOffset: 0 });
  const anchorRef = useRef(null);

  const {
    badge,
    headline,
    color,
    canonicalContextName,
    can,
    cannot,
    summary,
  } = resolveTooltipContent({ tooltipType, level, contextName });

  const show = useCallback(() => {
    if (anchorRef.current) {
      const rect = anchorRef.current.getBoundingClientRect();
      const centreX = rect.left + rect.width / 2;
      const flipBelow = rect.top < TOOLTIP_HEIGHT_ESTIMATE + 12;
      const finalLeft = Math.max(
        HALF_WIDTH + VIEWPORT_PAD,
        Math.min(centreX, window.innerWidth - HALF_WIDTH - VIEWPORT_PAD)
      );

      setCoords({
        top: flipBelow ? rect.bottom + 10 : rect.top,
        left: finalLeft,
        flipBelow,
        caretOffset: centreX - finalLeft,
      });
    }
    setIsVisible(true);
  }, []);

  const hide = useCallback(() => setIsVisible(false), []);

  return (
    <div
      ref={anchorRef}
      className={`role-tooltip-anchor${fullWidth ? ' role-tooltip-anchor--block' : ''}`}
      onMouseEnter={show}
      onMouseLeave={hide}
    >
      {children}

      {isVisible && createPortal(
        <div
          className={`role-tooltip${coords.flipBelow ? ' role-tooltip--below' : ''}`}
          role="tooltip"
          style={{
            '--tooltip-accent': color,
            '--caret-offset': `${coords.caretOffset}px`,
            top: coords.top,
            left: coords.left,
          }}
        >
          {/* Header */}
          <div className="role-tooltip-header">
            <span className="role-tooltip-badge">{badge}</span>
            <span className="role-tooltip-headline">{headline}</span>
          </div>

          {/* Context line (vertical/feature buttons only) */}
          {tooltipType === 'role' && (canonicalContextName || contextName) && (
            <p className="role-tooltip-context">
              For <strong>{canonicalContextName || contextName}</strong> {isFeature ? 'feature' : 'vertical'}
            </p>
          )}

          {/* Permissions */}
          <div className="role-tooltip-perms">
            {renderPermList(can, 'can', '✓')}
            {renderPermList(cannot, 'cannot', '✕')}
          </div>

          {/* Summary */}
          {summary && <p className="role-tooltip-summary">{summary}</p>}

          {/* Caret */}
          <div className="role-tooltip-caret" />
        </div>,
        document.body
      )}
    </div>
  );
};

export default RoleTooltip;
