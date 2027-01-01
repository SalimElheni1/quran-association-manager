const { ipcMain, dialog, BrowserWindow } = require('electron');
const { importExcelData, refusedImportSheets } = require('../importManager');
const sessionManager = require('../sessionManager');
const { getAllSheets, getSheetInfo, sheetForImportType } = require('../importConstants');
const { generateExcelTemplate } = require('../exportManager');
const { error: logError } = require('../logger');
const { arabicReason } = require('../utils/arabicMessages');

/**
 * Register Excel import IPC handlers
 */
function registerImportHandlers() {
  /**
   * Import Excel data - single step
   */
  ipcMain.handle('import:excel', async (event, filePath, selectedSheets) => {
    try {
      if (!Array.isArray(selectedSheets) || selectedSheets.length === 0) {
        return { success: false, message: 'لم يتم تحديد أي ورقة للاستيراد.' };
      }
      const canonicalSheets = selectedSheets.map(sheetForImportType);

      // Each sheet needs the roles of the channel that writes its records (users:add for the
      // users sheet, and so on); the import:excel channel alone is not enough.
      const session = sessionManager.getSessionForEvent(event);
      const refused = refusedImportSheets(session ? session.roles : [], canonicalSheets);
      if (refused.length > 0) {
        return {
          success: false,
          message: `ليست لديك صلاحية استيراد: ${[...new Set(refused)].join('، ')}.`,
        };
      }

      const result = await importExcelData(filePath, canonicalSheets, {
        userId: session ? session.userId : null,
      });
      // Broadcast import completion to all renderer windows so they can refresh their data
      try {
        const payload = { sheets: selectedSheets, results: result };
        BrowserWindow.getAllWindows().forEach((w) => {
          try {
            w.webContents.send('import:completed', payload);
          } catch (err) {
            // Non-fatal; continue notifying other windows
            logError('Failed to send import:completed to a window:', err);
          }
        });
      } catch (err) {
        // Log but don't fail the import response
        logError('Error broadcasting import completion:', err);
      }

      return { success: true, data: result };
    } catch (error) {
      logError('Error in Excel import:', error);
      return { success: false, message: arabicReason(error) };
    }
  });

  /**
   * Get information about all available sheets
   */
  ipcMain.handle('import:get-sheets', async () => {
    try {
      const sheets = getAllSheets();
      return { success: true, data: sheets };
    } catch (error) {
      logError('Error getting sheets info:', error);
      return { success: false, message: arabicReason(error) };
    }
  });

  /**
   * Get information about a specific sheet
   */
  ipcMain.handle('import:get-sheet-info', async (_event, sheetName) => {
    try {
      const sheetInfo = getSheetInfo(sheetName);
      if (!sheetInfo) {
        return { success: false, message: `ورقة البيانات غير موجودة: ${sheetName}` };
      }
      return { success: true, data: sheetInfo };
    } catch (error) {
      logError('Error getting sheet info:', error);
      return { success: false, message: arabicReason(error) };
    }
  });

  /**
   * Generate import template for specific sheet(s)
   */
  ipcMain.handle('generate-import-template', async (_event, options = {}) => {
    try {
      const mappedOptions = { ...options };
      if (options.sheetName) {
        // Store original import type for filtering dummy data
        mappedOptions.importType = options.sheetName;
        mappedOptions.sheetName = sheetForImportType(options.sheetName);
      }

      // Generate filename based on original import type for better differentiation
      let filename = 'quran_association_import_template.xlsx';
      if (mappedOptions.sheetName) {
        if (mappedOptions.importType && mappedOptions.importType !== mappedOptions.sheetName) {
          // Use import type in filename for financial sheets (e.g., المصاريف instead of العمليات المالية)
          filename = `quran_association_${mappedOptions.importType}_template.xlsx`;
        } else {
          filename = `quran_association_${mappedOptions.sheetName}_template.xlsx`;
        }
      }

      const { filePath, canceled } = await dialog.showSaveDialog({
        title: 'حفظ قالب الاستيراد',
        defaultPath: filename,
        filters: [{ name: 'ملفات Excel', extensions: ['xlsx'] }],
      });

      if (canceled) {
        return { success: false, cancelled: true, message: 'تم إلغاء إنشاء القالب.' };
      }

      await generateExcelTemplate(filePath, mappedOptions);
      return { success: true };
    } catch (error) {
      logError('Failed to generate import template:', error);
      return { success: false, message: arabicReason(error) };
    }
  });
}

module.exports = { registerImportHandlers };
