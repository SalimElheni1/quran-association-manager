import React from 'react';
import { render, screen, within } from '@testing-library/react';
import TransactionTable from '@renderer/components/financial/TransactionTable';
import TransactionFilters from '@renderer/components/financial/TransactionFilters';
import VoucherPrintModal from '@renderer/components/financial/VoucherPrintModal';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));

// Rows as transactions:get returns them.
const fee = {
  id: 1,
  type: 'INCOME',
  category: 'رسوم الطلاب',
  receipt_type: 'fee_payment',
  income_type: 'رسوم الطلاب',
  amount: 50,
  payment_method: 'CASH',
  voucher_number: 'FEE-1',
  transaction_date: '2026-10-05',
};
const rent = { ...fee, id: 2, type: 'EXPENSE', category: 'كراء وفواتير', income_type: null };

const show = (transaction, page = 1) =>
  render(
    <TransactionTable
      transactions={[transaction]}
      pagination={{ page, limit: 25, total: 60, totalPages: 3 }}
      onPageChange={jest.fn()}
    />,
  );
const amountCell = () => screen.getByText(/د\.ت/);

it('shows an income in green, with its type in Arabic', () => {
  show(fee);
  expect(screen.getByRole('columnheader', { name: 'نوع المدخول' })).toBeInTheDocument();
  expect(screen.getAllByRole('cell', { name: 'رسوم الطلاب' })).toHaveLength(2);
  expect(screen.queryByText('fee_payment')).toBeNull();
  expect(amountCell()).toHaveClass('text-success');
});

it('shows an expense in red, without an income type column', () => {
  show(rent);
  expect(screen.queryByRole('columnheader', { name: 'نوع المدخول' })).toBeNull();
  expect(screen.getAllByRole('cell')).toHaveLength(screen.getAllByRole('columnheader').length);
  expect(amountCell()).toHaveClass('text-danger');
});

it('numbers the rows on from the previous page', () => {
  show(fee, 3);
  expect(screen.getByRole('cell', { name: '51' })).toBeInTheDocument();
});

it('offers the fee refunds in the expenses filter, and the income types in the income one', async () => {
  window.electronAPI.getCategories = jest.fn().mockResolvedValue([{ id: 1, name: 'نفقات متنوعة' }]);
  const optionsOf = (name) =>
    within(screen.getByRole('combobox', { name }))
      .getAllByRole('option')
      .map((option) => option.textContent);

  const { unmount } = render(
    <TransactionFilters type="EXPENSE" filters={{}} onChange={jest.fn()} />,
  );
  await screen.findByRole('option', { name: 'نفقات متنوعة' });
  expect(optionsOf('الفئة')).toEqual(['كل الفئات', 'نفقات متنوعة', 'استرجاع رسوم']);
  unmount();

  render(<TransactionFilters type="INCOME" filters={{}} onChange={jest.fn()} />);
  expect(optionsOf('نوع المدخول')).toEqual(
    expect.arrayContaining(['نوع المدخول (الكل)', 'رسوم الطلاب', 'ترسيم شهري', 'تبرع عيني']),
  );
});

it('prints an income from the table as a receipt, named by its type', () => {
  const registration = {
    ...fee,
    category: 'التبرعات النقدية',
    receipt_type: 'ترسيم شهري',
    income_type: 'ترسيم شهري',
  };
  render(<VoucherPrintModal show transaction={registration} onHide={jest.fn()} />);
  expect(document.querySelector('.modal-title')).toHaveTextContent('وصل استلام');
  expect(screen.getByText('الفئة:').nextSibling).toHaveTextContent('ترسيم شهري');
});
