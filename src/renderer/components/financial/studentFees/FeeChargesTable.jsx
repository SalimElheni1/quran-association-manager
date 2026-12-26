import React from 'react';
import { Alert, Badge, Table } from 'react-bootstrap';
import { formatTND } from '@renderer/utils/money';

/** A student's charges of the year with their totals (`summary`: student-fees:getBalanceSummary). */
const FeeChargesTable = ({ summary }) => {
  if (!summary.charges || summary.charges.length === 0) {
    return <Alert variant="info">لا توجد رسوم لهذا الطالب.</Alert>;
  }
  return (
    <div style={{ maxHeight: '400px', overflowY: 'auto' }}>
      <Table striped bordered hover>
        <thead style={{ position: 'sticky', top: 0, backgroundColor: 'white', zIndex: 1 }}>
          <tr>
            <th>النوع</th>
            <th>الوصف</th>
            <th>المبلغ</th>
            <th>المدفوع</th>
            <th>المتبقي</th>
            <th>الحالة</th>
          </tr>
        </thead>
        <tbody>
          {summary.charges
            .filter((charge) => charge.fee_type !== 'CREDIT')
            .map((charge) => {
              const remaining = charge.amount - charge.amount_paid;
              const statusVariant =
                charge.status === 'PAID'
                  ? 'success'
                  : charge.status === 'PARTIALLY_PAID'
                    ? 'warning'
                    : 'danger';
              const statusLabel =
                charge.status === 'PAID'
                  ? 'مدفوع'
                  : charge.status === 'PARTIALLY_PAID'
                    ? 'جزئياً'
                    : 'غير مدفوع';
              return (
                <tr key={charge.id}>
                  <td>{charge.fee_type === 'MONTHLY' ? 'شهري' : 'سنوي'}</td>
                  <td>{charge.description}</td>
                  <td>{formatTND(charge.amount)} د.ت</td>
                  <td>{formatTND(charge.amount_paid)} د.ت</td>
                  <td className={remaining > 0 ? 'text-danger fw-bold' : 'text-success'}>
                    {remaining > 0 ? `${formatTND(remaining)} د.ت` : '-'}
                  </td>
                  <td>
                    <Badge bg={statusVariant}>{statusLabel}</Badge>
                  </td>
                </tr>
              );
            })}
        </tbody>
        <tfoot>
          <tr className="table-secondary" style={{ position: 'sticky', bottom: 0, zIndex: 1 }}>
            <td colSpan="2" className="text-end fw-bold">
              المجموع:
            </td>
            <td className="fw-bold">{formatTND(summary.totalDue)} د.ت</td>
            <td className="fw-bold">{formatTND(summary.totalPaid)} د.ت</td>
            <td className={`fw-bold ${summary.balance >= 0 ? 'text-danger' : 'text-success'}`}>
              {formatTND(summary.balance)} د.ت
            </td>
            <td></td>
          </tr>
        </tfoot>
      </Table>
    </div>
  );
};

export default FeeChargesTable;
