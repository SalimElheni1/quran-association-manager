import React, { useEffect, useState } from 'react';
import { Button, Card, Col, Form, InputGroup, Row, Spinner } from 'react-bootstrap';
import { toast } from 'react-toastify';

/** When the last backup was made, and whether it worked. */
const LastBackup = ({ status: backupStatus }) => (
  <div className="mt-3 p-2 rounded border bg-light small" data-section="last-backup">
    {backupStatus ? (
      <>
        <div>
          <strong>آخر نسخة احتياطية:</strong>{' '}
          {new Date(backupStatus.timestamp).toLocaleString('ar-TN')} —{' '}
          <span className={backupStatus.success ? 'text-success' : 'text-danger'}>
            {backupStatus.success ? 'ناجحة' : 'فاشلة'}
          </span>
        </div>
        {backupStatus.success && backupStatus.filePath && (
          <div className="text-muted text-break" dir="ltr">
            {backupStatus.filePath}
          </div>
        )}
        {!backupStatus.success && backupStatus.message && (
          <div className="text-danger">{backupStatus.message}</div>
        )}
      </>
    ) : (
      <span className="text-muted">لم تُنشأ أي نسخة احتياطية بعد.</span>
    )}
  </div>
);

/** The switch, frequency and time of automatic backups. */
const AutomaticBackup = ({ settings, onChange, onSave, isSaving }) => (
  <>
    <hr />
    <h6 className="mb-2">النسخ التلقائي</h6>
    <Form.Check
      type="switch"
      id="backup-enabled-switch"
      name="backup_enabled"
      label="تفعيل النسخ التلقائي"
      checked={settings.backup_enabled || false}
      onChange={onChange}
      disabled={!settings.backup_path}
      className="mb-2"
    />
    <p className="small text-muted mb-3">
      {settings.backup_path
        ? 'يعمل النسخ التلقائي فقط عندما يكون التطبيق مفتوحاً؛ إن كان مغلقاً وقت النسخ فسيُنفَّذ خلال ساعة من فتحه.'
        : 'اختر مجلد الحفظ أولاً لتفعيل النسخ التلقائي.'}
    </p>
    <Row>
      <Col md={6}>
        <Form.Group className="mb-3">
          <Form.Label className="small">تكرار النسخ</Form.Label>
          <Form.Select
            size="sm"
            name="backup_frequency"
            value={settings.backup_frequency || 'daily'}
            onChange={onChange}
            disabled={!settings.backup_enabled}
          >
            <option value="daily">يوميًا</option>
            <option value="weekly">أسبوعيًا</option>
            <option value="monthly">شهريًا</option>
          </Form.Select>
        </Form.Group>
      </Col>
      <Col md={6}>
        <Form.Group className="mb-3">
          <Form.Label className="small">توقيت النسخ</Form.Label>
          <Form.Control
            size="sm"
            type="time"
            name="backup_time"
            value={settings.backup_time || '02:00'}
            onChange={onChange}
            disabled={!settings.backup_enabled}
          />
        </Form.Group>
      </Col>
    </Row>
    <Button
      variant="outline-primary"
      size="sm"
      onClick={() => onSave()}
      disabled={isSaving || !settings.backup_path}
    >
      حفظ إعدادات النسخ التلقائي
    </Button>
  </>
);

/**
 * Where backups are kept, «نسخ احتياطي الآن», and automatic backups. `onSave(settings)` saves all
 * the settings; `onBusyChange` tells when a backup is being made.
 */
const MakeBackupCard = ({ settings, onChange, setValue, onSave, isSaving, onBusyChange }) => {
  const [backupStatus, setBackupStatus] = useState(null);
  const [isBackingUp, setIsBackingUp] = useState(false);

  const loadStatus = async () => {
    const response = await window.electronAPI.getBackupStatus();
    if (response.success) setBackupStatus(response.status);
  };

  useEffect(() => {
    if (!settings.backup_path) return;
    loadStatus().catch((err) => toast.error(err.message));
  }, []);

  // Choosing the backup folder saves it right away.
  const chooseFolder = async () => {
    const response = await window.electronAPI.openDirectoryDialog();
    if (response.success) await onSave(setValue('backup_path', response.path));
  };

  const runBackup = async () => {
    setIsBackingUp(true);
    onBusyChange(true);
    toast.info('بدء عملية النسخ الاحتياطي...');
    try {
      const response = await window.electronAPI.runBackup(settings);
      if (response.success) {
        toast.success(response.message);
        await loadStatus();
      } else if (response.cancelled) {
        toast.info(response.message);
      } else {
        toast.error(response.message);
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setIsBackingUp(false);
      onBusyChange(false);
    }
  };

  return (
    <Card className="shadow-sm border mb-4" data-section="make-backup">
      <Card.Body>
        <h5 className="text-primary border-bottom pb-2 mb-2">حفظ نسخة احتياطية</h5>
        <p className="small text-muted">
          النسخة الاحتياطية ملف واحد (<bdi dir="ltr">.qdb</bdi>) يحتوي كل بيانات الفرع، مشفّر ومحمي
          من التعديل. احفظها في مجلد على قرص آخر أو مفتاح USB، لا على نفس القرص فقط.
        </p>
        <Form.Group className="mb-3">
          <Form.Label className="small fw-bold">مجلد حفظ النسخ الاحتياطية</Form.Label>
          <InputGroup size="sm">
            <Button variant="secondary" onClick={chooseFolder}>
              اختيار...
            </Button>
            <Form.Control
              type="text"
              value={settings.backup_path || ''}
              placeholder="لم يتم اختيار مجلد بعد"
              readOnly
            />
          </InputGroup>
          <Form.Text className="text-muted small">يُحفظ المجلد فور اختياره.</Form.Text>
        </Form.Group>

        <Button
          variant="success"
          onClick={runBackup}
          disabled={isBackingUp || !settings.backup_path}
        >
          {isBackingUp ? <Spinner size="sm" /> : 'نسخ احتياطي الآن'}
        </Button>
        {!settings.backup_path && <span className="small text-muted ms-2">اختر مجلداً أولاً.</span>}

        <LastBackup status={backupStatus} />

        <AutomaticBackup
          settings={settings}
          onChange={onChange}
          onSave={onSave}
          isSaving={isSaving}
        />
      </Card.Body>
    </Card>
  );
};

export default MakeBackupCard;
