import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MagicTaskCreator from './MagicTaskCreator';
import { useMagicTaskCatalog } from './useMagicTaskCatalog';
import { magicTaskCatalogService } from './magicTaskCatalogService';

vi.mock('./useMagicTaskCatalog', () => ({
  useMagicTaskCatalog: vi.fn(),
}));

vi.mock('./magicTaskCatalogService', () => ({
  magicTaskCatalogService: {
    fetchHubCatalog: vi.fn(),
    ensureMultiHubForCity: vi.fn(),
  },
}));

const MOCK_ASSIGNEES = [
  { id: 'emp-raju', full_name: 'Raju Kumar', emp_code: 'EMP001', badge_id: '10', seniority_level: 3, manager_id: null },
  { id: 'emp-anita-1', full_name: 'Anita Sharma', emp_code: 'EMP003', badge_id: '12', seniority_level: 2, manager_id: null },
  { id: 'emp-anita-2', full_name: 'Anita Rao', emp_code: 'EMP004', badge_id: '15', seniority_level: 2, manager_id: null },
];

const MOCK_HUBS = [
  { id: 'hub-kia', name: 'KIA Hub', hub_code: 'KIA', city: 'Bangalore' },
  { id: 'hub-tsr', name: 'TSR Hub', hub_code: 'TSR', city: 'Bangalore' },
  { id: 'hub-multi-blr', name: 'MULTI', hub_code: 'MULTI-BANGALORE', city: 'Bangalore' },
];

const MOCK_FUNCTIONS = [
  { name: 'Facility', function_code: 'FAC' },
];

describe('MagicTaskCreator', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useMagicTaskCatalog.mockReturnValue({
      assignees: MOCK_ASSIGNEES,
      hubs: MOCK_HUBS,
      functions: MOCK_FUNCTIONS,
      loading: false,
      error: null,
      registerMultiHub: vi.fn(),
    });
    magicTaskCatalogService.ensureMultiHubForCity.mockResolvedValue(MOCK_HUBS[2]);
  });

  it('renders mobile-tray variant with "Or just type here for magic..." placeholder', () => {
    render(
      <MagicTaskCreator
        variant="mobile-tray"
        activeVertical="hub_tasks"
        onCreateTask={vi.fn()}
        onOpenFullForm={vi.fn()}
      />
    );

    expect(screen.getByPlaceholderText('Or just type here for magic...')).toBeInTheDocument();
  });

  it('shows live preview and submits multi-hub batch task for "@raju get water cleaning done in KIA, TSR hubs"', async () => {
    const user = userEvent.setup();
    const onCreateTask = vi.fn().mockResolvedValue({ id: 'new-task-1' });
    const onAfterAction = vi.fn();

    render(
      <MagicTaskCreator
        variant="desktop-bar"
        activeVertical="hub_tasks"
        onCreateTask={onCreateTask}
        onOpenFullForm={vi.fn()}
        onAfterAction={onAfterAction}
      />
    );

    const input = screen.getByLabelText('Magic task input');
    await user.type(input, '@raju get water cleaning done in KIA, TSR hubs');

    expect(screen.getByText('Get water cleaning done')).toBeInTheDocument();
    expect(screen.getByText('Raju Kumar')).toBeInTheDocument();
    expect(screen.getByText('KIA')).toBeInTheDocument();
    expect(screen.getByText('TSR')).toBeInTheDocument();
    expect(screen.getByText('Bangalore')).toBeInTheDocument();
    expect(screen.getByText(/Multi-Hub Batch/i)).toBeInTheDocument();
    expect(screen.getByText(/KIA → Raju Kumar · TSR → Raju Kumar/)).toBeInTheDocument();

    const submitBtn = screen.getByRole('button', { name: /Create Batch \(2\)/i });
    expect(submitBtn).toBeEnabled();
    await user.click(submitBtn);

    await waitFor(() => {
      expect(magicTaskCatalogService.ensureMultiHubForCity).toHaveBeenCalledWith('Bangalore', MOCK_HUBS);
      expect(onCreateTask).toHaveBeenCalledTimes(1);
    });

    const payload = onCreateTask.mock.calls[0][0];
    expect(payload.text).toBe('MULTI : Get water cleaning done');
    expect(payload.hub_id).toBe('hub-multi-blr');
    expect(payload.hub_ids).toEqual(['hub-kia', 'hub-tsr']);
    expect(payload.assigned_to).toEqual(['emp-raju']);
    expect(payload.orchestration_mapping).toHaveLength(2);
    expect(onAfterAction).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue('');
  });

  it('blocks submit on ambiguous @mention until user resolves via disambiguation button', async () => {
    const user = userEvent.setup();
    const onCreateTask = vi.fn();

    render(
      <MagicTaskCreator
        variant="desktop-bar"
        activeVertical="hub_tasks"
        onCreateTask={onCreateTask}
        onOpenFullForm={vi.fn()}
      />
    );

    const input = screen.getByLabelText('Magic task input');
    await user.type(input, '@anita check charger in KIA');

    expect(screen.getByText(/Multiple matches for @anita/i)).toBeInTheDocument();
    const submitBtn = screen.getByRole('button', { name: /Create Task/i });
    expect(submitBtn).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /Anita Rao/i }));
    expect(submitBtn).toBeEnabled();
  });

  it('hands off parsed draft to Full Form when clicking "Full Form"', async () => {
    const user = userEvent.setup();
    const onOpenFullForm = vi.fn();
    const onAfterAction = vi.fn();

    render(
      <MagicTaskCreator
        variant="mobile-tray"
        activeVertical="hub_tasks"
        onCreateTask={vi.fn()}
        onOpenFullForm={onOpenFullForm}
        onAfterAction={onAfterAction}
      />
    );

    const input = screen.getByLabelText('Magic task input');
    await user.type(input, '@raju inspect charger in KIA !high');
    await user.click(screen.getByRole('button', { name: 'Fill Form' }));

    expect(onOpenFullForm).toHaveBeenCalledWith({
      text: 'Inspect charger',
      priority: 'High',
      assigned_to: ['emp-raju'],
      hub_ids: ['hub-kia'],
      hub_id: 'hub-kia',
      city: 'Bangalore',
      function: '',
    });
    expect(onAfterAction).toHaveBeenCalledTimes(1);
  });

  it('preserves user input and displays error alert when creation fails', async () => {
    const user = userEvent.setup();
    const onCreateTask = vi.fn().mockRejectedValue(new Error('Network failure'));

    render(
      <MagicTaskCreator
        variant="desktop-bar"
        activeVertical="hub_tasks"
        onCreateTask={onCreateTask}
        onOpenFullForm={vi.fn()}
      />
    );

    const input = screen.getByLabelText('Magic task input');
    await user.type(input, '@raju fix light in KIA');
    await user.click(screen.getByRole('button', { name: 'Create Task' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Network failure');
    });
    expect(input).toHaveValue('@raju fix light in KIA');
  });
});
