import React from 'react';
import { render, screen } from '@testing-library/react';
import FeePaymentHistory from '@renderer/components/financial/studentFees/FeePaymentHistory';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));

test.each([
  ['CASH', 'نقدي'],
  ['CHECK', 'شيك'],
  ['TRANSFER', 'تحويل بنكي'],
])('a %s payment is shown in Arabic', (method, label) => {
  render(
    <FeePaymentHistory
      payments={[{ id: 1, payment_date: '2026-10-01', amount: 30, payment_method: method }]}
      onRefund={() => {}}
      onPrint={() => {}}
      onVoid={() => {}}
    />,
  );
  expect(screen.getByText(label)).toBeTruthy();
  expect(screen.queryByText(method)).toBeNull();
});
