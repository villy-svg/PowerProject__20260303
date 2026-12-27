import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import HomeMobileTray from './HomeMobileTray';
import { isEscalationTaskRecord } from './hooks/useExecutiveSummaryActions';

vi.mock('../users/UserProfile', () => ({
  default: ({ user }) => <div data-testid="user-profile">{user?.name || 'Guest'}</div>,
}));

describe('isEscalationTaskRecord', () => {
  it('identifies legacy escalation_tasks and High/Urgent/Escalations hub tasks', () => {
    expect(isEscalationTaskRecord(null)).toBe(false);
    expect(isEscalationTaskRecord({ verticalId: 'escalation_tasks' })).toBe(true);
    expect(isEscalationTaskRecord({ verticalId: 'CHARGING_HUBS', priority: 'High' })).toBe(true);
    expect(isEscalationTaskRecord({ verticalId: 'CHARGING_HUBS', task_board: ['Escalations'] })).toBe(true);
    expect(isEscalationTaskRecord({ verticalId: 'CHARGING_HUBS', priority: 'Medium', task_board: ['Hubs'] })).toBe(false);
  });
});

describe('HomeMobileTray', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders Master Admin trimmed phone tray without Centralised Tasks / Executive Summary', async () => {
    const user = userEvent.setup();
    const setActiveView = vi.fn();
    const onAddEscalation = vi.fn();

    render(
      <HomeMobileTray
        user={{ id: 'u1', name: 'Admin', roleId: 'master_admin' }}
        activeVertical="home"
        setActiveVertical={vi.fn()}
        isBypassActive={false}
        onOpenSandbox={vi.fn()}
        activeView="live_attendance"
        setActiveView={setActiveView}
        hasEscalations={true}
        escalationCount={3}
        onAddEscalation={onAddEscalation}
        isMasterAdminMobileHome={true}
        showCentralisedTasks={true}
        regularMyTasksCount={5}
        isSMRole={true}
        topLevelVisibleCount={4}
      />
    );

    expect(screen.getByText('Track Requests')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('Live Attendance')).toBeInTheDocument();
    expect(screen.queryByText('Current Attendance')).not.toBeInTheDocument();
    expect(screen.queryByText('Centralised Tasks')).not.toBeInTheDocument();
    expect(screen.queryByText('Executive Summary')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Request Support/i }));
    expect(onAddEscalation).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /Track Requests/i }));
    expect(setActiveView).toHaveBeenCalledWith('escalations');
  });

  it('renders non-admin tray and avoids rendering stray zero badges', () => {
    render(
      <HomeMobileTray
        user={{ id: 'u2', name: 'Manager', roleId: 'editor' }}
        activeVertical="home"
        setActiveVertical={vi.fn()}
        isBypassActive={false}
        onOpenSandbox={vi.fn()}
        activeView="attendance_self_service"
        setActiveView={vi.fn()}
        hasEscalations={false}
        escalationCount={0}
        onAddEscalation={vi.fn()}
        isMasterAdminMobileHome={false}
        showCentralisedTasks={true}
        regularMyTasksCount={0}
        isSMRole={true}
        topLevelVisibleCount={0}
      />
    );

    expect(screen.getByText('Current Attendance')).toBeInTheDocument();
    expect(screen.getByText('Centralised Tasks')).toBeInTheDocument();
    expect(screen.getByText('Executive Summary')).toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });
});
