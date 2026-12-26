import React from 'react';
import { Alert, Button, Card } from 'react-bootstrap';
import ConfirmationModal from '@renderer/components/common/ConfirmationModal';
import PasswordPromptModal from '@renderer/components/PasswordPromptModal';

/** Restoring replaces every record. `restore` is what useBackupRestore returns. */
export const RestoreCard = ({ restore, disabled, keyLabel }) => (
  <Card className="shadow-sm border border-danger mb-4" data-section="restore">
    <Card.Body>
      <h5 className="text-danger border-bottom pb-2 mb-2">استرجاع نسخة احتياطية</h5>
      <Alert variant="danger" className="small">
        الاسترجاع <strong>يستبدل كل البيانات الحالية</strong> ببيانات النسخة (الطلاب، المالية،
        المستخدمون...) ثم يعيد تشغيل التطبيق. قبل الاستبدال تُحفظ نسخة أمان من البيانات الحالية في
        مجلد النسخ الاحتياطية إن كان محدداً.
      </Alert>
      <p className="small text-muted">
        ستُطلب منك كلمة مرورك الحالية. النسخ المشفّرة بالرمز المحفوظ في هذا الجهاز تُفتح مباشرة؛
        اكتب «{keyLabel}» فقط إذا كانت النسخة مشفّرة برمز آخر (مثلاً رمز سابق).
      </p>
      <Button
        variant="outline-danger"
        onClick={restore.chooseFile}
        disabled={restore.isRestoring || disabled}
      >
        استرجاع من نسخة احتياطية...
      </Button>
    </Card.Body>
  </Card>
);

/**
 * The dialogs of a restore. Rendered outside the settings form: a dialog's own form inside it
 * would submit the settings too.
 */
export const RestoreDialogs = ({ restore }) => (
  <>
    <PasswordPromptModal
      show={restore.isAskingPassword}
      onHide={restore.cancelPassword}
      onConfirm={restore.confirmPassword}
      title="الخطوة الأخيرة: تأكيد الهوية"
      body="أدخل كلمة مرورك الحالية لتأكيد استبدال كل البيانات بالنسخة المختارة. سيُعاد تشغيل التطبيق بعد الاسترجاع."
      showBackupKeyField
      backupKeyPlaceholder="رمز حماية النسخ الاحتياطية (اتركه فارغاً إذا كانت النسخة مشفّرة بالرمز المحفوظ هنا)"
    />

    <ConfirmationModal
      show={!!restore.unsignedRestore}
      handleClose={restore.refuseUnsigned}
      handleConfirm={restore.acceptUnsigned}
      title="نسخة احتياطية قديمة غير موقّعة"
      body={restore.unsignedRestore?.message}
      confirmVariant="danger"
      confirmText="استرجاعها رغم ذلك"
    />
  </>
);
