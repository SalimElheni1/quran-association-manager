import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import TransactionsPage from '@renderer/components/financial/TransactionsPage';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));
jest.mock('@renderer/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}));

// An in-memory stand-in for transactions:get (search, single date bounds, page/limit, voided).
let rows;
const fakeGet = jest.fn(async (f) => {
  let list = rows.filter(
    (t) => (f.showVoided ? t.voided_at : !t.voided_at) && (!f.type || t.type === f.type),
  );
  if (f.searchTerm) list = list.filter((t) => t.voucher_number.includes(f.searchTerm));
  if (f.startDate) list = list.filter((t) => t.transaction_date >= f.startDate);
  if (f.endDate) list = list.filter((t) => t.transaction_date <= f.endDate);
  const page = parseInt(f.page, 10) || 1;
  const limit = parseInt(f.limit, 10) || 25;
  return {
    transactions: list.slice((page - 1) * limit, page * limit),
    total: list.length,
    page,
    limit,
    totalPages: Math.ceil(list.length / limit),
  };
});

const make = (n) =>
  Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    type: 'INCOME',
    category: 'التبرعات النقدية',
    amount: 10,
    payment_method: 'CASH',
    transaction_date: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
    voucher_number: `V-${String(i + 1).padStart(3, '0')}`,
  }));

beforeEach(() => {
  Object.assign(window.electronAPI, {
    getTransactions: fakeGet,
    getCategories: jest.fn().mockResolvedValue([]),
    getInKindCategories: jest.fn().mockResolvedValue([]),
    onImportCompleted: jest.fn(() => () => {}),
    deleteTransaction: jest.fn(async (id) => {
      rows.find((t) => t.id === id).voided_at = '2026-12-10';
      return { id };
    }),
  });
});

it.each([
  ['INCOME', ['التاريخ', 'الوصف', 'المبلغ', 'الفئة', 'نوع المدخول', 'طريقة الدفع']],
  ['EXPENSE', ['التاريخ', 'الوصف', 'المبلغ', 'الفئة', 'طريقة الدفع']],
])('the export of %s offers the columns it has', async (type, columns) => {
  rows = [];
  render(<TransactionsPage type={type} />);
  await screen.findByText('لا توجد عمليات مالية');
  fireEvent.click(screen.getByRole('button', { name: 'تصدير البيانات' }));

  const boxes = within(await screen.findByRole('dialog')).getAllByRole('checkbox');
  expect(boxes.map((box) => box.labels[0].textContent)).toEqual(columns);
});

describe('TransactionsPage paging', () => {
  it('a filter changed on page 2 shows the first page of the results', async () => {
    rows = make(30);
    render(<TransactionsPage type="INCOME" />);
    await screen.findByText('V-001');
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    await screen.findByText('V-026');

    fireEvent.change(screen.getByPlaceholderText('البحث...'), { target: { value: 'V-003' } });

    expect(await screen.findByText('V-003')).toBeInTheDocument();
    expect(fakeGet).toHaveBeenLastCalledWith(
      expect.objectContaining({ searchTerm: 'V-003', page: 1 }),
    );
  });

  it('voiding the only row of the last page shows the page before it', async () => {
    rows = make(26);
    render(<TransactionsPage type="INCOME" />);
    await screen.findByText('V-001');
    fireEvent.click(screen.getByRole('button', { name: 'الأخير' }));
    const lastRow = (await screen.findByText('V-026')).closest('tr');

    fireEvent.click(within(lastRow).getByRole('button', { name: 'إلغاء العملية' }));
    fireEvent.click(await screen.findByRole('button', { name: 'نعم، إلغاء' }));

    expect(await screen.findByText('V-001')).toBeInTheDocument();
    expect(screen.queryByText('لا توجد عمليات مالية')).toBeNull();
  });

  it('a list that cannot be loaded says so instead of «no transactions»', async () => {
    rows = make(3);
    window.electronAPI.getTransactions = jest.fn().mockRejectedValue(new Error('boom'));
    render(<TransactionsPage type="INCOME" />);

    expect(await screen.findByText(/تعذر تحميل العمليات المالية/)).toBeInTheDocument();
    expect(screen.queryByText('لا توجد عمليات مالية')).toBeNull();
  });
});
