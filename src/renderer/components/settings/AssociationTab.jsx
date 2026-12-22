import React from 'react';
import { Col, Form, Row } from 'react-bootstrap';

const NameField = ({ label, name, settings, onChange }) => (
  <Form.Group className="mb-3">
    <Form.Label>{label}</Form.Label>
    <Form.Control type="text" name={name} value={settings[name] || ''} onChange={onChange} />
  </Form.Group>
);

/** The names printed on reports and receipts. */
const AssociationTab = (props) => (
  <Row>
    <Col md={6}>
      <NameField label="اسم الجمعية الوطنية" name="national_association_name" {...props} />
      <NameField label="اسم الفرع الجهوي" name="regional_association_name" {...props} />
    </Col>
    <Col md={6}>
      <NameField label="اسم الفرع المحلي" name="local_branch_name" {...props} />
      <NameField label="اسم الرئيس الكامل" name="president_full_name" {...props} />
    </Col>
  </Row>
);

export default AssociationTab;
