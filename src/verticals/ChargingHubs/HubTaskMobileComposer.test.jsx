import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import HubTaskMobileComposer from './HubTaskMobileComposer';

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => ({ isMobile: true, shellType: 'mobile' }),
}));

vi.mock('../../hooks/useAssignees', () => ({
  useAssignees: () => ({
    assignees: [
      { id: 'emp-1', full_name: 'Aarav Shah', seniority_level: 5 },
      { id: 'emp-2', full_name: 'Meera Nair', seniority_level: 2 },
    ],
    loading: false,
  }),
}));

const MOCK_HUBS = [
  { id: 'h1', name: 'Indiranagar Hub', hub_code: 'BLR-01', city: 'Bengaluru' },
  { id: 'h2', name: 'Andheri Hub', hub_code: 'MUM-01', city: 'Mumbai' },
];

const MOCK_FUNCTIONS = [
  { name: 'Maintenance', function_code: 'MNT' },
  { name: 'Operations', function_code: 'OPS' },
];

const baseProps = (overrides = {}) => ({
  formData: {
    text: '',
    description: '',
    city: '',
    hub_ids: [],
    priority: 'Medium',
    assigned_to: [],
    function: '',
    parentTask: '',
    task_board: ['Hubs'],
    is_anonymous: false,
  },
  updateField: vi.fn(),
  initialData: {},
  activeVertical: 'charging_hubs',
  permissions: { canCreate: true, canUpdate: true },
  currentUser: { id: 'u1', employeeId: 'emp-1' },
  allHubs: MOCK_HUBS,
  functions: MOCK_FUNCTIONS,
  availableTasks: [{ id: 't-parent', text: 'Parent Inspection' }],
  handleHubChange: vi.fn(),
  files: [],
  handleFiles: vi.fn(),
  removeFile: vi.fn(),
  fileInputRef: { current: { click: vi.fn() } },
  ...overrides,
});

describe('HubTaskMobileComposer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('omits City selector on phone, renders 1-tap Priority buttons, and groups hubs by city in bottom sheet', () => {
    const props = baseProps();
    render(<HubTaskMobileComposer {...props} />);

    // City selector is intentionally removed on phone
    expect(screen.queryByText(/Select City/i)).not.toBeInTheDocument();

    // 1-tap Priority segmented control
    const urgentRadio = screen.getByRole('radio', { name: 'Urgent' });
    fireEvent.click(urgentRadio);
    expect(props.updateField).toHaveBeenCalledWith('priority', 'Urgent');

    // Opening Hub chip shows hubs grouped by City in the 3-column mobile matrix sheet
    fireEvent.click(screen.getByRole('button', { name: /Select hub/i }));
    const listbox = screen.getByRole('listbox');
    expect(listbox.className).toContain('bd-mobile-sheet-list--grid');
    expect(screen.getByText('Bengaluru')).toBeInTheDocument();
    expect(screen.getByText('Mumbai')).toBeInTheDocument();

    fireEvent.click(screen.getByText('BLR-01'));
    expect(props.handleHubChange).toHaveBeenCalledWith(['h1']);
  });

  it('keeps Parent task collapsed behind "+ More options" until expanded', () => {
    const props = baseProps();
    render(<HubTaskMobileComposer {...props} />);

    expect(screen.queryByText('Parent task')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /\+ More options/i }));
    const parentLabel = screen.getByText('Parent task');
    expect(parentLabel).toBeInTheDocument();
    expect(parentLabel).toHaveClass('sys-field-label');
  });

  it('adapts cleanly for escalation tasks (full-width Photos row, AnonToggle at bottom, hides Priority & Function)', () => {
    const props = baseProps({ activeVertical: 'escalation_tasks' });
    const { container } = render(<HubTaskMobileComposer {...props} />);

    expect(screen.getByText('Submit Anonymously')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Priority' })).not.toBeInTheDocument();
    expect(screen.queryByText('Function')).not.toBeInTheDocument();

    // Photos chip spans full width so there is no half-width orphan in the 2-column grid
    const photoChip = screen.getByRole('button', { name: /Photos/i });
    expect(photoChip.className).toContain('mobile-composer__chip--full');

    // Privacy toggle sits below the chips grid, right above Submit
    const chipsGrid = container.querySelector('.mobile-composer__chips-grid');
    const anonRow = container.querySelector('.mobile-composer__anon-row');
    expect(chipsGrid.compareDocumentPosition(anonRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
