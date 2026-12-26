/**
 * @fileoverview When the last backup that succeeded was made, for the scheduler and the reminder.
 */

const Store = require('electron-store');

/**
 * A failed backup does not count: it protects nothing.
 * @returns {string|null} ISO timestamp, null when none has succeeded yet
 */
function lastSuccessfulBackup() {
  const status = new Store().get('last_backup_status');
  if (!status) return null;
  return (status.success === false ? status.lastSuccess : status.timestamp) || null;
}

module.exports = { lastSuccessfulBackup };
