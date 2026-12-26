import React from 'react';
import { Badge } from 'react-bootstrap';
import { getStudentPaymentStatus } from './feeStatus';

const FeeStatusBadge = ({ student }) => {
  const status = getStudentPaymentStatus(student);
  const hasCredit = student.totalCredit > 0;

  switch (status) {
    case 'PAID':
      return <Badge bg="success">مدفوع {hasCredit && '+ رصيد'}</Badge>;
    case 'PARTIAL':
      return <Badge bg="warning">جزئياً مدفوع</Badge>;
    case 'UNPAID':
      return <Badge bg="danger">غير مدفوع</Badge>;
    case 'EXEMPT':
      return <Badge bg="secondary">معفى</Badge>;
    default:
      return <Badge bg="secondary">غير محدد</Badge>;
  }
};

export default FeeStatusBadge;
