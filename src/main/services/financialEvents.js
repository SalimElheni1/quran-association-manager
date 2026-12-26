/**
 * @fileoverview Tells the open windows that financial data changed, so the screens reload it.
 */

const { error: logError } = require('../logger');

/**
 * Notifies all renderer windows that financial data changed.
 */
function notifyFinancialDataChanged() {
  try {
    const { BrowserWindow } = require('electron');
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send('financial-data-changed');
    });
  } catch (error) {
    logError('Failed to notify windows of financial data change:', error);
  }
}

module.exports = {
  notifyFinancialDataChanged,
};
