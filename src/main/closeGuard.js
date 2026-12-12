/**
 * @fileoverview Asks before the main window closes, so an accidental click on ✕ (or Alt+F4) does
 * not end the user's work. The app itself can still quit without asking: installing a
 * downloaded update and Windows shutting down call allowCloseWithoutAsking() first.
 *
 * The question is the app's own confirmation window (the renderer's CloseConfirmModal): the main
 * process sends 'app:confirm-close', the page answers on 'app:close-response' with 'shown' as soon
 * as it shows the question, then 'confirm' or 'cancel'. When the page cannot show it (still
 * loading, crashed, or no 'shown' answer in time) the system dialog asks instead, so ✕ always
 * works.
 */

const CONFIRM_BUTTON = 0;
const CLOSE_REQUEST_CHANNEL = 'app:confirm-close';
const CLOSE_RESPONSE_CHANNEL = 'app:close-response';
const SHOWN_TIMEOUT_MS = 2000;

let closeAllowed = false;
/** The window whose page is asking: { window, timer }. */
let pending = null;

/** Lets the next close go through without the question (update install, system shutdown). */
function allowCloseWithoutAsking() {
  closeAllowed = true;
}

function clearPending() {
  if (pending) clearTimeout(pending.timer);
  pending = null;
}

function pageCanAsk(window) {
  const contents = window.webContents;
  return Boolean(
    contents &&
    !(contents.isDestroyed && contents.isDestroyed()) &&
    !(contents.isCrashed && contents.isCrashed()) &&
    !(contents.isLoading && contents.isLoading()),
  );
}

/**
 * Installs the question on a window.
 * @param {import('electron').BrowserWindow} window
 * @param {object} deps
 * @param {import('electron').Dialog} deps.dialog - Electron's dialog module (the fallback).
 * @param {(...args: any[]) => void} [deps.logError]
 * @param {number} [deps.shownTimeoutMs] - How long the page has to show the question.
 */
function installCloseConfirmation(
  window,
  { dialog, logError = () => {}, shownTimeoutMs = SHOWN_TIMEOUT_MS },
) {
  let askingNatively = false;

  const closeNow = () => {
    closeAllowed = true;
    if (!window.isDestroyed()) window.close();
  };

  const askNatively = () => {
    askingNatively = true;
    dialog
      .showMessageBox(window, {
        type: 'question',
        title: 'تأكيد الخروج',
        message: 'هل تريد إغلاق التطبيق؟',
        detail: 'سيتم إغلاق البرنامج. تأكد من حفظ ما تعمل عليه.',
        buttons: ['خروج', 'إلغاء'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      })
      .then(({ response }) => {
        askingNatively = false;
        if (response === CONFIRM_BUTTON) closeNow();
      })
      .catch((error) => {
        askingNatively = false;
        logError('The exit confirmation could not be shown; closing the window.', error);
        closeNow();
      });
  };

  window.on('close', (event) => {
    if (closeAllowed) return;
    event.preventDefault();
    if (askingNatively || (pending && pending.window === window)) return;
    if (!pageCanAsk(window)) {
      askNatively();
      return;
    }
    const timer = setTimeout(() => {
      // The page did not show the question: ask with the system dialog.
      if (!pending || pending.window !== window || pending.shown) return;
      clearPending();
      askNatively();
    }, shownTimeoutMs);
    pending = { window, timer, shown: false, closeNow };
    window.webContents.send(CLOSE_REQUEST_CHANNEL);
  });

  // A page that reloads or crashes while asking no longer shows the question.
  const forgetPage = () => {
    if (pending && pending.window === window) clearPending();
  };
  if (window.webContents && typeof window.webContents.on === 'function') {
    window.webContents.on('did-start-loading', forgetPage);
    window.webContents.on('render-process-gone', forgetPage);
  }
  window.on('closed', forgetPage);

  // Windows is shutting down or the user is logging off: never hold the session up.
  window.on('session-end', allowCloseWithoutAsking);
}

/**
 * The page's answer: 'shown' (the question is on screen), 'confirm' or 'cancel'.
 * @returns {{success: boolean}} success false when no question from this page is pending.
 */
function handleCloseResponse(event, answer) {
  if (!pending || !event || event.sender !== pending.window.webContents) return { success: false };
  if (answer === 'shown') {
    pending.shown = true;
    clearTimeout(pending.timer);
    return { success: true };
  }
  const { closeNow } = pending;
  clearPending();
  if (answer === 'confirm') closeNow();
  return { success: true };
}

/** @param {import('electron').IpcMain} ipcMain */
function registerCloseHandlers(ipcMain) {
  ipcMain.handle('app:close-response', handleCloseResponse);
}

module.exports = {
  CLOSE_REQUEST_CHANNEL,
  CLOSE_RESPONSE_CHANNEL,
  installCloseConfirmation,
  allowCloseWithoutAsking,
  handleCloseResponse,
  registerCloseHandlers,
};
