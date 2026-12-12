import React, { useEffect, useState } from 'react';
import ConfirmationModal from '@renderer/components/common/ConfirmationModal';

/**
 * «تأكيد الخروج»: the main process asks before the window closes (✕, Alt+F4). Shown with the
 * app's usual confirmation window, on every screen, the login screen included.
 */
function CloseConfirmModal() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.onCloseRequested) return undefined;
    return api.onCloseRequested(() => {
      setShow(true);
      // Tells the main process the question is on screen; if it already asked with the system
      // dialog instead, this one is not needed.
      api
        .respondToClose?.('shown')
        .then((result) => {
          if (result?.success === false) setShow(false);
        })
        .catch(() => setShow(false));
    });
  }, []);

  const answer = (value) => {
    setShow(false);
    window.electronAPI?.respondToClose?.(value).catch(() => {});
  };

  return (
    <ConfirmationModal
      show={show}
      handleClose={() => answer('cancel')}
      handleConfirm={() => answer('confirm')}
      title="تأكيد الخروج"
      body="هل تريد إغلاق التطبيق؟ تأكد من حفظ ما تعمل عليه."
      confirmVariant="danger"
      confirmText="خروج"
    />
  );
}

export default CloseConfirmModal;
