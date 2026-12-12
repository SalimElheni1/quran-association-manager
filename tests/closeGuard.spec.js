const { EventEmitter } = require('events');

/** A BrowserWindow stand-in: emits 'close' with an event that can be cancelled. */
function fakeWindow() {
  const win = new EventEmitter();
  win.destroyed = false;
  win.closed = 0;
  win.isDestroyed = () => win.destroyed;
  win.close = () => {
    const event = {
      defaultPrevented: false,
      preventDefault: () => (event.defaultPrevented = true),
    };
    win.emit('close', event);
    if (!event.defaultPrevented) win.closed += 1;
    return event;
  };
  return win;
}

function load() {
  let guard;
  jest.isolateModules(() => {
    guard = require('../src/main/closeGuard');
  });
  return guard;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('closeGuard: asking before the window closes', () => {
  it('keeps the window open and asks, in Arabic, with «إلغاء» as the default', () => {
    const { installCloseConfirmation } = load();
    const dialog = { showMessageBox: jest.fn(() => new Promise(() => {})) };
    const win = fakeWindow();
    installCloseConfirmation(win, { dialog });

    expect(win.close().defaultPrevented).toBe(true);
    expect(win.closed).toBe(0);
    const [parent, options] = dialog.showMessageBox.mock.calls[0];
    expect(parent).toBe(win);
    expect(options.title).toBe('تأكيد الخروج');
    expect(options.buttons).toEqual(['خروج', 'إلغاء']);
    expect(options.defaultId).toBe(1);
    expect(options.cancelId).toBe(1);
  });

  it('closes the window when the user confirms', async () => {
    const { installCloseConfirmation } = load();
    const dialog = { showMessageBox: jest.fn().mockResolvedValue({ response: 0 }) };
    const win = fakeWindow();
    installCloseConfirmation(win, { dialog });

    win.close();
    await flush();
    expect(win.closed).toBe(1);
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
  });

  it('stays open when the user cancels, and asks again next time', async () => {
    const { installCloseConfirmation } = load();
    const dialog = { showMessageBox: jest.fn().mockResolvedValue({ response: 1 }) };
    const win = fakeWindow();
    installCloseConfirmation(win, { dialog });

    win.close();
    await flush();
    expect(win.closed).toBe(0);
    win.close();
    await flush();
    expect(win.closed).toBe(0);
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
  });

  it('shows one question at a time when ✕ is clicked repeatedly', () => {
    const { installCloseConfirmation } = load();
    const dialog = { showMessageBox: jest.fn(() => new Promise(() => {})) };
    const win = fakeWindow();
    installCloseConfirmation(win, { dialog });

    win.close();
    win.close();
    win.close();
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
  });

  it('does not ask when an update is being installed', () => {
    const { installCloseConfirmation, allowCloseWithoutAsking } = load();
    const dialog = { showMessageBox: jest.fn() };
    const win = fakeWindow();
    installCloseConfirmation(win, { dialog });

    allowCloseWithoutAsking();
    expect(win.close().defaultPrevented).toBe(false);
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
  });

  it('does not hold up Windows shutting down', () => {
    const { installCloseConfirmation } = load();
    const dialog = { showMessageBox: jest.fn() };
    const win = fakeWindow();
    installCloseConfirmation(win, { dialog });

    win.emit('session-end');
    expect(win.close().defaultPrevented).toBe(false);
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
  });

  it('closes anyway when the question cannot be shown', async () => {
    const { installCloseConfirmation } = load();
    const logError = jest.fn();
    const dialog = { showMessageBox: jest.fn().mockRejectedValue(new Error('no dialog')) };
    const win = fakeWindow();
    installCloseConfirmation(win, { dialog, logError });

    win.close();
    await flush();
    expect(win.closed).toBe(1);
    expect(logError).toHaveBeenCalled();
  });

  describe('with the app’s own confirmation window', () => {
    /** A window whose page can show the question. */
    function windowWithPage({ loading = false, crashed = false } = {}) {
      const win = fakeWindow();
      const contents = new EventEmitter();
      contents.sent = [];
      contents.send = (channel) => contents.sent.push(channel);
      contents.isDestroyed = () => false;
      contents.isLoading = () => loading;
      contents.isCrashed = () => crashed;
      win.webContents = contents;
      return win;
    }

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('asks the page instead of the system dialog', () => {
      const guard = load();
      const dialog = { showMessageBox: jest.fn() };
      const win = windowWithPage();
      guard.installCloseConfirmation(win, { dialog });

      expect(win.close().defaultPrevented).toBe(true);
      expect(win.webContents.sent).toEqual([guard.CLOSE_REQUEST_CHANNEL]);
      expect(dialog.showMessageBox).not.toHaveBeenCalled();
    });

    it('closes when the user confirms, stays open when they cancel', () => {
      const guard = load();
      const dialog = { showMessageBox: jest.fn() };
      const win = windowWithPage();
      guard.installCloseConfirmation(win, { dialog });
      const from = { sender: win.webContents };

      win.close();
      expect(guard.handleCloseResponse(from, 'shown')).toEqual({ success: true });
      expect(guard.handleCloseResponse(from, 'cancel')).toEqual({ success: true });
      expect(win.closed).toBe(0);

      win.close();
      guard.handleCloseResponse(from, 'shown');
      guard.handleCloseResponse(from, 'confirm');
      expect(win.closed).toBe(1);
      jest.runAllTimers();
      expect(dialog.showMessageBox).not.toHaveBeenCalled();
    });

    it('asks once when ✕ is clicked repeatedly', () => {
      const guard = load();
      const win = windowWithPage();
      guard.installCloseConfirmation(win, { dialog: { showMessageBox: jest.fn() } });
      win.close();
      win.close();
      expect(win.webContents.sent).toHaveLength(1);
    });

    it('falls back to the system dialog when the page does not show the question', () => {
      const guard = load();
      const dialog = { showMessageBox: jest.fn(() => new Promise(() => {})) };
      const win = windowWithPage();
      guard.installCloseConfirmation(win, { dialog, shownTimeoutMs: 1000 });

      win.close();
      jest.advanceTimersByTime(1000);
      expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
      // A late answer from the page is refused, so it hides its question.
      expect(guard.handleCloseResponse({ sender: win.webContents }, 'shown')).toEqual({
        success: false,
      });
    });

    it('uses the system dialog while the page is loading or crashed', () => {
      for (const state of [{ loading: true }, { crashed: true }]) {
        const guard = load();
        const dialog = { showMessageBox: jest.fn(() => new Promise(() => {})) };
        const win = windowWithPage(state);
        guard.installCloseConfirmation(win, { dialog });
        win.close();
        expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
        expect(win.webContents.sent).toHaveLength(0);
      }
    });

    it('ignores answers from another page or with nothing asked', () => {
      const guard = load();
      const win = windowWithPage();
      guard.installCloseConfirmation(win, { dialog: { showMessageBox: jest.fn() } });
      expect(guard.handleCloseResponse({ sender: win.webContents }, 'confirm')).toEqual({
        success: false,
      });
      win.close();
      expect(guard.handleCloseResponse({ sender: {} }, 'confirm')).toEqual({ success: false });
      expect(win.closed).toBe(0);
    });

    it('a page that reloads while asking is asked again next time', () => {
      const guard = load();
      const win = windowWithPage();
      guard.installCloseConfirmation(win, { dialog: { showMessageBox: jest.fn() } });
      win.close();
      win.webContents.emit('did-start-loading');
      win.close();
      expect(win.webContents.sent).toHaveLength(2);
    });
  });
});
