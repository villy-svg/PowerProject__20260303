/**
 * ActionHintPopup.jsx
 *
 * Reusable anchored callout popup for lightweight feature discovery
 * (mirrors UserProfile's bank-details hint dialog so every coachmark
 * shares one consistent visual language across Desktop & Mobile).
 */

import React from 'react';
import './ActionHintPopup.css';

const ActionHintPopup = ({
  text,
  subtext = '',
  isOpen = false,
  onDismiss,
  align = 'right',
  className = '',
}) => {
  if (!isOpen || !text) return null;

  return (
    <div
      className={`action-hint-popup action-hint-popup--${align}${className ? ` ${className}` : ''}`}
      role="status"
      onClick={(e) => {
        e.stopPropagation();
        if (onDismiss) onDismiss();
      }}
    >
      <div className="action-hint-popup__pointer" aria-hidden="true" />
      <span className="action-hint-popup__text">{text}</span>
      {subtext && <span className="action-hint-popup__subtext">{subtext}</span>}
    </div>
  );
};

export default ActionHintPopup;
