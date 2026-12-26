import React from 'react';
import { Col, Form, InputGroup, Row } from 'react-bootstrap';
import { toLocalISODate } from '@renderer/utils/dates';

/** The fields of a fee payment; `form` is useFeePayment's. */
const FeePaymentForm = ({ form, accounts }) => {
  const {
    paymentAmount,
    setPaymentAmount,
    paymentMethod,
    setPaymentMethod,
    paymentDate,
    setPaymentDate,
    checkNumber,
    setCheckNumber,
    receiptNumber,
    setReceiptNumber,
    selectedAccountId,
    setSelectedAccountId,
    notes,
    setNotes,
  } = form;

  return (
    <Form>
      <Row>
        <Col md={6}>
          <Form.Group className="mb-3">
            <Form.Label>المبلغ *</Form.Label>
            <InputGroup>
              <Form.Control
                type="number"
                value={paymentAmount}
                onChange={(e) => setPaymentAmount(e.target.value)}
                step="0.001"
                min="0"
                required
              />
              <InputGroup.Text>د.ت</InputGroup.Text>
            </InputGroup>
          </Form.Group>
        </Col>
        <Col md={6}>
          <Form.Group className="mb-3">
            <Form.Label>طريقة الدفع *</Form.Label>
            <Form.Select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              required
            >
              <option value="CASH">نقدي</option>
              <option value="CHECK">شيك</option>
              <option value="TRANSFER">تحويل بنكي</option>
            </Form.Select>
          </Form.Group>
        </Col>
      </Row>
      <Row>
        <Col md={6}>
          <Form.Group className="mb-3" controlId="fee-payment-date">
            <Form.Label>تاريخ الدفع *</Form.Label>
            <Form.Control
              type="date"
              value={paymentDate}
              max={toLocalISODate(new Date())}
              onChange={(e) => setPaymentDate(e.target.value)}
              required
            />
            <Form.Text className="text-muted">اليوم الذي قُبض فيه المبلغ (تاريخ الوصل)</Form.Text>
          </Form.Group>
        </Col>
      </Row>
      {paymentMethod === 'CHECK' && (
        <Row>
          <Col md={6}>
            <Form.Group className="mb-3">
              <Form.Label>رقم الشيك *</Form.Label>
              <Form.Control
                type="text"
                value={checkNumber}
                onChange={(e) => setCheckNumber(e.target.value)}
                placeholder="أدخل رقم الشيك"
                required
              />
            </Form.Group>
          </Col>
        </Row>
      )}

      <Row>
        <Col md={6}>
          <Form.Group className="mb-3">
            <Form.Label>رقم الوصل *</Form.Label>
            <Form.Control
              type="text"
              value={receiptNumber}
              onChange={(e) => setReceiptNumber(e.target.value)}
              placeholder="أدخل رقم الوصل"
              required
            />
            <Form.Text className="text-muted">
              يجب أن يكون رقم الوصل فريداً عبر جميع عمليات الدفع
            </Form.Text>
          </Form.Group>
        </Col>
        <Col md={6}>
          <Form.Group className="mb-3">
            <Form.Label>الحساب المالي (الخزينة)</Form.Label>
            <Form.Select
              value={selectedAccountId}
              onChange={(e) => setSelectedAccountId(e.target.value)}
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                </option>
              ))}
            </Form.Select>
          </Form.Group>
        </Col>
      </Row>

      <Form.Group className="mb-3">
        <Form.Label>ملاحظات</Form.Label>
        <Form.Control
          as="textarea"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="أضف ملاحظات إضافية (اختياري)"
        />
      </Form.Group>
    </Form>
  );
};

export default FeePaymentForm;
