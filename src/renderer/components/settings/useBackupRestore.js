import { useState } from 'react';
import { toast } from 'react-toastify';

/**
 * Restoring a backup: choosing the file, the user's password, and accepting an unsigned backup
 * from before version 1.3.0.
 */
export function useBackupRestore() {
  const [isRestoring, setIsRestoring] = useState(false);
  // The chosen file, while the password is asked for.
  const [filePath, setFilePath] = useState(null);
  // A restore waiting for the user to accept an unsigned backup.
  const [unsignedRestore, setUnsignedRestore] = useState(null);

  const restoreDatabase = async (request) => {
    setIsRestoring(true);
    toast.info('بدء استبدال قاعدة البيانات...');

    try {
      const result = await window.electronAPI.importDatabase(request);

      if (result.success) {
        toast.success(
          'تم استيراد قاعدة البيانات بنجاح! سيتم إعادة تشغيل التطبيق لتطبيق التغييرات.',
          {
            autoClose: 3000,
            onClose: () => window.electronAPI.relaunchApp(),
          },
        );
      } else if (result.needsUnsignedConfirmation) {
        setUnsignedRestore({ request, message: result.message });
      } else {
        toast.error(`فشل الاستبدال: ${result.message}`);
      }
    } catch (err) {
      toast.error(`حدث خطأ فادح: ${err.message}`);
    } finally {
      setIsRestoring(false);
    }
  };

  const chooseFile = async () => {
    const response = await window.electronAPI.openFileDialog({
      filters: [
        { name: 'Quran DB Backups / نسخ احتياطية (*.qdb)', extensions: ['qdb', 'QDB'] },
        { name: 'All Files / كل الملفات (*.*)', extensions: ['*'] },
      ],
      properties: ['openFile'],
    });

    if (response.canceled || !response.filePaths || response.filePaths.length === 0) {
      return;
    }

    setFilePath(response.filePaths[0]);
  };

  const confirmPassword = async (password, backupKey) => {
    const chosenFile = filePath;
    setFilePath(null);

    if (!password) {
      toast.warn('تم إلغاء عملية الاستيراد.');
      return;
    }

    await restoreDatabase({
      password,
      filePath: chosenFile,
      backupPassword: backupKey || undefined,
    });
  };

  const acceptUnsigned = async () => {
    const { request } = unsignedRestore;
    setUnsignedRestore(null);
    await restoreDatabase({ ...request, allowUnsigned: true });
  };

  const refuseUnsigned = () => {
    setUnsignedRestore(null);
    toast.warn('تم إلغاء عملية الاستيراد.');
  };

  return {
    isRestoring,
    chooseFile,
    isAskingPassword: !!filePath,
    cancelPassword: () => setFilePath(null),
    confirmPassword,
    unsignedRestore,
    acceptUnsigned,
    refuseUnsigned,
  };
}
