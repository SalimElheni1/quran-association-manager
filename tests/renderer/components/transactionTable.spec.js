import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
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

describe('the filters', () => {
  // As transactions:get gives them; «زكاة» came with an old Excel import.
  const incomeKinds = [
    { category: 'رسوم الطلاب', incomeTypes: ['رسوم الطلاب'] },
    { category: 'التبرعات النقدية', incomeTypes: ['تبرع', 'ترسيم شهري', 'زكاة'] },
    { category: 'مداخيل أخرى', incomeTypes: ['مداخيل أخرى', 'زكاة'] },
  ];
  const select = (name) => screen.getByRole('combobox', { name });
  const optionsOf = (name) =>
    within(select(name))
      .getAllByRole('option')
      .map((option) => option.textContent);

  // The page keeps the filters: this one does too, and tells the last ones.
  const lastFilters = jest.fn();
  function Page({ type, kinds, start = {} }) {
    const [filters, setFilters] = React.useState({ type, page: 3, ...start });
    lastFilters(filters);
    return <TransactionFilters type={type} kinds={kinds} filters={filters} onChange={setFilters} />;
  }

  it('offers the category and the type of an income, as the table has both columns', () => {
    render(<Page type="INCOME" kinds={incomeKinds} />);
    expect(optionsOf('الفئة')).toEqual([
      'الفئة (الكل)',
      'رسوم الطلاب',
      'التبرعات النقدية',
      'مداخيل أخرى',
    ]);
    expect(optionsOf('نوع المدخول')).toEqual([
      'نوع المدخول (الكل)',
      'رسوم الطلاب',
      'تبرع',
      'ترسيم شهري',
      'زكاة',
      'مداخيل أخرى',
    ]);
  });

  it('offers the types of the chosen category, and forgets one it does not have', () => {
    render(<Page type="INCOME" kinds={incomeKinds} />);
    fireEvent.change(select('نوع المدخول'), { target: { value: 'زكاة' } });
    expect(lastFilters).toHaveBeenLastCalledWith(
      expect.objectContaining({ incomeType: 'زكاة', page: 1 }),
    );

    fireEvent.change(select('الفئة'), { target: { value: 'مداخيل أخرى' } });
    expect(lastFilters).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: 'مداخيل أخرى', incomeType: 'زكاة', page: 1 }),
    );
    expect(optionsOf('نوع المدخول')).toEqual(['نوع المدخول (الكل)', 'مداخيل أخرى', 'زكاة']);

    fireEvent.change(select('الفئة'), { target: { value: 'رسوم الطلاب' } });
    expect(lastFilters).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: 'رسوم الطلاب', incomeType: '' }),
    );
    expect(select('نوع المدخول')).toHaveValue('');
  });

  it('keeps showing a chosen type whose last income is gone', () => {
    const start = { category: 'التبرعات النقدية', incomeType: 'صدقة' };
    render(<Page type="INCOME" kinds={incomeKinds} start={start} />);
    expect(select('نوع المدخول')).toHaveValue('صدقة');
  });

  it('offers only the category of an expense', () => {
    const kinds = ['نفقات متنوعة', 'استرجاع رسوم'].map((category) => ({
      category,
      incomeTypes: [],
    }));
    render(<Page type="EXPENSE" kinds={kinds} />);
    expect(optionsOf('الفئة')).toEqual(['الفئة (الكل)', 'نفقات متنوعة', 'استرجاع رسوم']);
    expect(screen.queryByRole('combobox', { name: 'نوع المدخول' })).toBeNull();
  });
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
