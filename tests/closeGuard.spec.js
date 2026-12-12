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
});
