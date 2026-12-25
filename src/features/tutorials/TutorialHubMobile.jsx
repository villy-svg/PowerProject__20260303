import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { IconChevronRightSingle } from '../../components/ui/Icons';
import { getConfiguredTutorialMode } from '../../services/core/systemSettingsService';
import './TutorialHubMobile.css';

const DEFAULT_LOGO = '/logos/powerpod-logo.svg';

const getFlowLogo = (flow) => {
  const firstSlide = flow.mobileSlides?.[0] || flow.desktopSlides?.[0];
  return firstSlide?.image || firstSlide?.fallbackImage || DEFAULT_LOGO;
};

const formatSteps = (flow) => {
  const count = flow.mobileSlides?.length || flow.desktopSlides?.length || 0;
  return `${count} ${count === 1 ? 'step' : 'steps'}`;
};

/**
 * TutorialHubMobile
 *
 * Ultra-clean Apple-style flat list for System Tutorials on mobile.
 * - Smooth segmented category strip (no harsh borders)
 * - Flat hairline-separated 2-line rows (small muted logo, no card chrome, no 3-dot menu)
 * - Tap any row to open immediately
 */
const TutorialHubMobile = ({
  filteredFlows,
  categories,
  isStrictMasterAdmin,
  startupConfig,
  ruleByFlowId,
  onPlayFlow,
  onPlayAll,
}) => {
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [scrollState, setScrollState] = useState({ left: false, right: false });
  const trackRef = useRef(null);

  const activeCategory =
    selectedCategory === 'all' || categories.includes(selectedCategory)
      ? selectedCategory
      : 'all';

  const updateScrollCue = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    const left = el.scrollLeft > 4;
    const right = maxScroll > 4 && el.scrollLeft < maxScroll - 4;
    setScrollState((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    updateScrollCue();
    el.addEventListener('scroll', updateScrollCue, { passive: true });
    window.addEventListener('resize', updateScrollCue);
    let ro;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateScrollCue);
      ro.observe(el);
    }
    return () => {
      el.removeEventListener('scroll', updateScrollCue);
      window.removeEventListener('resize', updateScrollCue);
      ro?.disconnect();
    };
  }, [categories.length, updateScrollCue]);

  const handleSelectCategory = (category, btnEl) => {
    setSelectedCategory(category);
    btnEl?.scrollIntoView?.({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  };

  const handleNudgeRight = () => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy?.({ left: Math.max(140, el.clientWidth * 0.65), behavior: 'smooth' });
  };

  const flowsByCategory = useMemo(() => {
    const grouped = {};
    filteredFlows.forEach((flow) => {
      if (!grouped[flow.category]) grouped[flow.category] = [];
      grouped[flow.category].push(flow);
    });
    return grouped;
  }, [filteredFlows]);

  const visibleCategories = useMemo(
    () => (activeCategory === 'all' ? categories : categories.filter((c) => c === activeCategory)),
    [categories, activeCategory]
  );

  const getStartupBadge = (flow) => {
    if (!isStrictMasterAdmin) return null;
    const mode = getConfiguredTutorialMode(flow.id, startupConfig, ruleByFlowId[flow.id]);
    if (mode === 'compulsory') return { label: 'Compulsory', variant: 'compulsory' };
    if (mode === 'skippable') return { label: 'Skippable', variant: 'skippable' };
    return null;
  };

  const handleLogoError = (e) => {
    if (e.currentTarget.dataset.fallbackApplied) return;
    e.currentTarget.dataset.fallbackApplied = '1';
    e.currentTarget.src = DEFAULT_LOGO;
  };

  return (
    <div className="tutorial-mobile-root">
      {categories.length > 1 && (
        <div
          className="thm-category-wrap"
          data-scroll-left={scrollState.left ? 'true' : 'false'}
          data-scroll-right={scrollState.right ? 'true' : 'false'}
        >
          <div
            ref={trackRef}
            className="thm-category-track"
            role="tablist"
            aria-label="Tutorial categories"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeCategory === 'all'}
              className={`thm-pill ${activeCategory === 'all' ? 'active' : ''}`}
              onClick={(e) => handleSelectCategory('all', e.currentTarget)}
            >
              All
            </button>
            {categories.map((category) => (
              <button
                key={category}
                type="button"
                role="tab"
                aria-selected={activeCategory === category}
                className={`thm-pill ${activeCategory === category ? 'active' : ''}`}
                onClick={(e) => handleSelectCategory(category, e.currentTarget)}
              >
                {category}
              </button>
            ))}
          </div>
          {scrollState.right && (
            <button
              type="button"
              className="thm-category-more-cue"
              aria-label="More categories"
              onClick={handleNudgeRight}
            >
              <IconChevronRightSingle size={14} />
            </button>
          )}
        </div>
      )}

      {filteredFlows.length === 0 ? (
        <div className="thm-empty-state">
          <p className="thm-empty-title">No tutorials found</p>
          <p className="thm-empty-sub">Try clearing your search or switching categories.</p>
        </div>
      ) : (
        <div className="thm-sections">
          {visibleCategories.map((category) => {
            const categoryFlows = flowsByCategory[category] || [];
            return (
              <section key={category} className="thm-section">
                <div className="thm-section-header">
                  <h2 className="thm-section-title">{category}</h2>
                  <button
                    type="button"
                    className="thm-play-all-btn"
                    onClick={() => onPlayAll(category)}
                  >
                    Play All
                  </button>
                </div>

                <div className="thm-list" role="list">
                  {categoryFlows.map((flow) => {
                    const startupBadge = getStartupBadge(flow);
                    return (
                      <button
                        key={flow.id}
                        type="button"
                        role="listitem"
                        className="thm-list-row"
                        onClick={() => onPlayFlow(flow)}
                      >
                        <span className="thm-row-logo" aria-hidden="true">
                          <img
                            src={getFlowLogo(flow)}
                            alt=""
                            loading="lazy"
                            onError={handleLogoError}
                          />
                        </span>
                        <div className="thm-row-content">
                          <span className="thm-row-title">{flow.title}</span>
                          <span className="thm-row-meta">
                            <span>{formatSteps(flow)}</span>
                            <span className="thm-meta-dot" aria-hidden="true">·</span>
                            <span>{flow.accessLevel}</span>
                            {startupBadge && (
                              <>
                                <span className="thm-meta-dot" aria-hidden="true">·</span>
                                <span className={`thm-startup-tag thm-startup-tag--${startupBadge.variant}`}>
                                  {startupBadge.label}
                                </span>
                              </>
                            )}
                          </span>
                        </div>
                        <span className="thm-row-chevron" aria-hidden="true">
                          <IconChevronRightSingle size={16} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default TutorialHubMobile;
