import React from 'react';

/**
 * Step 0: One-Time Hub Confirmation (Compact Hub-Code Matrix).
 */
const CaptureHubPicker = ({
  groupedHubs = [],
  hubDraftId = '',
  draftedHub = null,
  confirmedHub = null,
  onSelectHubDraft,
  onConfirmHub,
  onCancel,
}) => {
  const showCityHeaders = groupedHubs.length > 1;

  return (
    <div className="meter-capture-shell">
      <section className="meter-capture-card" aria-label="Confirm working hub">
        <div className="meter-capture-card__header">
          <h2 className="meter-capture-title">Confirm Your Hub</h2>
          <p className="meter-capture-subtitle">
            Tap your hub code. We will remember it on this device and show only its active meters.
          </p>
        </div>

        <div
          className="bd-mobile-sheet-list--grid meter-capture-hub-matrix"
          role="radiogroup"
          aria-label="Physical hubs"
        >
          {groupedHubs.map(([city, cityHubs]) => {
            const tiles = cityHubs.map((hub) => {
              const selected = hubDraftId === hub.id;
              const code = hub.hub_code || hub.name;
              return (
                <button
                  key={hub.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  title={hub.name}
                  aria-label={hub.name && hub.name !== code ? `${code} — ${hub.name}` : code}
                  className={`custom-dropdown-option ${selected ? 'selected' : ''}`}
                  onClick={() => onSelectHubDraft(hub.id)}
                >
                  <span className="hub-code">{code}</span>
                </button>
              );
            });

            return showCityHeaders ? (
              <div className="bd-option-group" key={city}>
                <div className="bd-option-group-header">{city}</div>
                <div className="bd-option-group-items">{tiles}</div>
              </div>
            ) : (
              <React.Fragment key={city}>{tiles}</React.Fragment>
            );
          })}
        </div>

        {draftedHub && (
          <p className="meter-capture-subtitle">
            Selected: <strong>{draftedHub.name}</strong> ({draftedHub.hub_code || 'HUB'})
          </p>
        )}

        <div className="meter-capture-actions">
          {confirmedHub && (
            <button
              type="button"
              className="billing-ghost-btn"
              onClick={onCancel}
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            className="halo-button meter-capture-primary-btn"
            disabled={!hubDraftId}
            onClick={onConfirmHub}
          >
            Confirm Hub
          </button>
        </div>
      </section>
    </div>
  );
};

export default CaptureHubPicker;
