import { useEffect, useRef } from 'react';
import { error as logError } from '@renderer/utils/logger';

/**
 * Calls `onImported` when an Excel import that included `sheetName` ends. It is told by the main
 * process (onImportCompleted) and by the import window's own event.
 * @param {string} sheetName
 * @param {Function} onImported
 */
export function useImportCompleted(sheetName, onImported) {
  const callback = useRef(onImported);
  callback.current = onImported;

  useEffect(() => {
    const handle = (payload) => {
      try {
        if (payload?.sheets?.includes(sheetName)) callback.current();
      } catch (err) {
        logError(`Error refreshing after the import of ${sheetName}:`, err);
      }
    };
    const handleDomEvent = (event) => handle(event.detail);

    const unsubscribe = window.electronAPI.onImportCompleted?.(handle);
    window.addEventListener('app:import-completed', handleDomEvent);
    return () => {
      window.removeEventListener('app:import-completed', handleDomEvent);
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [sheetName]);
}
