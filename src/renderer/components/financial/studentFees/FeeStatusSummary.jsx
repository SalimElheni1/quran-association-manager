import React from 'react';
import { Row } from 'react-bootstrap';
import SummaryCard from '@renderer/components/financial/SummaryCard';
import { getStudentPaymentStatus } from './feeStatus';

/** How many students paid, paid in part, did not pay or are exempt. */
const FeeStatusSummary = ({ students }) => (
  <Row className="mb-4">
    <SummaryCard
      title="عدد الطلاب المسددين"
      value={students.filter((s) => getStudentPaymentStatus(s) === 'PAID').length}
      variant="success"
      suffix=""
    />
    <SummaryCard
      title="الطلاب الذين دفعوا جزئياً"
      value={students.filter((s) => getStudentPaymentStatus(s) === 'PARTIAL').length}
      variant="warning"
      suffix=""
    />
    <SummaryCard
      title="الطلاب غير المسددين"
      value={students.filter((s) => getStudentPaymentStatus(s) === 'UNPAID').length}
      variant="danger"
      suffix=""
    />
    <SummaryCard
      title="الطلاب المعفيين"
      value={students.filter((s) => getStudentPaymentStatus(s) === 'EXEMPT').length}
      variant="secondary"
      suffix=""
    />
  </Row>
);

export default FeeStatusSummary;
