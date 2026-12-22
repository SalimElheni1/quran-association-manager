import React from 'react';
import { Col, Form, Row } from 'react-bootstrap';

/** The item of a new in-kind donation: name, category, quantity, value and condition. */
const InKindFields = ({ formData, handleChange, categories }) => (
  <>
    <Row>
      <Form.Group as={Col} md="6" className="mb-3">
        <Form.Label>
          اسم الصنف <span className="text-danger">*</span>
        </Form.Label>
        <Form.Control
          type="text"
          name="item_name"
          value={formData.item_name || ''}
          onChange={handleChange}
          placeholder="مثال: كتب، أثاث، أجهزة..."
          required
        />
      </Form.Group>
      <Form.Group as={Col} md="6" className="mb-3">
        <Form.Label>
          فئة الصنف <span className="text-danger">*</span>
        </Form.Label>
        <Form.Select
          name="item_category"
          value={formData.item_category || ''}
          onChange={handleChange}
          required
        >
          <option value="">اختر الفئة</option>
          {categories.map((cat) => (
            <option key={cat.id} value={cat.name}>
              {cat.name}
            </option>
          ))}
        </Form.Select>
      </Form.Group>
    </Row>
    <Row>
      <Form.Group as={Col} md="4" className="mb-3">
        <Form.Label>
          الكمية <span className="text-danger">*</span>
        </Form.Label>
        <Form.Control
          type="number"
          name="quantity"
          value={formData.quantity || 1}
          onChange={handleChange}
          min="1"
          required
        />
      </Form.Group>
      <Form.Group as={Col} md="4" className="mb-3">
        <Form.Label>قيمة الوحدة (تقديري)</Form.Label>
        <Form.Control
          type="number"
          step="0.001"
          name="unit_value"
          value={formData.unit_value || 0}
          onChange={handleChange}
        />
      </Form.Group>
      <Form.Group as={Col} md="4" className="mb-3">
        <Form.Label>الحالة</Form.Label>
        <Form.Select
          name="condition_status"
          value={formData.condition_status || 'New'}
          onChange={handleChange}
        >
          <option value="New">جديد</option>
          <option value="Good">جيد</option>
          <option value="Fair">مقبول</option>
          <option value="Poor">رديء</option>
        </Form.Select>
      </Form.Group>
    </Row>
  </>
);

export default InKindFields;
