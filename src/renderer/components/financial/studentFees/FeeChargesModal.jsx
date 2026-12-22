import React from 'react';
import { Alert, Button, Col, Modal, Row } from 'react-bootstrap';
import { formatTND } from '@renderer/utils/money';
import { isPaymentDisabled } from './feeStatus';
import FeeChargesTable from './FeeChargesTable';
import FeeGroupChoice from './FeeGroupChoice';
import PreviousYearsArrears from './PreviousYearsArrears';
import SponsoredStudentAlert from './SponsoredStudentAlert';

/**
 * A student's fees in detail. `charges` is what useFeeCharges returns; `onPayArrears(student,
 * year)` opens the payment dialog for an earlier year.
 */
const FeeChargesModal = ({ charges, academicYear, onPayArrears }) => {
  const { student } = charges;
  const summary = student?.balanceSummary;

  return (
    <Modal show={charges.show} onHide={charges.close} size="lg">
      <Modal.Header closeButton>
        <Modal.Title>تفاصيل الرسوم</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {summary && (
          <>
            <div className="mb-4 p-3 bg-light rounded">
              <Row>
                <Col md={4}>
                  <p className="mb-1">
                    <strong>الطالب:</strong> {student.name}
                  </p>
                </Col>
                <Col md={4}>
                  <p className="mb-1">
                    <strong>
                      {summary.displayLabel} ({academicYear}):
                    </strong>{' '}
                    <span className={summary.displayClass}>
                      {formatTND(summary.displayAmount)} د.ت
                    </span>
                  </p>
                </Col>
                {/* Show credit info only if they have credit */}
                {summary.displayType === 'owed' && summary.totalCredit > 0 && (
                  <Col md={4}>
                    <p className="mb-1">
                      <strong>رصيد متاح:</strong>{' '}
                      <span className="text-success fw-bold">
                        {formatTND(summary.totalCredit)} د.ت
                      </span>
                    </p>
                  </Col>
                )}
              </Row>
            </div>

            <SponsoredStudentAlert student={student} className="mb-3" />

            <FeeGroupChoice charges={charges} />

            {/* Show credit alert for students with credit */}
            {summary.totalCredit > 0 && summary.displayType === 'owed' && (
              <Alert variant="info" className="mb-3">
                <strong>رصيد مدفوع مسبقاً:</strong> {formatTND(summary.totalCredit)} د.ت
                <br />
                <small>سيتم تطبيق هذا الرصيد تلقائياً على الرسوم القادمة</small>
              </Alert>
            )}

            <FeeChargesTable summary={summary} />

            <PreviousYearsArrears
              summary={summary}
              disabled={isPaymentDisabled(student)}
              onPay={(year) => {
                charges.close();
                onPayArrears(student, year);
              }}
            />
          </>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" onClick={charges.close}>
          إغلاق
        </Button>
      </Modal.Footer>
    </Modal>
  );
};

export default FeeChargesModal;
