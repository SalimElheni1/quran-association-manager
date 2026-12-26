import React from 'react';
import { Alert, Button, Form, Modal } from 'react-bootstrap';

/** The confirmations of the two fee tools; `tools` is what useFeeTools returns. */
const FeeToolsModals = ({ tools }) => {
  const { configuredYear, generation, reset } = tools;

  return (
    <>
      <Modal show={generation.show} onHide={generation.close}>
        <Modal.Header closeButton>
          <Modal.Title>توليد رسوم الطلاب</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Alert variant="info">
            سيتم توليد معلوم الترسيم ورسوم الفصول، السنوية والشهرية، للطلاب المسجلين للسنة الدراسية
            الحالية.
          </Alert>
          <Form>
            <Form.Group className="mb-3">
              <Form.Label>السنة الدراسية</Form.Label>
              <Form.Control type="text" value={configuredYear} readOnly />
              <Form.Text className="text-muted">
                تُولَّد الرسوم للسنة الدراسية الحالية فقط، وتنتقل السنة الدراسية تلقائياً في شهر
                بدايتها المحدد في الإعدادات.
              </Form.Text>
            </Form.Group>
            <Form.Group className="mb-3">
              <Form.Check
                type="checkbox"
                label="إعادة التوليد حتى لو كانت الرسوم موجودة مسبقاً"
                checked={generation.force}
                onChange={(e) => generation.setForce(e.target.checked)}
              />
              <Form.Text className="text-muted">
                استخدم هذا الخيار بحذر - قد يؤدي إلى إنشاء رسوم مكررة
              </Form.Text>
            </Form.Group>
          </Form>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={generation.close}>
            إلغاء
          </Button>
          <Button variant="success" onClick={generation.confirm}>
            توليد الرسوم
          </Button>
        </Modal.Footer>
      </Modal>

      <Modal show={reset.show} onHide={reset.close}>
        <Modal.Header closeButton>
          <Modal.Title>تأكيد إعادة ضبط الرسوم</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Alert variant="info">
            تُحدَّث رسوم السنة الدراسية الحالية ({configuredYear}) حسب إعدادات الرسوم الحالية.
          </Alert>
          <p>لكل طالب نشط غير معفى من الرسوم:</p>
          <ul>
            <li>يُنشأ معلوم الترسيم، ورسوم الفصل السنوية لمن يدفع سنوياً، إن لم يكونا موجودين.</li>
            <li>يُعدَّل مبلغ كل منهما إن تغيّر ولم يُدفع منه شيء.</li>
            <li>يُعاد احتساب رسوم الشهر الحالي إن لم يُدفع منها شيء.</li>
          </ul>
          <p>ويُحذف الرسم المكرر (نفس الشهر أو نفس السنة مرتين) إن لم يُدفع منه شيء.</p>
          <p className="text-muted mb-0">
            لا يتغيّر أي رسم دُفع منه شيء، ولا رسوم الأشهر والسنوات السابقة، ولا رسوم الطلاب غير
            النشطين.
          </p>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={reset.close}>
            إلغاء
          </Button>
          <Button variant="warning" onClick={reset.confirm} disabled={reset.isRunning}>
            {reset.isRunning ? 'جاري إعادة الضبط...' : 'تأكيد إعادة الضبط'}
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
};

export default FeeToolsModals;
