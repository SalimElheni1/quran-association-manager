import React, { useState } from 'react';
import { Badge, Button, Table } from 'react-bootstrap';
import ShowDeletedSwitch from '@renderer/components/common/ShowDeletedSwitch';
import PrintIcon from '@renderer/components/icons/PrintIcon';
import { formatTND } from '@renderer/utils/money';

const PAYMENT_METHOD_LABELS = { CASH: 'نقدي', CHECK: 'شيك', TRANSFER: 'تحويل بنكي' };

/**
 * A student's payments of the year, each with its refund, receipt and void buttons. The voided
 * ones are listed on their own, behind the switch, as on the income and expense lists.
 */
const FeePaymentHistory = ({ payments, onRefund, onPrint, onVoid }) => {
  const [showVoided, setShowVoided] = useState(false);
  const shown = payments.filter((payment) => !!payment.voided_at === showVoided);

  return (
    <>
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h6 className="mb-0">سجل الدفعات السابقة</h6>
        <ShowDeletedSwitch
          id="fee-history-show-voided"
          label="عرض الملغاة"
          checked={showVoided}
          onChange={setShowVoided}
        />
      </div>
      {shown.length === 0 ? (
        <p className="text-muted">
          {showVoided ? 'لا توجد دفعات ملغاة لهذا الطالب.' : 'لا توجد دفعات مسجلة لهذا الطالب.'}
        </p>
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
            {shown.map((payment) => (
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
};

export default FeePaymentHistory;
