/**
 * @fileoverview «ما الجديد»: after the app was updated, what changed in the new version is shown
 * once, as soon as the app opens (before login). The last version whose notes were shown is kept
 * in the settings file (config.json). A new installation does not show them: there is nothing to compare with.
 */

const LAST_SEEN_KEY = 'whats_new_last_seen_version';

let pendingVersion = null;

/**
 * Decides at start-up whether this launch is the first one of a new version.
 * @param {object} deps
 * @param {{get: Function, set: Function}} deps.store - The settings store (electron-store).
 * @param {string} deps.currentVersion - app.getVersion().
 * @param {boolean} deps.databaseExisted - Whether the database file was there before this start:
 *   an install that predates this feature has no stored version but has data.
 * @returns {string|null} The version whose notes are due, or null.
 */
function initWhatsNew({ store, currentVersion, databaseExisted }) {
  const lastSeen = store.get(LAST_SEEN_KEY);
  if (typeof lastSeen !== 'string' && !databaseExisted) {
    // A new installation: nothing changed for this user.
    store.set(LAST_SEEN_KEY, currentVersion);
    pendingVersion = null;
  } else {
    pendingVersion = lastSeen === currentVersion ? null : currentVersion;
  }
  return pendingVersion;
}

/** What the window should show: { show, version }. */
function getWhatsNew() {
  return { show: pendingVersion !== null, version: pendingVersion };
}

/** The notes were shown: they are not shown again for this version. */
function markWhatsNewSeen(store) {
  if (pendingVersion === null) return;
  store.set(LAST_SEEN_KEY, pendingVersion);
  pendingVersion = null;
}

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{get: Function, set: Function}} store
 */
function registerWhatsNewHandlers(ipcMain, store) {
  ipcMain.handle('app:whats-new', () => getWhatsNew());
  ipcMain.handle('app:whats-new-seen', () => {
    markWhatsNewSeen(store);
    return { success: true };
  });
}

module.exports = {
  LAST_SEEN_KEY,
  initWhatsNew,
  getWhatsNew,
  markWhatsNewSeen,
  registerWhatsNewHandlers,
};
