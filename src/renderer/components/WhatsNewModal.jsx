import React, { useEffect, useState } from 'react';
import { Modal, Button } from 'react-bootstrap';
import releaseNotes from '@renderer/data/releaseNotes';

/**
 * «ما الجديد»: once, after an update, the first user to log in sees what changed in the new
 * version. The main process says whether it is due (window.electronAPI.getWhatsNew); closing the
 * window marks it as seen.
 */
function WhatsNewModal() {
  const [version, setVersion] = useState(null);

  useEffect(() => {
    let active = true;
    window.electronAPI
      ?.getWhatsNew?.()
      .then((result) => {
        if (active && result?.show && result.version) setVersion(result.version);
      })
      .catch(() => {
        // Not due, or not allowed yet (password change pending): it is asked again next time.
      });
    return () => {
      active = false;
    };
  }, []);

  if (!version) return null;

  const notes = releaseNotes[version];
  const close = () => {
    setVersion(null);
    window.electronAPI?.markWhatsNewSeen?.().catch(() => {});
  };

  return (
    <Modal
      show
      onHide={close}
      size="lg"
      centered
      scrollable
      dir="rtl"
      aria-labelledby="whats-new-title"
    >
      <Modal.Header closeButton>
        <Modal.Title id="whats-new-title">ما الجديد في الإصدار {version}</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {notes ? (
          notes.sections.map((section) => (
            <section key={section.title} className="mb-3">
              <h6 className="fw-bold">{section.title}</h6>
              <ul className="mb-0">
                {section.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          ))
        ) : (
          <p className="mb-0">تم تحديث التطبيق إلى الإصدار {version}.</p>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="primary" onClick={close}>
          حسنًا
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

export default WhatsNewModal;
