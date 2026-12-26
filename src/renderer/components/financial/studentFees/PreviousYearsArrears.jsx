import React from 'react';
import { Button, Card, Table } from 'react-bootstrap';
import { formatTND } from '@renderer/utils/money';

/** Earlier years' unpaid balances: shown apart, never counted in this year. */
const PreviousYearsArrears = ({ summary, disabled, onPay }) => {
  if (!(summary.previousYears?.length > 0)) return null;
  return (
    <div className="mt-4" data-section="previous-years-arrears">
      <h6 className="text-danger mb-1">
        متخلدات السنوات السابقة: {formatTND(summary.previousYearsBalance)} د.ت
      </h6>
      <small className="text-muted d-block mb-3">
        مبالغ غير مسددة من سنوات دراسية سابقة، لا تُحتسب ضمن رسوم السنة الحالية.
      </small>
      {summary.previousYears.map((year) => (
        <Card key={year.academicYear} className="mb-3 border-danger">
          <Card.Header className="d-flex justify-content-between align-items-center">
            <span>
              <strong>السنة الدراسية {year.academicYear}</strong> — المتبقي:{' '}
              <span className="text-danger fw-bold">{formatTND(year.balance)} د.ت</span>
            </span>
            <Button
              size="sm"
              variant="outline-danger"
              disabled={disabled}
              onClick={() => onPay(year)}
            >
              تسديد متخلدات {year.academicYear}
            </Button>
          </Card.Header>
          <Table size="sm" className="mb-0">
            <thead>
              <tr>
                <th>الوصف</th>
                <th>المبلغ</th>
                <th>المدفوع</th>
                <th>المتبقي</th>
              </tr>
            </thead>
            <tbody>
              {year.charges
                .filter(
                  (charge) => charge.fee_type !== 'CREDIT' && charge.amount > charge.amount_paid,
                )
                .map((charge) => (
                  <tr key={charge.id}>
                    <td>{charge.description}</td>
                    <td>{formatTND(charge.amount)} د.ت</td>
                    <td>{formatTND(charge.amount_paid)} د.ت</td>
                    <td className="text-danger fw-bold">
                      {formatTND(charge.amount - charge.amount_paid)} د.ت
                    </td>
                  </tr>
                ))}
            </tbody>
          </Table>
        </Card>
      ))}
    </div>
  );
};

export default PreviousYearsArrears;
