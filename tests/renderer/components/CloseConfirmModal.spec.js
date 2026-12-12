import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import CloseConfirmModal from '@renderer/components/CloseConfirmModal';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));

let requestClose;
let unsubscribe;

beforeEach(() => {
  unsubscribe = jest.fn();
  window.electronAPI.onCloseRequested = jest.fn((callback) => {
    requestClose = callback;
    return unsubscribe;
  });
  window.electronAPI.respondToClose = jest.fn().mockResolvedValue({ success: true });
});

async function ask() {
  act(() => requestClose());
  return screen.findByText('هل تريد إغلاق التطبيق؟ تأكد من حفظ ما تعمل عليه.');
}

describe('CloseConfirmModal', () => {
  it('shows nothing until the main process asks', () => {
    render(<CloseConfirmModal />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows the usual confirmation window and tells the main process it is on screen', async () => {
    render(<CloseConfirmModal />);
    await ask();
    expect(screen.getByText('تأكيد الخروج')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إلغاء' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'خروج' })).toHaveClass('btn-danger');
    expect(window.electronAPI.respondToClose).toHaveBeenCalledWith('shown');
  });

  it('«خروج» confirms', async () => {
    render(<CloseConfirmModal />);
    await ask();
    fireEvent.click(screen.getByRole('button', { name: 'خروج' }));
    expect(window.electronAPI.respondToClose).toHaveBeenLastCalledWith('confirm');
    await waitFor(() => expect(screen.queryByText('تأكيد الخروج')).not.toBeInTheDocument());
  });

  it('«إلغاء» cancels and the app stays open', async () => {
    render(<CloseConfirmModal />);
    await ask();
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    expect(window.electronAPI.respondToClose).toHaveBeenLastCalledWith('cancel');
    await waitFor(() => expect(screen.queryByText('تأكيد الخروج')).not.toBeInTheDocument());
  });

  it('hides itself when the main process already asked with the system dialog', async () => {
    window.electronAPI.respondToClose = jest.fn().mockResolvedValue({ success: false });
    render(<CloseConfirmModal />);
    act(() => requestClose());
    await waitFor(() => expect(screen.queryByText('تأكيد الخروج')).not.toBeInTheDocument());
  });

  it('stops listening when removed', () => {
    const { unmount } = render(<CloseConfirmModal />);
    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });
});
