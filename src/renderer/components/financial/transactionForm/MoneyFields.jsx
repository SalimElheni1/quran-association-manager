import React from 'react';
import { Col, Form, Row } from 'react-bootstrap';

/** Amount, payment method and check number of a transaction made of money. */
const MoneyFields = ({ formData, handleChange, amountWarning }) => (
  <>
    <Row>
      <Form.Group as={Col} md="6" className="mb-3">
        <Form.Label>
          المبلغ (دينار) <span className="text-danger">*</span>
        </Form.Label>
        <Form.Control
          type="number"
          step="0.001"
          name="amount"
          value={formData.amount || ''}
          onChange={handleChange}
          required
        />
        {amountWarning && <Form.Text className="text-warning">{amountWarning}</Form.Text>}
      </Form.Group>

      <Form.Group as={Col} md="6" className="mb-3">
        <Form.Label>
          طريقة الدفع <span className="text-danger">*</span>
        </Form.Label>
        <Form.Select
          name="payment_method"
          value={formData.payment_method || 'CASH'}
          onChange={handleChange}
          required
        >
          <option value="CASH">نقدا</option>
          <option value="CHECK">شيك</option>
          <option value="TRANSFER">تحويل بنكي</option>
        </Form.Select>
      </Form.Group>
    </Row>

    {formData.payment_method === 'CHECK' && (
      <Row>
        <Form.Group as={Col} className="mb-3">
          <Form.Label>
            رقم الشيك <span className="text-danger">*</span>
          </Form.Label>
          <Form.Control
            type="text"
            name="check_number"
            value={formData.check_number || ''}
            onChange={handleChange}
            required
          />
        </Form.Group>
      </Row>
    )}
  </>
);

export default MoneyFields;
