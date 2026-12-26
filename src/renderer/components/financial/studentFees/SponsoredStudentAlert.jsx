import React from 'react';
import { Alert, Col, Row } from 'react-bootstrap';

/** Who sponsors the student; nothing for a student who has no sponsor. */
const SponsoredStudentAlert = ({ student, className }) => {
  if (student?.fee_category !== 'SPONSORED') return null;
  return (
    <Alert variant="info" className={className}>
      <h6 className="alert-heading">طالب مكفول</h6>
      <hr />
      <Row>
        <Col md={6}>
          <strong>اسم الكافل:</strong> {student.sponsor_name || 'غير محدد'}
        </Col>
        <Col md={6}>
          <strong>هاتف الكافل:</strong> {student.sponsor_phone || 'غير محدد'}
        </Col>
      </Row>
    </Alert>
  );
};

export default SponsoredStudentAlert;
