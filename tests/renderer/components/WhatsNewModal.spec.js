import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import WhatsNewModal from '@renderer/components/WhatsNewModal';
import releaseNotes from '@renderer/data/releaseNotes';
import packageJson from '../../../package.json';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));

beforeEach(() => {
  window.electronAPI.markWhatsNewSeen = jest.fn().mockResolvedValue({ success: true });
});

describe('WhatsNewModal', () => {
  it('the version being released has notes', () => {
    expect(releaseNotes[packageJson.version]?.sections.length).toBeGreaterThan(0);
  });

  it('shows the notes of the new version and marks them seen when closed', async () => {
    window.electronAPI.getWhatsNew = jest.fn().mockResolvedValue({ show: true, version: '1.4.3' });
    render(<WhatsNewModal />);

    expect(await screen.findByText('ما الجديد في الإصدار 1.4.3')).toBeInTheDocument();
    expect(screen.getByText(releaseNotes['1.4.3'].sections[0].title)).toBeInTheDocument();
    expect(window.electronAPI.markWhatsNewSeen).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'حسنًا' }));
    expect(window.electronAPI.markWhatsNewSeen).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.queryByText('ما الجديد في الإصدار 1.4.3')).not.toBeInTheDocument(),
    );
  });

  it('shows nothing when no update happened', async () => {
    window.electronAPI.getWhatsNew = jest.fn().mockResolvedValue({ show: false, version: null });
    render(<WhatsNewModal />);
    await waitFor(() => expect(window.electronAPI.getWhatsNew).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a version without written notes still says the app was updated', async () => {
    window.electronAPI.getWhatsNew = jest.fn().mockResolvedValue({ show: true, version: '9.9.9' });
    render(<WhatsNewModal />);
    expect(await screen.findByText('تم تحديث التطبيق إلى الإصدار 9.9.9.')).toBeInTheDocument();
  });

  it('shows nothing when the main process refuses (password change pending)', async () => {
    window.electronAPI.getWhatsNew = jest.fn().mockRejectedValue(new Error('refused'));
    render(<WhatsNewModal />);
    await waitFor(() => expect(window.electronAPI.getWhatsNew).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
