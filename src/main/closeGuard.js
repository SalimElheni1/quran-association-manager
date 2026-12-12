/**
 * @fileoverview Asks before the main window closes, so an accidental click on ✕ (or Alt+F4) does
 * not end the user's work. The app itself can still quit without asking: installing a
 * downloaded update and Windows shutting down call allowCloseWithoutAsking() first.
 */

const CONFIRM_BUTTON = 0;

let closeAllowed = false;

/** Lets the next close go through without the question (update install, system shutdown). */
function allowCloseWithoutAsking() {
  closeAllowed = true;
}

/**
 * Installs the question on a window.
 * @param {import('electron').BrowserWindow} window
 * @param {object} deps
 * @param {import('electron').Dialog} deps.dialog - Electron's dialog module.
 * @param {(...args: any[]) => void} [deps.logError]
 */
function installCloseConfirmation(window, { dialog, logError = () => {} }) {
  let asking = false;

  window.on('close', (event) => {
    if (closeAllowed) return;
    event.preventDefault();
    if (asking) return;
    asking = true;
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
        asking = false;
        if (response !== CONFIRM_BUTTON || window.isDestroyed()) return;
        closeAllowed = true;
        window.close();
      })
      .catch((error) => {
        asking = false;
        logError('The exit confirmation could not be shown; closing the window.', error);
        closeAllowed = true;
        if (!window.isDestroyed()) window.close();
      });
  });

  // Windows is shutting down or the user is logging off: never hold the session up.
  window.on('session-end', allowCloseWithoutAsking);
}

module.exports = { installCloseConfirmation, allowCloseWithoutAsking };
