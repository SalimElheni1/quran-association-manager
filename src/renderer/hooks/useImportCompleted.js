import { useEffect, useRef } from 'react';

/**
 * Calls `onImported` when an Excel import that included one of `sheetNames` ends. The main
 * process announces each import once, to every window.
 * @param {string|string[]} sheetNames - as the import dialogs name them (importConstants.js)
 * @param {Function} onImported
 */
export function useImportCompleted(sheetNames, onImported) {
  const latest = useRef();
  latest.current = { sheetNames: [sheetNames].flat(), onImported };

  useEffect(
    () =>
      window.electronAPI.onImportCompleted((payload) => {
        const imported = payload?.sheets || [];
        if (latest.current.sheetNames.some((name) => imported.includes(name))) {
          latest.current.onImported();
        }
      }),
    [],
  );
}
