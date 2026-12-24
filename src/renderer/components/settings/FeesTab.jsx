import React from 'react';
import { Alert, Card, Col, Form, InputGroup, Row } from 'react-bootstrap';
import InfoIcon from '@renderer/components/icons/InfoIcon';

/** The branch's fees, the academic year's start and the day the next month is billed. */
const FeesTab = ({ settings, onChange }) => (
  <Card className="border-0 bg-light p-3">
    <h6 className="mb-3">إعدادات الرسوم الدراسية</h6>
    <Row>
      <Col md={6}>
        <Form.Group className="mb-3">
          <Form.Label>معلوم الترسيم</Form.Label>
          <InputGroup>
            <Form.Control
              type="number"
              name="annual_fee"
              value={settings.annual_fee ?? ''}
              onChange={onChange}
              min="0"
              step="0.001"
            />
            <InputGroup.Text>د.ت</InputGroup.Text>
          </InputGroup>
          <Form.Text className="text-muted">
            يُطلب مرة في كل سنة دراسية من كل طالب يدفع، مهما كان نظام الدفع في فصله.
          </Form.Text>
        </Form.Group>
      </Col>
      <Col md={6}>
        <Form.Group className="mb-3">
          <Form.Label>الرسوم الشهرية</Form.Label>
          <InputGroup>
            <Form.Control
              type="number"
              name="standard_monthly_fee"
              value={settings.standard_monthly_fee ?? ''}
              onChange={onChange}
              min="0"
              step="0.001"
            />
            <InputGroup.Text>د.ت</InputGroup.Text>
          </InputGroup>
          <Form.Text className="text-muted">
            الرسم الشهري الذي سيتم تطبيقه على الطلاب المسجلين في الفصول.
          </Form.Text>
        </Form.Group>
      </Col>
    </Row>
    <Alert variant="warning" className="mb-4">
      <strong>تحذير مهم حول تغيير الرسوم:</strong>
      <ul className="mb-0 mt-2">
        <li>
          معلوم الترسيم ورسوم الشهر الحالي والأشهر السابقة المسجّلة من قبل <strong>لا تتغير</strong>
        </li>
        <li>تُطبَّق الرسوم الجديدة على ما يُسجَّل لاحقاً، ابتداءً من الشهر القادم</li>
        <li>الأشهر القادمة المسجّلة مسبقاً وغير المدفوعة تُحدَّث إلى المبلغ الجديد</li>
        <li>لضمان الاتساق، يُفضل تغيير الرسوم في بداية السنة الدراسية</li>
      </ul>
    </Alert>

    <h6 className="mb-3">نظام الدفع</h6>
    <p className="small text-muted mb-4">
      يُحدَّد نظام الدفع (شهري أو سنوي) لكل فئة عمرية في تبويب «فئات عمرية»، وتتبعه فصول تلك الفئة.
    </p>
    <p className="small text-muted mb-4">
      يمكن أيضاً تحديد معلوم ترسيم ورسوم شهرية خاصة بكل فئة عمرية؛ الرسوم أعلاه هي الافتراضية للفئات
      التي لم تُحدَّد لها رسوم. أما الفئة التي تدفع سنوياً فتُحدَّد فيها رسوم الفصل السنوية، وتُطلب
      زيادة على معلوم الترسيم.
    </p>

    <h6 className="mb-3">إعدادات السنة الدراسية والتوليد التلقائي</h6>
    <Row>
      <Col md={6}>
        <Form.Group className="mb-3">
          <Form.Label>شهر بداية السنة الدراسية</Form.Label>
          <Form.Select
            name="academic_year_start_month"
            value={settings.academic_year_start_month || 9}
            onChange={onChange}
          >
            <option value="1">يناير</option>
            <option value="2">فبراير</option>
            <option value="3">مارس</option>
            <option value="4">أبريل</option>
            <option value="5">مايو</option>
            <option value="6">يونيو</option>
            <option value="7">يوليو</option>
            <option value="8">أغسطس</option>
            <option value="9">سبتمبر (افتراضي)</option>
            <option value="10">أكتوبر</option>
            <option value="11">نوفمبر</option>
            <option value="12">ديسمبر</option>
          </Form.Select>
          <Form.Text className="text-muted">
            يحدد متى تبدأ السنة الدراسية (مثال: سبتمبر 2024 = سنة 2024-2025)
          </Form.Text>
        </Form.Group>
      </Col>
      <Col md={6}>
        <Form.Group className="mb-3">
          <Form.Label>يوم توليد رسوم الشهر القادم</Form.Label>
          <Form.Control
            type="number"
            name="charge_generation_day"
            value={settings.charge_generation_day ?? 25}
            onChange={onChange}
            min="1"
            max="28"
          />
          <Form.Text className="text-muted">
            سيتم توليد رسوم الشهر القادم تلقائياً في هذا اليوم من كل شهر (افتراضي: 25)
          </Form.Text>
        </Form.Group>
      </Col>
    </Row>
    <Alert variant="info" className="small py-2 mb-0">
      <InfoIcon size={16} className="me-1 ms-1" />
      <ul className="mb-0 mt-1">
        <li>سيتم توليد الرسوم تلقائياً كل شهر. لا حاجة للتوليد اليدوي.</li>
        <li>عند تحديد الرسوم لأول مرة، سيتم إنشاء رسوم الشهر الحالي لجميع الطلاب.</li>
        <li>الخصومات الدائمة للطلاب ستطبق تلقائياً على جميع الرسوم.</li>
      </ul>
    </Alert>
  </Card>
);

export default FeesTab;
