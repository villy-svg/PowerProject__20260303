import React, { useState } from 'react';

/**
 * AdminActionButton
 *
 * Reusable Master-Admin-gated async maintenance button (e.g., Archive Tasks, Fix Tasks).
 * Handles confirmation prompt, in-flight loading state, error alert, and callback refresh.
 */
const AdminActionButton = ({
  isVisible = false,
  label,
  loadingLabel = 'Working...',
  confirmMessage,
  onAction,
  onSuccess,
  className = 'halo-button master-action-btn',
  title,
}) => {
  const [loading, setLoading] = useState(false);

  if (!isVisible) return null;

  const handleClick = async () => {
    if (confirmMessage && !window.confirm(confirmMessage)) return;
    setLoading(true);
    try {
      const result = await onAction?.();
      if (result?.message) window.alert(result.message);
      await onSuccess?.(result);
    } catch (err) {
      console.error(`[AdminActionButton] ${label} failed:`, err);
      window.alert(`Action failed: ${err?.message || 'Unknown error'}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      type="button"
      className={className}
      onClick={handleClick}
      disabled={loading}
      title={title}
    >
      {loading ? loadingLabel : label}
    </button>
  );
};

export default AdminActionButton;
