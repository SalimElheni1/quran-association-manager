import React, { useState } from 'react';
import { Modal, Button, Form } from 'react-bootstrap';
import PasswordInput from '@renderer/components/PasswordInput';

const PasswordPromptModal = ({
  show,
  onHide,
  onConfirm,
  title,
  body,
  showBackupKeyField = false,
  backupKeyPlaceholder = 'رمز النسخة الاحتياطية (اتركه فارغاً إذا كان غير مطلوب)',
}) => {
  const [password, setPassword] = useState('');
  const [backupKey, setBackupKey] = useState('');

  const handleConfirm = () => {
    onConfirm(password, backupKey);
    setPassword('');
    setBackupKey('');
  };

  // Enter in a field confirms; on a button it presses that button. The window opens from inside
  // other forms: its submit is not theirs.
  const handleSubmit = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (password) handleConfirm();
  };

  return (
    <Modal show={show} onHide={onHide} centered backdrop="static">
      <Form onSubmit={handleSubmit}>
        <Modal.Header closeButton>
          <Modal.Title>{title}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <p>{body}</p>
          <PasswordInput
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="أدخل كلمة المرور الخاصة بك"
            required
            autoFocus
          />
          {showBackupKeyField && (
            <Form.Control
              className="mt-2"
              type="password"
              value={backupKey}
              onChange={(e) => setBackupKey(e.target.value)}
              placeholder={backupKeyPlaceholder}
            />
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={onHide}>
            إلغاء
          </Button>
          <Button type="submit" variant="primary" disabled={!password}>
            تأكيد
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  );
};

export default PasswordPromptModal;
