import {
  filterStudents,
  getStudentPaymentStatus,
  isPaymentDisabled,
} from '@renderer/components/financial/studentFees/feeStatus';

const student = (name, balance, totalPaid, totalDue, extra) => ({
  name,
  balance,
  totalPaid,
  totalDue,
  fee_category: 'CAN_PAY',
  previousYearsBalance: 0,
  ...extra,
});

const paid = student('Ali', 0, 30, 30);
const partial = student('أحمد', 10, 20, 30, { previousYearsBalance: 5 });
const unpaid = student('أحلام', 30, 0, 30, { needsFeeGroupChoice: true });
const exempt = student('سارة', 30, 0, 30, { fee_category: 'EXEMPT' });
const all = [paid, partial, unpaid, exempt];

it('tells how a student stands', () => {
  expect(all.map(getStudentPaymentStatus)).toEqual(['PAID', 'PARTIAL', 'UNPAID', 'EXEMPT']);
  expect(getStudentPaymentStatus(student('رصيد', -5, 35, 30))).toBe('PAID');
  expect(all.map(isPaymentDisabled)).toEqual([false, false, false, true]);
});

it.each([
  ['', 'ALL', all],
  ['ali', 'ALL', [paid]],
  ['أح', 'ALL', [partial, unpaid]],
  ['أح', 'UNPAID', [unpaid]],
  [' احمد ', 'ALL', [partial]],
  ['ساره', 'ALL', [exempt]],
  ['', 'EXEMPT', [exempt]],
  ['', 'ARREARS', [partial]],
  ['', 'FEE_GROUP', [unpaid]],
])('search «%s» with filter %s', (searchTerm, paymentStatusFilter, expected) => {
  expect(filterStudents(all, { searchTerm, paymentStatusFilter })).toEqual(expected);
});
