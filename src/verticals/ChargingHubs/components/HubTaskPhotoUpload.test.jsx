import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import HubTaskPhotoUpload from './HubTaskPhotoUpload';

describe('HubTaskPhotoUpload', () => {
  let createObjectURLSpy;
  let revokeObjectURLSpy;

  beforeEach(() => {
    createObjectURLSpy = vi.fn((file) => `blob:mock/${file.name}`);
    revokeObjectURLSpy = vi.fn();
    globalThis.URL.createObjectURL = createObjectURLSpy;
    globalThis.URL.revokeObjectURL = revokeObjectURLSpy;
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders previews, counter, triggers removal, and revokes blob URLs on unmount', async () => {
    const user = userEvent.setup();
    const onRemoveFile = vi.fn();
    const onFilesAdded = vi.fn();
    const files = [new File(['img'], 'charger.jpg', { type: 'image/jpeg' })];

    const { unmount } = render(
      <HubTaskPhotoUpload
        files={files}
        fileInputRef={{ current: null }}
        onFilesAdded={onFilesAdded}
        onRemoveFile={onRemoveFile}
      />
    );

    expect(screen.getByText('1 / 10 images')).toBeInTheDocument();
    expect(screen.getByText('charger.jpg')).toBeInTheDocument();
    expect(screen.getByAltText('Preview')).toHaveAttribute('src', 'blob:mock/charger.jpg');

    await user.click(screen.getByRole('button', { name: '×' }));
    expect(onRemoveFile).toHaveBeenCalledWith(0);

    unmount();
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:mock/charger.jpg');
  });

  it('forwards dropped files to onFilesAdded and toggles drag state cleanly', () => {
    const onFilesAdded = vi.fn();
    const droppedFile = new File(['png'], 'meter.png', { type: 'image/png' });

    const { container } = render(
      <HubTaskPhotoUpload
        files={[]}
        onFilesAdded={onFilesAdded}
        onRemoveFile={vi.fn()}
      />
    );

    const dropZone = container.querySelector('.form-upload-zone');
    fireEvent.dragOver(dropZone);
    expect(dropZone).toHaveClass('drag-active');

    fireEvent.drop(dropZone, { dataTransfer: { files: [droppedFile] } });
    expect(dropZone).not.toHaveClass('drag-active');
    expect(onFilesAdded).toHaveBeenCalledWith([droppedFile]);
  });
});
