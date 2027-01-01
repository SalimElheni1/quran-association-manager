import React, { useState } from 'react';
import { Badge, Button, Col, Modal, Row } from 'react-bootstrap';
import ConfirmationModal from '@renderer/components/common/ConfirmationModal';
import VoucherPrintModal from '@renderer/components/financial/VoucherPrintModal';
import { formatTND } from '@renderer/utils/money';
import FeePaymentForm from './FeePaymentForm';
import FeePaymentHistory from './FeePaymentHistory';
import SponsoredStudentAlert from './SponsoredStudentAlert';

/** What the printed receipt of a fee payment shows (see VoucherPrintModal). */
const receiptOf = (payment, student) => ({
  type: 'INCOME',
  voucher_number: payment.receipt_number,
  transaction_date: payment.payment_date,
  category: 'رسوم الطلاب',
  amount: payment.amount,
  payment_method: payment.payment_method,
  check_number: payment.check_number,
  related_person_name: student?.name,
  description: payment.notes || 'رسوم دراسية',
});

/**
 * Records a payment for a student and shows the ones already made. `payment` is what
 * useFeePayment returns.
 */
const FeePaymentModal = ({ payment, academicYear }) => {
  const [printReceipt, setPrintReceipt] = useState(null);
  const { student, balance, year, form, action } = payment;

  return (
    <>
      <Modal show={payment.show} onHide={payment.close} size="lg">
        <Modal.Header closeButton>
          <Modal.Title>تسجيل دفعة جديدة</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {student && (
            <div className="mb-4 p-3 bg-light rounded">
              <Row>
                <Col md={6}>
                  <p className="mb-1">
                    <strong>الطالب:</strong> {student.name}
                  </p>
                </Col>
                <Col md={6}>
                  <p className="mb-1">
                    <strong>{balance >= 0 ? 'المبلغ المستحق:' : 'رصيد متاح:'}</strong>{' '}
                    <span className={balance >= 0 ? 'text-danger fw-bold' : 'text-success fw-bold'}>
                      {formatTND(Math.abs(balance || 0))} د.ت
                    </span>
                  </p>
                </Col>
                <Col md={6}>
                  <p className="mb-1">
                    <strong>السنة الدراسية:</strong> {year}
                    {year !== academicYear && (
                      <Badge bg="warning" text="dark" className="ms-2">
                        تسديد متخلدات
                      </Badge>
                    )}
                  </p>
                </Col>
              </Row>
            </div>
          )}

          <SponsoredStudentAlert student={student} className="mb-4" />

          <FeePaymentForm form={form} accounts={payment.accounts} />

          <hr />
          <FeePaymentHistory
            payments={payment.history}
            onRefund={payment.askToRefund}
            onVoid={payment.askToVoid}
            onPrint={(made) => setPrintReceipt(receiptOf(made, student))}
          />
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={payment.close}>
            إلغاء
          </Button>
          <Button
            variant="primary"
            onClick={payment.record}
            disabled={
              payment.isSaving ||
              !form.paymentAmount ||
              Number.parseFloat(form.paymentAmount) <= 0 ||
              !form.receiptNumber
            }
          >
            {payment.isSaving ? 'جارٍ التسجيل…' : 'تسجيل الدفعة'}
          </Button>
        </Modal.Footer>
      </Modal>

      <ConfirmationModal
        show={!!action}
        handleClose={payment.cancelAction}
        handleConfirm={payment.confirmAction}
        title={action?.kind === 'refund' ? 'تأكيد استرجاع الدفعة' : 'تأكيد إلغاء الدفعة'}
        body={
          action ? (
            <>
              <p className="mb-2">
                {action.kind === 'refund'
                  ? 'هل أنت متأكد من استرجاع هذه الدفعة؟ سيتم عكس الأرصدة والرسوم وتسجيل حركة استرجاع.'
                  : 'هل أنت متأكد من إلغاء هذه الدفعة؟ سيتم عكس كل الأرصدة والرسوم، وتبقى الدفعة في السجل مع علامة «ملغاة».'}
              </p>
              <p className="mb-0">
                <strong>رقم الوصل:</strong> {action.payment.receipt_number || '-'}{' '}
                <span className="mx-2">|</span>
                <strong>المبلغ:</strong> {formatTND(action.payment.amount)} د.ت
              </p>
            </>
          ) : null
        }
        confirmVariant={action?.kind === 'refund' ? 'warning' : 'danger'}
        confirmText={action?.kind === 'refund' ? 'نعم، استرجاع' : 'نعم، إلغاء'}
      />

      <VoucherPrintModal
        show={!!printReceipt}
        transaction={printReceipt}
        onHide={() => setPrintReceipt(null)}
      />
    </>
  );
};

export default FeePaymentModal;
