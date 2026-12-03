import { useEffect } from 'react';

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const NON_KEYBOARD_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'file',
  'range',
  'color',
  'hidden',
]);

const isEditableElement = (el) => {
  if (!el || el.nodeType !== 1) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toUpperCase();
  if (!EDITABLE_TAGS.has(tag)) return false;
  if (tag === 'INPUT') {
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (NON_KEYBOARD_INPUT_TYPES.has(type)) return false;
  }
  return !el.disabled && !el.readOnly;
};

/**
 * useVisualViewport
 *
 * Mounted ONCE at the root (App.jsx). Tracks the browser's Visual Viewport API
 * on mobile viewports (<= 768px) to handle virtual keyboards across iOS Safari,
 * iOS Chrome, Android Chrome, and Capacitor WebViews:
 *   1. Sets `--visual-viewport-height`, `--visual-viewport-top`, and `--keyboard-height` on :root
 *   2. Toggles `body[data-keyboard="open"|"closed"]` so CSS rules respond declaratively
 *   3. Resets iOS Safari's stuck `offsetTop` gap on keyboard dismissal (`focusout`)
 *   4. Scrolls the active focused input/textarea into the visible viewport above the keyboard
 *
 * Skill compliance:
 *   - adaptive-ui-strategy §9 Mobile Modals, Virtual Keyboards & Pickers
 *   - runtime-stability-and-coding-health §3 Truthiness (null-guards on API)
 */
export const useVisualViewport = () => {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;

    // Track the baseline un-shrunk window height dynamically so orientation changes,
    // split-screen resizing, or navigation bar mode changes don't leave a stale height.
    let fullWindowHeight = Math.max(window.innerHeight, Math.round(vv.height));
    let wasKeyboardOpen = false;
    let scrollTimerId = null;
    let resetTopTimerId = null;
    let orientationTimerId = null;
    const KEYBOARD_RATIO_THRESHOLD = 0.78;
    const KEYBOARD_MIN_PX_DELTA = 120;

    const clearTimer = (id) => {
      if (id !== null) {
        clearTimeout(id);
      }
      return null;
    };

    const scrollActiveFieldIntoView = (targetEl) => {
      if (window.innerWidth > 768) return;
      const activeEl = targetEl || document.activeElement;
      if (!isEditableElement(activeEl)) return;
      if (typeof activeEl.scrollIntoView !== 'function') return;

      scrollTimerId = clearTimer(scrollTimerId);
      // Wait briefly for keyboard animation & modal max-height transition to settle
      scrollTimerId = setTimeout(() => {
        scrollTimerId = null;
        if (document.activeElement !== activeEl) return;
        try {
          activeEl.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
        } catch {
          activeEl.scrollIntoView(false);
        }
      }, 120);
    };

    const applyViewportVars = () => {
      // Strictly scope soft-keyboard viewport adaptations to mobile viewports (<= 768px)
      // to guarantee zero impact on desktop window resizing.
      if (window.innerWidth > 768) {
        document.documentElement.style.removeProperty('--visual-viewport-height');
        document.documentElement.style.removeProperty('--visual-viewport-top');
        document.documentElement.style.removeProperty('--keyboard-height');
        document.body.dataset.keyboard = 'closed';
        wasKeyboardOpen = false;
        return;
      }

      const vvHeight = Math.round(vv.height);
      const vvOffsetTop = Math.max(0, Math.round(vv.offsetTop || 0));
      const isUnzoomed = !vv.scale || vv.scale <= 1.01;
      if (isUnzoomed && vvHeight > fullWindowHeight) {
        fullWindowHeight = vvHeight;
      }
      const keyboardHeight = Math.max(0, fullWindowHeight - vvHeight);
      const activeEditable = isEditableElement(document.activeElement);
      const isKeyboardOpen =
        vvHeight < fullWindowHeight * KEYBOARD_RATIO_THRESHOLD ||
        (activeEditable && keyboardHeight >= KEYBOARD_MIN_PX_DELTA);

      // Write CSS custom properties so declarative CSS rules can pin overlays to the
      // exact visible viewport slice above the software keyboard. Only apply
      // vvOffsetTop while the keyboard is open so a lingering iOS Safari offsetTop
      // after dismissal never leaves a dead gap at the top.
      document.documentElement.style.setProperty('--visual-viewport-height', `${vvHeight}px`);
      document.documentElement.style.setProperty(
        '--visual-viewport-top',
        isKeyboardOpen ? `${vvOffsetTop}px` : '0px'
      );
      document.documentElement.style.setProperty('--keyboard-height', `${keyboardHeight}px`);

      // Toggle a data attribute on <body> as a CSS hook.
      document.body.dataset.keyboard = isKeyboardOpen ? 'open' : 'closed';

      // When keyboard transitions to open, ensure the focused input is scrolled clearly into view
      if (isKeyboardOpen && !wasKeyboardOpen && activeEditable) {
        scrollActiveFieldIntoView(document.activeElement);
      }
      wasKeyboardOpen = isKeyboardOpen;
    };

    const handleFocusIn = (e) => {
      if (window.innerWidth > 768) return;
      resetTopTimerId = clearTimer(resetTopTimerId);
      if (isEditableElement(e.target)) {
        scrollActiveFieldIntoView(e.target);
      }
    };

    const handleFocusOut = () => {
      if (window.innerWidth > 768) return;
      resetTopTimerId = clearTimer(resetTopTimerId);
      // iOS Safari stuck-offsetTop fix: when the keyboard dismisses and no new
      // editable control is focused, reset any lingering visual viewport offsetTop.
      resetTopTimerId = setTimeout(() => {
        resetTopTimerId = null;
        if (!isEditableElement(document.activeElement)) {
          if (window.scrollY !== 0 || window.scrollX !== 0) {
            window.scrollTo(0, 0);
          }
          document.documentElement.style.setProperty('--visual-viewport-top', '0px');
          applyViewportVars();
        }
      }, 140);
    };

    const handleOrientationChange = () => {
      orientationTimerId = clearTimer(orientationTimerId);
      orientationTimerId = setTimeout(() => {
        orientationTimerId = null;
        fullWindowHeight = Math.max(window.innerHeight, Math.round(vv.height));
        applyViewportVars();
      }, 150);
    };

    // Run once on mount to initialize values.
    applyViewportVars();

    vv.addEventListener('resize', applyViewportVars);
    vv.addEventListener('scroll', applyViewportVars);
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('focusout', handleFocusOut, true);
    window.addEventListener('orientationchange', handleOrientationChange);

    return () => {
      scrollTimerId = clearTimer(scrollTimerId);
      resetTopTimerId = clearTimer(resetTopTimerId);
      orientationTimerId = clearTimer(orientationTimerId);
      vv.removeEventListener('resize', applyViewportVars);
      vv.removeEventListener('scroll', applyViewportVars);
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('focusout', handleFocusOut, true);
      window.removeEventListener('orientationchange', handleOrientationChange);
      // Clean up CSS vars and body attribute on unmount.
      document.documentElement.style.removeProperty('--visual-viewport-height');
      document.documentElement.style.removeProperty('--visual-viewport-top');
      document.documentElement.style.removeProperty('--keyboard-height');
      delete document.body.dataset.keyboard;
    };
  }, []); // No deps — runs once, imperative cleanup handles teardown.
};
