import React from 'react';
import { Badge, Button, Table } from 'react-bootstrap';
import EyeIcon from '@renderer/components/icons/EyeIcon';
import { formatTND } from '@renderer/utils/money';
import { isPaymentDisabled } from './feeStatus';
import FeeStatusBadge from './FeeStatusBadge';

/** One page of the fees list. */
const StudentFeesTable = ({ students, onShowCharges, onPay }) => (
  <Table responsive striped hover>
    <thead>
      <tr>
        <th>الاسم</th>
        <th>إجمالي المستحق</th>
        <th>إجمالي المدفوع</th>
        <th>المبلغ المتبقي</th>
        <th>الحالة</th>
        <th>الإجراءات</th>
      </tr>
    </thead>
    <tbody>
      {students.map((student) => (
        <tr key={student.id}>
          <td>
            {student.name}
            {student.previousYearsBalance > 0 && (
              <Badge
                bg="light"
                text="danger"
                className="ms-2 border border-danger"
                title="مبالغ غير مسددة من سنوات دراسية سابقة، غير محتسبة في هذه السنة"
              >
                متخلدات سابقة: {formatTND(student.previousYearsBalance)} د.ت
              </Badge>
            )}
            {student.needsFeeGroupChoice && (
              <Badge
                bg="warning"
                text="dark"
                className="ms-2"
                title="الطالب في فصول من فئات عمرية برسوم مختلفة؛ تطبق الرسوم الأعلى حتى يتم الاختيار من التفاصيل"
              >
                اختر فئة الرسوم
              </Badge>
            )}
          </td>
          <td>{formatTND(student.totalDue)} د.ت</td>
          <td>{formatTND(student.totalPaid)} د.ت</td>
          <td>
            {student.balance >= 0 ? (
              <span className="text-danger fw-bold">{formatTND(student.balance)} د.ت</span>
            ) : (
              <span className="text-success fw-bold">
                +{formatTND(Math.abs(student.balance))} د.ت
              </span>
            )}
          </td>
          <td>
            <FeeStatusBadge student={student} />
          </td>
          <td>
            <Button
              size="sm"
              variant="info"
              className="me-2"
              onClick={() => onShowCharges(student)}
              title="عرض التفاصيل"
            >
              <EyeIcon width={16} height={16} />
            </Button>
            <Button
              size="sm"
              variant="success"
              disabled={isPaymentDisabled(student)}
              onClick={() => onPay(student)}
            >
              تسجيل دفعة
            </Button>
          </td>
        </tr>
      ))}
    </tbody>
  </Table>
);

export default StudentFeesTable;
