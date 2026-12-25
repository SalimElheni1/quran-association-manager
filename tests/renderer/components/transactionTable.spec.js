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
  listed_category: 'نقدي',
  income_type: 'رسوم الطلاب',
  amount: 50,
  payment_method: 'CASH',
  voucher_number: 'FEE-1',
  transaction_date: '2026-10-05',
};
const rent = {
  ...fee,
  id: 2,
  type: 'EXPENSE',
  category: 'كراء وفواتير',
  receipt_type: null,
  listed_category: 'كراء وفواتير',
  income_type: null,
};

const show = (transaction, page = 1) =>
  render(
    <TransactionTable
      transactions={[transaction]}
      pagination={{ page, limit: 25, total: 60, totalPages: 3 }}
      onPageChange={jest.fn()}
    />,
  );
const amountCell = () => screen.getByText(/د\.ت/);

it('shows an income in green, as money of its type in Arabic', () => {
  show(fee);
  expect(screen.getByRole('columnheader', { name: 'نوع المدخول' })).toBeInTheDocument();
  expect(screen.getByRole('cell', { name: 'نقدي' })).toBeInTheDocument();
  expect(screen.getByRole('cell', { name: 'رسوم الطلاب' })).toBeInTheDocument();
  expect(screen.queryByText('fee_payment')).toBeNull();
  expect(amountCell()).toHaveClass('text-success');
});

it('shows an expense in red, without an income type column', () => {
  show(rent);
  expect(screen.getByRole('cell', { name: 'كراء وفواتير' })).toBeInTheDocument();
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
    { category: 'نقدي', incomeTypes: ['تبرع', 'ترسيم شهري', 'رسوم الطلاب', 'زكاة'] },
    { category: 'عيني', incomeTypes: [] },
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
    expect(optionsOf('الفئة')).toEqual(['الفئة (الكل)', 'نقدي', 'عيني']);
    const types = ['نوع المدخول (الكل)', 'تبرع', 'ترسيم شهري', 'رسوم الطلاب', 'زكاة'];
    expect(optionsOf('نوع المدخول')).toEqual(types);

    fireEvent.change(select('الفئة'), { target: { value: 'نقدي' } });
    expect(optionsOf('نوع المدخول')).toEqual(types);
    expect(select('نوع المدخول')).toBeEnabled();
  });

  it('keeps the chosen type for money, and forgets it for goods, which have none', () => {
    render(<Page type="INCOME" kinds={incomeKinds} />);
    fireEvent.change(select('نوع المدخول'), { target: { value: 'زكاة' } });
    expect(lastFilters).toHaveBeenLastCalledWith(
      expect.objectContaining({ incomeType: 'زكاة', page: 1 }),
    );

    fireEvent.change(select('الفئة'), { target: { value: 'نقدي' } });
    expect(lastFilters).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: 'نقدي', incomeType: 'زكاة', page: 1 }),
    );

    fireEvent.change(select('الفئة'), { target: { value: 'عيني' } });
    expect(lastFilters).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: 'عيني', incomeType: '' }),
    );
    expect(select('نوع المدخول')).toHaveValue('');
    expect(select('نوع المدخول')).toBeDisabled();

    fireEvent.change(select('الفئة'), { target: { value: '' } });
    expect(select('نوع المدخول')).toBeEnabled();
  });

  it('can still choose a type while the list is loading for the first time', () => {
    render(<Page type="INCOME" kinds={[]} />);
    expect(select('نوع المدخول')).toBeEnabled();
  });

  it('keeps showing a chosen type whose last income is gone', () => {
    render(
      <Page type="INCOME" kinds={incomeKinds} start={{ category: 'نقدي', incomeType: 'صدقة' }} />,
    );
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

describe('the printed voucher', () => {
  const print = (transaction) =>
    render(<VoucherPrintModal show transaction={transaction} onHide={jest.fn()} />);
  const title = () => document.querySelector('.modal-title');

  it('is a receipt with the type of a money income', () => {
    const registration = {
      ...fee,
      category: 'التبرعات النقدية',
      receipt_type: 'ترسيم شهري',
      income_type: 'ترسيم شهري',
    };
    print(registration);
    expect(title()).toHaveTextContent('وصل استلام');
    expect(screen.getByText('نوع المدخول:').nextSibling).toHaveTextContent(/^ترسيم شهري$/);
    expect(screen.queryByText('الفئة:')).toBeNull();
  });

  it('is a payment order with the category of an expense', () => {
    print(rent);
    expect(title()).toHaveTextContent('إذن بالدفع');
    expect(screen.getByText('الفئة:').nextSibling).toHaveTextContent(/^كراء وفواتير$/);
    expect(screen.queryByText('نوع المدخول:')).toBeNull();
  });
});
