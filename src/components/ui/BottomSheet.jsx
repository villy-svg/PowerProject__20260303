// @prod-critical
import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useBackButtonClose } from '../../app/contexts/AppNavigationContext';

const SWIPE_DISMISS_PX = 72;

/**
 * BottomSheet
 *
 * Portaled mobile bottom sheet with swipe-down-to-dismiss, Escape-key
 * dismissal, backdrop tap dismissal, and Android back-button integration.
 */
const BottomSheet = ({
  isOpen = true,
  onClose,
  ariaLabel = 'Bottom sheet',
  swipeable = true,
  showHandle = true,
  overlayClassName = '',
  className = '',
  handleZoneClassName = '',
  children,
}) => {
  const sheetRef = useRef(null);
  const dragStartY = useRef(null);
  const dragDeltaY = useRef(0);
  const canClose = typeof onClose === 'function';

  useBackButtonClose(isOpen, () => {
    if (canClose) onClose();
  });

  useEffect(() => {
    if (!isOpen || !canClose) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, canClose, onClose]);

  if (!isOpen) return null;

  const handleTouchStart = (e) => {
    if (!swipeable || !e.touches?.[0]) return;
    dragStartY.current = e.touches[0].clientY;
    dragDeltaY.current = 0;
    sheetRef.current?.classList.add('sys-sheet--dragging');
  };

  const handleTouchMove = (e) => {
    if (!swipeable || dragStartY.current === null || !e.touches?.[0]) return;
    const delta = Math.max(0, e.touches[0].clientY - dragStartY.current);
    dragDeltaY.current = delta;
    if (sheetRef.current) {
      sheetRef.current.style.transform = `translate3d(0, ${delta}px, 0)`;
    }
  };

  const handleTouchEnd = () => {
    if (dragStartY.current === null) return;
    const shouldDismiss = dragDeltaY.current >= SWIPE_DISMISS_PX;
    dragStartY.current = null;
    dragDeltaY.current = 0;
    if (sheetRef.current) {
      sheetRef.current.classList.remove('sys-sheet--dragging');
      sheetRef.current.style.transform = '';
    }
    if (shouldDismiss && canClose) onClose();
  };

  return createPortal(
    <div
      className={`sys-sheet-overlay ${overlayClassName}`.trim()}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onClick={(e) => {
        if (e.target === e.currentTarget && canClose) onClose();
      }}
    >
      <div className={`sys-sheet ${className}`.trim()} ref={sheetRef}>
        {showHandle && (
          <div
            className={`sys-sheet-handle-zone ${handleZoneClassName}`.trim()}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onTouchCancel={handleTouchEnd}
          >
            <span className="sys-sheet-handle" aria-hidden="true" />
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body
  );
};

export default BottomSheet;
