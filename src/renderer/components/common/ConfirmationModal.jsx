import React, { useRef, useState } from 'react';
import { Modal, Button } from 'react-bootstrap';

function ConfirmationModal({
  show,
  handleClose,
  handleConfirm,
  title,
  body,
  confirmVariant = 'primary',
  confirmText = 'تأكيد',
}) {
  // A second click while the action runs would run it again (and toast a spurious error).
  const [confirming, setConfirming] = useState(false);
  const inFlight = useRef(false);

  const onConfirm = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setConfirming(true);
    try {
      await handleConfirm();
    } finally {
      inFlight.current = false;
      setConfirming(false);
    }
  };

  return (
    <Modal show={show} onHide={handleClose} centered backdrop="static">
      <Modal.Header closeButton>
        <Modal.Title>{title}</Modal.Title>
      </Modal.Header>
      <Modal.Body>{body}</Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" onClick={handleClose}>
          إلغاء
        </Button>
        <Button variant={confirmVariant} onClick={onConfirm} disabled={confirming}>
          {confirmText}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

export default ConfirmationModal;
