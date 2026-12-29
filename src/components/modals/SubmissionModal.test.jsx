import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import SubmissionModal from './SubmissionModal';
import { submitProofOfWork } from '../../services/tasks/submissionService';
import { useIsMobile } from '../../hooks/useIsMobile';

vi.mock('../../services/tasks/submissionService', () => ({
  submitProofOfWork: vi.fn(),
}));

vi.mock('../../hooks/useIsMobile', () => ({
  useIsMobile: vi.fn(),
}));

vi.mock('../../app/contexts/AppNavigationContext', () => ({
  useBackButtonClose: vi.fn(),
}));

const BASE_TASK = {
  id: 'task-1',
  text: 'Inspect charger cable at BLR-01',
  stageId: 'IN_PROGRESS',
};

const BASE_USER = { id: 'user-1' };

const createImageFile = (name = 'photo.jpg', type = 'image/jpeg', size = 1024) => {
  const file = new File(['x'.repeat(Math.min(size, 16))], name, { type });
  if (size > 16) {
    Object.defineProperty(file, 'size', { value: size });
  }
  return file;
};

describe('SubmissionModal', () => {
  let createObjectURLSpy;
  let revokeObjectURLSpy;
  let alertSpy;

  beforeEach(() => {
    vi.clearAllMocks();
    useIsMobile.mockReturnValue({
      isPhone: true,
      isTablet: true,
      isMobile: true,
      isDesktop: false,
      viewportWidth: 390,
    });

    let counter = 0;
    createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:preview-${++counter}`);
    revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    alertSpy = vi.fn();
    vi.stubGlobal('alert', alertSpy);
  });

  afterEach(() => {
    cleanup();
    createObjectURLSpy.mockRestore();
    revokeObjectURLSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it('renders phone-native photo copy and switches to compact prompt after attaching a photo', () => {
    render(
      <SubmissionModal isOpen onClose={vi.fn()} task={BASE_TASK} user={BASE_USER} />
    );

    expect(screen.getByText('Tap to add photos')).toBeInTheDocument();
    expect(screen.queryByText(/drag & drop/i)).not.toBeInTheDocument();

    const fileInput = document.querySelector('input[type="file"]');
    fireEvent.change(fileInput, { target: { files: [createImageFile('proof-1.jpg')] } });

    expect(screen.getByText('Add more photos')).toBeInTheDocument();
    expect(screen.getByText('1 / 10')).toBeInTheDocument();
  });

  it('renders desktop browse copy when not on mobile', () => {
    useIsMobile.mockReturnValue({
      isPhone: false,
      isTablet: false,
      isMobile: false,
      isDesktop: true,
      viewportWidth: 1440,
    });

    render(
      <SubmissionModal isOpen onClose={vi.fn()} task={BASE_TASK} user={BASE_USER} />
    );

    expect(screen.getByText(/Click to browse/i)).toBeInTheDocument();
  });

  it('creates object URLs once per file and revokes them on remove and unmount without flicker on typing', () => {
    const { unmount } = render(
      <SubmissionModal isOpen onClose={vi.fn()} task={BASE_TASK} user={BASE_USER} />
    );

    const fileInput = document.querySelector('input[type="file"]');
    fireEvent.change(fileInput, {
      target: { files: [createImageFile('a.jpg'), createImageFile('b.png', 'image/png')] },
    });

    expect(createObjectURLSpy).toHaveBeenCalledTimes(2);

    // Typing in the comment box must NOT allocate new blob URLs
    const commentBox = screen.getByLabelText('Comment');
    fireEvent.change(commentBox, { target: { value: 'Cleaned connector' } });
    fireEvent.change(commentBox, { target: { value: 'Cleaned connector and tested' } });
    expect(createObjectURLSpy).toHaveBeenCalledTimes(2);

    // Removing the first photo revokes its object URL
    fireEvent.click(screen.getByRole('button', { name: 'Remove a.jpg' }));
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:preview-1');

    // Unmounting revokes remaining object URLs
    unmount();
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:preview-2');
  });

  it('shows inline error banners instead of window.alert for invalid file type, size, and batch limit', () => {
    render(
      <SubmissionModal isOpen onClose={vi.fn()} task={BASE_TASK} user={BASE_USER} />
    );

    const fileInput = document.querySelector('input[type="file"]');

    // 1. Invalid MIME type
    fireEvent.change(fileInput, {
      target: { files: [createImageFile('notes.pdf', 'application/pdf')] },
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/Only JPG, PNG, and WEBP/i);
    expect(alertSpy).not.toHaveBeenCalled();

    // Dismiss error
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss error' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // 2. Oversized file (> 25MB)
    fireEvent.change(fileInput, {
      target: { files: [createImageFile('huge.jpg', 'image/jpeg', 26 * 1024 * 1024)] },
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/25MB limit/i);

    // 3. Batch limit (> 10 files)
    const elevenFiles = Array.from({ length: 11 }, (_, i) => createImageFile(`img-${i}.jpg`));
    fireEvent.change(fileInput, { target: { files: elevenFiles } });
    expect(screen.getByRole('alert')).toHaveTextContent(/up to 10 images/i);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('locks inputs and hides upload/submit actions when task is in REVIEW', () => {
    render(
      <SubmissionModal
        isOpen
        onClose={vi.fn()}
        task={{ ...BASE_TASK, stageId: 'REVIEW' }}
        user={BASE_USER}
      />
    );

    expect(screen.getByText(/submissions are locked/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Comment')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Submit for Review' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upload Only' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close Modal' })).toBeInTheDocument();
  });

  it('submits proof of work and guards close button without crashing while uploading', async () => {
    let resolveSubmit;
    submitProofOfWork.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSubmit = resolve;
        })
    );

    const onClose = vi.fn();
    const onSubmitSuccess = vi.fn();

    render(
      <SubmissionModal
        isOpen
        onClose={onClose}
        task={BASE_TASK}
        user={BASE_USER}
        onSubmitSuccess={onSubmitSuccess}
      />
    );

    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Replaced fuse' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit for Review' }));

    // While submitting, close button is disabled and clicking overlay/close does not throw
    const closeBtn = screen.getByRole('button', { name: 'Close Modal' });
    expect(closeBtn).toBeDisabled();
    expect(() => fireEvent.click(closeBtn)).not.toThrow();
    expect(onClose).not.toHaveBeenCalled();

    // Progress element renders cleanly without inline styles
    const progressEl = screen.getByRole('progressbar');
    expect(progressEl).toBeInTheDocument();

    resolveSubmit({ id: 'sub-99' });

    await waitFor(() => {
      expect(onSubmitSuccess).toHaveBeenCalledWith({ id: 'sub-99' }, true);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('displays an inline error banner when submission fails', async () => {
    submitProofOfWork.mockRejectedValueOnce(new Error('Network offline'));

    render(
      <SubmissionModal isOpen onClose={vi.fn()} task={BASE_TASK} user={BASE_USER} />
    );

    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Done' } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload Only' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Submission failed: Network offline/i);
    });
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('clears draft comment and revokes preview URLs when switching to another task', () => {
    const { rerender } = render(
      <SubmissionModal isOpen onClose={vi.fn()} task={BASE_TASK} user={BASE_USER} />
    );

    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Draft for task 1' } });
    const fileInput = document.querySelector('input[type="file"]');
    fireEvent.change(fileInput, { target: { files: [createImageFile('task1.jpg')] } });
    expect(screen.getByText('1 / 10')).toBeInTheDocument();

    rerender(
      <SubmissionModal
        isOpen
        onClose={vi.fn()}
        task={{ ...BASE_TASK, id: 'task-2', text: 'Second task' }}
        user={BASE_USER}
      />
    );

    expect(screen.getByLabelText('Comment')).toHaveValue('');
    expect(screen.getByText('0 / 10')).toBeInTheDocument();
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:preview-1');
  });
});
