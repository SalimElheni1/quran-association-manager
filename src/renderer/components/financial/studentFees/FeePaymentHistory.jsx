import React from 'react';
import { Badge, Button, Table } from 'react-bootstrap';
import PrintIcon from '@renderer/components/icons/PrintIcon';
import { formatTND } from '@renderer/utils/money';

const PAYMENT_METHOD_LABELS = { CASH: 'نقدي', CHECK: 'شيك', TRANSFER: 'تحويل بنكي' };

/** A student's payments of the year, each with its refund, receipt and void buttons. */
const FeePaymentHistory = ({ payments, onRefund, onPrint, onVoid }) => (
  <>
    <h6 className="mb-3">سجل الدفعات السابقة</h6>
    {payments.length === 0 ? (
      <p className="text-muted">لا توجد دفعات مسجلة لهذا الطالب.</p>
    ) : (
      <Table striped bordered hover responsive size="sm">
        <thead>
          <tr>
            <th>التاريخ</th>
            <th>المبلغ</th>
            <th>الطريقة</th>
            <th>رقم الوصل</th>
            <th>الحالة</th>
            <th>إجراءات</th>
          </tr>
        </thead>
        <tbody>
          {payments.map((payment) => (
            <tr key={payment.id}>
              <td>{payment.payment_date}</td>
              <td>{formatTND(payment.amount)} د.ت</td>
              <td>{PAYMENT_METHOD_LABELS[payment.payment_method] || '-'}</td>
              <td>{payment.receipt_number || '-'}</td>
              <td>
                {payment.voided_at ? (
                  <Badge bg="secondary">ملغاة</Badge>
                ) : payment.refunded ? (
                  <Badge bg="warning">مسترجع</Badge>
                ) : (
                  <Badge bg="success">مؤكدة</Badge>
                )}
              </td>
              <td>
                <Button
                  size="sm"
                  variant="warning"
                  className="me-1"
                  disabled={!!payment.refunded || !!payment.voided_at}
                  onClick={() => onRefund(payment)}
                  aria-label="استرجاع الدفعة"
                >
                  استرجاع
                </Button>
                <Button
                  size="sm"
                  variant="outline-primary"
                  className="me-1"
                  disabled={!!payment.voided_at}
                  onClick={() => onPrint(payment)}
                  aria-label="طباعة وصل الدفعة"
                  title="طباعة الوصل"
                >
                  <PrintIcon width={16} height={16} />
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={!!payment.refunded || !!payment.voided_at}
                  onClick={() => onVoid(payment)}
                  aria-label="إلغاء الدفعة"
                  title="إلغاء (تبقى في السجل)"
                >
                  إلغاء
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    )}
  </>
);

export default FeePaymentHistory;
