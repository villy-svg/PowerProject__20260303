// @prod-critical
/**
 * AttendanceSelfService.jsx
 *
 * Employee-facing check-in / check-out screen — now called "Current Attendance".
 *
 * Layout variants:
 *   - Viewer: Single-tab — the check-in/check-out form only.
 *   - Contributor+: Two tabs — "Current Attendance" (form) + "Live Attendance" (hub view).
 *
 * Features:
 *   - 12-hour shift alarm (via browser Notification API or in-page banner fallback).
 *   - RBACManageButton visible only to master_admin, labelled "Current Attendance".
 *   - Mandatory "No CASH from Drivers" slide shown to ALL users on every check-in.
 *     The slide uses TutorialSlideshowViewer (layout: 'onboarding') with a forced
 *     10-second countdown (canSkipTutorial: false) and no Skip button (preventSkip).
 *
 * Skill compliance:
 *   hybrid-mobile-deployment §4 (Platform guards via useAttendanceSelfService hook)
 *   ui-design-system §1  (Zero inline styles — .self-service__form--retry-center replaces former inline)
 *   ui-design-system §14B (Touch targets ≥ 44px — enforced in CSS)
 *   development-best-practices §4 (Strict modularity — sub-components extracted)
 *   safe-code-modification §2 (No inline styles)
 *   rbac-security-system §2 (Viewer can submit attendance; tab guard uses canCreate)
 */

import React, { useState, useEffect } from 'react';
import { supabase } from '../../../services/core/supabaseClient';
import { useAttendanceSelfService } from '../../../hooks/useAttendanceSelfService';
import AttendanceReceiptScreen from './AttendanceReceiptScreen';
import LiveAttendanceTab from './LiveAttendanceTab';
import WeekOffPromptCard from './WeekOffPromptCard';
import UpcomingRosterCard from './components/UpcomingRosterCard';
import CustomSelect from '../../../components/ui/CustomSelect';
import RBACManageButton from '../../../components/ui/RBACManageButton';
// Standardized monochrome SF-style SVG icons (consistent with LiveAttendanceTab across mobile WebViews)
import {
  IconSun,
  IconMoon,
  IconCheck,
  IconX,
  IconClock,
  IconWarning,
  IconBuilding,
  IconComment,
  IconLogOut,
} from '../../../components/ui/Icons';
import './AttendanceSelfService.css';
import MasterPageHeader from '../../../components/layout/MasterPageHeader';
import TutorialSlideshowViewer from '../../../features/tutorials/TutorialSlideshowViewer';

// ---------------------------------------------------------------------------
// NO_CASH_FLOW — single-slide onboarding flow shown after every check-in.
// Defined at module scope (static constant) so it is never re-created on
// re-renders. Uses the existing onboarding layout and no_cash_logo.png asset.
// permissions={{ canSkipTutorial: false }} is passed at render time so the
// 10-second countdown is always active — master_admin included.
// ---------------------------------------------------------------------------
const NO_CASH_FLOW = {
  id: 'no_cash_reminder',
  title: 'Important Reminder',
  category: 'Rules & Regulations',
  layout: 'onboarding',
  desktopSlides: [
    {
      image: '/logos/no_cash_logo.png',
      fallbackImage: '/logos/no_cash_logo.png',
      title: 'No CASH from Drivers',
      text: 'Do not receive take cash/money in personal UPI. FULL salary will be confiscated, and you will be immediately dismissed from your job.\n\nವೈಯಕ್ತಿಕ ಯುಪಿಐ (UPI) ಮೂಲಕ ಹಣವನ್ನು ಸ್ವೀಕರಿಸಬೇಡಿ. ನಿಮ್ಮ ಸಂಪೂರ್ಣ ವೇತನವನ್ನು ಮುಟ್ಟುಗೋಲು ಹಾಕಿಕೊಳ್ಳಲಾಗುತ್ತದೆ ಮತ್ತು ನಿಮ್ಮನ್ನು ತಕ್ಷಣವೇ ಕೆಲಸದಿಂದ ವಜಾಗೊಳಿಸಲಾಗುತ್ತದೆ.',
      annotations: []
    }
  ],
  mobileSlides: [
    {
      image: '/logos/no_cash_logo.png',
      fallbackImage: '/logos/no_cash_logo.png',
      title: 'No CASH from Drivers',
      text: 'Do not receive take cash/money in personal UPI. FULL salary will be confiscated, and you will be immediately dismissed from your job.\n\nವೈಯಕ್ತಿಕ ಯುಪಿಐ (UPI) ಮೂಲಕ ಹಣವನ್ನು ಸ್ವೀಕರಿಸಬೇಡಿ. ನಿಮ್ಮ ಸಂಪೂರ್ಣ ವೇತನವನ್ನು ಮುಟ್ಟುಗೋಲು ಹಾಕಿಕೊಳ್ಳಲಾಗುತ್ತದೆ ಮತ್ತು ನಿಮ್ಮನ್ನು ತಕ್ಷಣವೇ ಕೆಲಸದಿಂದ ವಜಾಗೊಳಿಸಲಾಗುತ್ತದೆ.',
      annotations: []
    }
  ]
};

// Permissions shim passed to TutorialSlideshowViewer for the No-Cash slide.
// canSkipTutorial: false  → activates the 10-second countdown for ALL users.
// canManageRoles: false   → hides edit/add/delete slide controls.
const NO_CASH_VIEWER_PERMISSIONS = { canSkipTutorial: false, canManageRoles: false };


const ACTIVE_HUBS_CACHE_KEY = 'power_project_cache_active_hubs_v1';
const ACTIVE_HUBS_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
let inFlightHubsPromise = null;

function readCachedActiveHubs() {
  try {
    const raw = localStorage.getItem(ACTIVE_HUBS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.data) || typeof parsed.fetchedAt !== 'number') return null;
    if ((Date.now() - parsed.fetchedAt) >= ACTIVE_HUBS_TTL_MS) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCachedActiveHubs(hubs) {
  try {
    localStorage.setItem(ACTIVE_HUBS_CACHE_KEY, JSON.stringify({ data: hubs, fetchedAt: Date.now() }));
  } catch {
    // Non-fatal: storage quota or private browsing
  }
}

// ---------------------------------------------------------------------------
// HubSelector — fetches hubs (with 6-hour localStorage TTL cache) and renders
// a select element. Extracted as a sub-component for single-responsibility.
// ---------------------------------------------------------------------------
// onHubSelected (optional): called with (id, name) when the user picks a hub.
// This allows the parent to track the resolved hub name for the receipt
// screen fix — so successData.hubName is set synchronously at check-in time,
// eliminating the useMemo race condition in AttendanceReceiptScreen.
const HubSelector = ({ selectedHubId, onSelect, onHubSelected }) => {
  const [hubs, setHubs] = useState(() => readCachedActiveHubs() || []);
  const [loading, setLoading] = useState(() => !readCachedActiveHubs());

  useEffect(() => {
    const cached = readCachedActiveHubs();
    if (cached) {
      setHubs(cached);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const fetchHubs = async () => {
      try {
        if (!inFlightHubsPromise) {
          // BUG-6 fix: exclude aggregate hubs (ALL, MULTI) — employees cannot
          // physically check in at an aggregate hub.
          inFlightHubsPromise = supabase
            .from('hubs')
            .select('id, name, hub_code')
            .eq('status', 'active')
            .not('hub_code', 'in', '(ALL,MULTI)')
            .order('name')
            .then(({ data }) => {
              const rows = data || [];
              if (rows.length > 0) writeCachedActiveHubs(rows);
              return rows;
            })
            .finally(() => {
              inFlightHubsPromise = null;
            });
        }
        const rows = await inFlightHubsPromise;
        if (!cancelled) {
          setHubs(rows);
          setLoading(false);
        }
      } catch (err) {
        console.warn('[HubSelector] Failed to load active hubs:', err);
        if (!cancelled) setLoading(false);
      }
    };
    fetchHubs();
    return () => {
      cancelled = true;
    };
  }, []);

  // Hub change handler: calls onSelect (id only — existing contract) and
  // onHubSelected (id + name — new, optional) so the parent can track the
  // human-readable hub name without a second DB round-trip.
  const handleHubChange = (val) => {
    const id = val || null;
    onSelect(id);
    if (onHubSelected) {
      const hub = hubs.find(h => h.id === id);
      onHubSelected(id, hub?.name || null);
    }
  };

  return (
    <div className="form-group self-service__hub-group">
      <label className="form-label" htmlFor="self-service-hub-select">SELECT HUB</label>
      <div className="form-input-container">
        <CustomSelect
          id="self-service-hub-select"
          className="master-dropdown"
          value={selectedHubId || ''}
          onChange={handleHubChange}
          options={[
            { value: '', label: '— Choose your hub —' },
            ...(!loading ? hubs.map(hub => ({ value: hub.id, label: `${hub.hub_code} — ${hub.name}` })) : [])
          ]}
          required
        />
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// ShiftTypeIndicator — read-only display of the auto-detected shift type.
// No user interaction; the shift is determined by getDefaultShiftType().
// ---------------------------------------------------------------------------
const ShiftTypeIndicator = ({ value }) => (
  <div className="form-group self-service__shift-group">
    <label className="form-label">SHIFT TYPE</label>
    <div className="form-input-container self-service__shift-indicator">
      <span className="self-service__shift-indicator-icon" aria-hidden="true">
        {value === 'day' ? <IconSun size={16} /> : <IconMoon size={16} />}
      </span>
      <span className="self-service__shift-indicator-label">
        {value === 'day' ? 'Day Shift' : 'Night Shift'}
      </span>
    </div>
  </div>
);

// ---------------------------------------------------------------------------
// ActiveSessionCard — shown when employee is already checked in
// Includes a "Share Login Receipt" button so employees can re-open and share
// their check-in receipt to WhatsApp even after an app reload or dismissal.
// ---------------------------------------------------------------------------
const ActiveSessionCard = ({ record, onShareReceipt }) => {
  let sessions = record?.session_logs_data || [];
  if (typeof sessions === 'string') {
    try { sessions = JSON.parse(sessions); } catch { sessions = []; }
  }
  // Find the open session (the one with no logout_time).
  // Also handle the 'null' string case from Capacitor/Android native HTTP.
  const activeSession = sessions.find(s => s.logout_time === null || s.logout_time === 'null');
  const loginTime = activeSession?.login_time
    ? new Date(activeSession.login_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    : '—';

  const [hubName, setHubName] = useState('Loading...');

  useEffect(() => {
    let isMounted = true;
    const fetchHubName = async () => {
      // ALWAYS prioritize the session's actual check-in hub_id.
      // The employee profile hub (record.employees.hubs) is their DEFAULT hub
      // (e.g. "ALL" for a master admin), NOT necessarily the hub they checked
      // into. The session's hub_id is the only reliable source of truth.
      if (activeSession?.hub_id) {
        const { data: hubData } = await supabase
          .from('hubs')
          .select('name')
          .eq('id', activeSession.hub_id)
          .single();
        if (isMounted && hubData?.name) {
          setHubName(hubData.name);
        } else if (isMounted) {
          setHubName('Unknown Hub');
        }
      } else if (record?.employees?.hubs?.name) {
        // Fallback: session has no hub_id — use employee's profile hub
        if (isMounted) setHubName(record.employees.hubs.name);
      } else {
        if (isMounted) setHubName('Unknown Hub');
      }
    };
    fetchHubName();
    return () => { isMounted = false; };
  }, [record, activeSession]);

  return (
    <div className="self-service__active-card">
      <div className="self-service__active-icon" aria-hidden="true">
        <IconCheck size={28} strokeWidth={2.2} />
      </div>
      <h2 className="self-service__active-title">Shift In Progress</h2>
      <p className="self-service__active-shift">
        {record?.shift_type === 'day' ? <IconSun size={14} /> : <IconMoon size={14} />}
        <span>{record?.shift_type === 'day' ? 'Day Shift' : 'Night Shift'}</span>
      </p>
      <p className="self-service__active-time">Started at {loginTime}</p>
      <p className="self-service__active-hub">
        <IconBuilding size={14} />
        <span>{hubName}</span>
      </p>
      {onShareReceipt && (
        <button
          id="self-service-reshare-btn"
          type="button"
          className="halo-button self-service__reshare-btn"
          disabled={hubName === 'Loading...'}
          onClick={() => onShareReceipt(hubName !== 'Loading...' ? hubName : null)}
        >
          <IconComment size={15} />
          <span>Share Login Receipt</span>
        </button>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// AlarmBanner — in-page fallback when browser Notifications are not granted
// ---------------------------------------------------------------------------
const AlarmBanner = ({ onDismiss }) => (
  <div className="self-service__alarm-banner" role="alert" aria-live="assertive">
    <span className="self-service__alarm-icon" aria-hidden="true">
      <IconClock size={18} />
    </span>
    <div className="self-service__alarm-body">
      <strong className="self-service__alarm-title">11-Hour Shift Alert</strong>
      <p className="self-service__alarm-text">
        You have been on shift for 11 hours. Please remember to end your shift!
      </p>
    </div>
    <button
      type="button"
      className="self-service__alarm-dismiss"
      onClick={onDismiss}
      aria-label="Dismiss overtime reminder"
    >
      <IconX size={16} strokeWidth={2.2} />
    </button>
  </div>
);

// ---------------------------------------------------------------------------
// CurrentAttendanceTab — the main check-in / check-out form area
// ---------------------------------------------------------------------------
const CurrentAttendanceTab = ({ user }) => {
  // Track the selected hub's display name so it can be passed to handleCheckIn
  // and bundled into successData — this eliminates the async hub-name race in
  // AttendanceReceiptScreen that caused the wrong hub to appear on WhatsApp share.
  const [selectedHubName, setSelectedHubName] = useState(null);

  // No-Cash slide gate: true while the mandatory reminder is displayed after
  // a successful check-in. The receipt is rendered underneath the overlay and
  // becomes visible once the user dismisses the slide (after the 10s countdown).
  const [showNoCashSlide, setShowNoCashSlide] = useState(false);

  const {
    todayRecord,
    hasActiveSession,
    successData,
    isLoading,
    isActing,
    error,
    alarmFired,
    dismissAlarm,
    selectedShiftType,
    selectedHubId, setSelectedHubId,
    handleCheckIn,
    handleCheckOut,
    clearSuccessData,
    openActiveSessionReceipt,
    loadTodayRecord, // BUG-3 fix: was missing — caused ReferenceError on Retry button
    weekOffPrompt,
    isClaimingWeekOff,
    weekOffFeedback,
    handleClaimWeekOff,
    handleDismissWeekOff,
    clearWeekOffFeedback,
  } = useAttendanceSelfService(user?.id);

  // Intercept check-in: trigger the No-Cash slide overlay ONLY when check-in
  // actually succeeded. Previously setShowNoCashSlide(true) ran unconditionally,
  // leaking the policy slide onto later retries or even checkouts after an error.
  const handleCheckInWithSlide = async (hubName) => {
    const succeeded = await handleCheckIn(hubName);
    if (succeeded) {
      setShowNoCashSlide(true);
    }
  };

  // Ensure the No-Cash check-in slide can never linger when checking out.
  const handleCheckOutClean = async () => {
    setShowNoCashSlide(false);
    await handleCheckOut();
  };

  // Dismiss handler for the No-Cash slide.
  // Unmounts the overlay; the receipt screen (rendered below) becomes visible.
  const handleNoCashSlideClose = () => {
    setShowNoCashSlide(false);
  };

  // Receipt screen routing: show receipt after successful check-in/out.
  // The No-Cash overlay (rendered via portal-like fixed overlay) sits on top
  // of this while showNoCashSlide is true, then reveals it on dismiss.
  if (successData) {
    return (
      <>
        <AttendanceReceiptScreen
          successData={successData}
          user={user}
          onDone={clearSuccessData}
        />
        {/* No-Cash mandatory slide — full-screen overlay above the receipt.
            Strictly scoped to fresh check-ins (action === 'checkin').
            preventSkip=true  : hides the Skip button entirely.
            NO_CASH_VIEWER_PERMISSIONS : forces canSkipTutorial=false for ALL
            users (master_admin included), activating the compulsory countdown. */}
        {showNoCashSlide && successData.action === 'checkin' && (
          <TutorialSlideshowViewer
            flow={NO_CASH_FLOW}
            platform={window.innerWidth <= 768 ? 'mobile' : 'desktop'}
            onClose={handleNoCashSlideClose}
            user={user}
            permissions={NO_CASH_VIEWER_PERMISSIONS}
            preventSkip={true}
          />
        )}
      </>
    );
  }

  if (isLoading) {
    return (
      <div className="sys-center-state">
        <div className="sys-spinner" />
        <p>Loading your attendance status…</p>
      </div>
    );
  }

  return (
    <>
      {/* 12-hour alarm fallback banner */}
      {alarmFired && <AlarmBanner onDismiss={dismissAlarm} />}

      {/* Phase 2: Retroactive previous-day Week-Off prompt */}
      <WeekOffPromptCard
        prompt={weekOffPrompt}
        feedback={weekOffFeedback}
        isClaiming={isClaimingWeekOff}
        onClaim={handleClaimWeekOff}
        onDismiss={handleDismissWeekOff}
        onClearFeedback={clearWeekOffFeedback}
      />

      {/* Error display */}
      {error && (
        <div className="self-service__error">
          <p className="self-service__error-message">
            <IconWarning size={15} />
            <span>{error}</span>
          </p>
        </div>
      )}

      {hasActiveSession ? (
        /* State 2: Active session — show End Shift button */
        <>
          <ActiveSessionCard
            record={todayRecord}
            onShareReceipt={openActiveSessionReceipt}
          />
          <button
            id="self-service-checkout-btn"
            type="button"
            className="halo-button self-service__action-btn self-service__checkout-btn"
            onClick={handleCheckOutClean}
            disabled={isActing}
          >
            {isActing ? 'Logging Out…' : (<><IconLogOut size={17} strokeWidth={1.8} /><span>End Shift</span></>)}
          </button>
        </>
      ) : (error && !todayRecord) ? (
        /* State 3: Network Error preventing load — show Retry instead of Start Shift */
        <div className="self-service__form self-service__form--retry-center">
          <button
            type="button"
            className="halo-button self-service__action-btn"
            onClick={loadTodayRecord}
            disabled={isLoading}
          >
            Retry Loading Status
          </button>
        </div>
      ) : (
        /* State 1: No active session — show check-in form */
        <form
          className="self-service__form"
          onSubmit={(e) => { e.preventDefault(); handleCheckInWithSlide(selectedHubName); }}
        >
          <HubSelector
            selectedHubId={selectedHubId}
            onSelect={setSelectedHubId}
            onHubSelected={(_id, name) => setSelectedHubName(name)}
          />
          <ShiftTypeIndicator
            value={selectedShiftType}
          />
          <button
            id="self-service-checkin-btn"
            type="submit"
            className="halo-button self-service__action-btn self-service__checkin-btn"
            disabled={isActing || !selectedHubId}
          >
            {isActing ? 'Starting Shift…' : (<><IconCheck size={17} strokeWidth={2.2} /><span>Start Shift</span></>)}
          </button>
        </form>
      )}

      {/* Read-only, 6-hour cached upcoming roster (strictly additive & fail-safe) */}
      <UpcomingRosterCard
        userId={user?.id}
        todayRecord={todayRecord}
        hasActiveSession={hasActiveSession}
      />
    </>
  );
};


// ---------------------------------------------------------------------------
// TAB CONSTANTS
// ---------------------------------------------------------------------------
const TAB_CURRENT  = 'current';
const TAB_LIVE     = 'live';

// ---------------------------------------------------------------------------
// AttendanceSelfServiceContent — Reusable content for both vertical and homepage
// ---------------------------------------------------------------------------
export const AttendanceSelfServiceContent = ({ user, permissions }) => {
  // Contributor+ can create records — use canCreate as the tab gate.
  // Viewer has canCreate === false but can still submit via the SECURITY DEFINER RPC.
  const showLiveTab = !!(permissions?.canCreate);
  const [activeTab, setActiveTab] = useState(TAB_CURRENT);

  return (
    <div className="self-service__container">
      {/* Tab bar — only shown for Contributor+ (canonical .sys-tabs--compact) */}
      {showLiveTab && (
        <div className="sys-tabs sys-tabs--compact" role="tablist" aria-label="Attendance views">
          <button
            id="tab-btn-current"
            type="button"
            role="tab"
            aria-selected={activeTab === TAB_CURRENT}
            className={`sys-tab${activeTab === TAB_CURRENT ? ' sys-tab--active' : ''}`}
            onClick={() => setActiveTab(TAB_CURRENT)}
          >
            My Shift
          </button>
          <button
            id="tab-btn-live"
            type="button"
            role="tab"
            aria-selected={activeTab === TAB_LIVE}
            className={`sys-tab${activeTab === TAB_LIVE ? ' sys-tab--active' : ''}`}
            onClick={() => setActiveTab(TAB_LIVE)}
          >
            <span className="self-service__tab-dot" aria-hidden="true" />
            Live
          </button>
        </div>
      )}

      {/* Tab content */}
      {activeTab === TAB_CURRENT || !showLiveTab ? (
        <CurrentAttendanceTab user={user} />
      ) : (
        <LiveAttendanceTab user={user} />
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// AttendanceSelfService — main export
// Accepts `permissions` from ContentRouter to determine the tab layout.
// Viewer: single tab (form only). Contributor+: two tabs.
// ---------------------------------------------------------------------------
const AttendanceSelfService = ({ 
  user, 
  permissions,
  setActiveVertical,
  onShowBottomNav,
  isSubSidebarOpen,
  setIsSubSidebarOpen,
  SidebarComponent,
  verticals,
  activeVertical,
}) => {
  const todayDisplay = new Date().toLocaleDateString('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  });

  return (
    <>
      {/* Page Header */}
      <MasterPageHeader
        title="Current Attendance"
        description={todayDisplay}
        setActiveVertical={setActiveVertical}
        onShowBottomNav={onShowBottomNav}
        isSubSidebarOpen={isSubSidebarOpen}
        onSidebarToggle={setIsSubSidebarOpen}
        hideMenuClose={true}
        SidebarComponent={SidebarComponent}
        user={user}
        permissions={permissions}
        verticals={verticals}
        activeVertical={activeVertical}
        rightActions={
          <RBACManageButton
            user={user}
            verticalId="EMPLOYEES"
            featureId="canAccessAttendanceSelfService"
            label="Current Attendance"
          />
        }
      />

      <AttendanceSelfServiceContent user={user} permissions={permissions} />
    </>
  );
};

export default AttendanceSelfService;
