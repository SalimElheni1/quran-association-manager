import { renderHook } from '@testing-library/react';
import { useImportCompleted } from '@renderer/hooks/useImportCompleted';

it('reacts once to an import of its sheets, with the latest callback, until unmounted', () => {
  let announce;
  const unsubscribe = jest.fn();
  window.electronAPI.onImportCompleted = jest.fn((callback) => {
    announce = callback;
    return unsubscribe;
  });
  const first = jest.fn();
  const latest = jest.fn();
  const { rerender, unmount } = renderHook(
    ({ onImported }) => useImportCompleted(['المعلمون', 'المعلمين'], onImported),
    { initialProps: { onImported: first } },
  );
  rerender({ onImported: latest });
  expect(window.electronAPI.onImportCompleted).toHaveBeenCalledTimes(1);

  announce({ sheets: ['الطلاب'] });
  announce(undefined);
  expect(latest).not.toHaveBeenCalled();

  announce({ sheets: ['الطلاب', 'المعلمين'] });
  expect(latest).toHaveBeenCalledTimes(1);
  expect(first).not.toHaveBeenCalled();

  unmount();
  expect(unsubscribe).toHaveBeenCalled();
});
