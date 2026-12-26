import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import TransactionModal from '@renderer/components/financial/TransactionModal';
import TransactionTable from '@renderer/components/financial/TransactionTable';
import VoucherPrintModal from '@renderer/components/financial/VoucherPrintModal';

// The shared setup mocks react-bootstrap without Modal: use the real components.
jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));

const field = (name) => document.querySelector(`[name="${name}"]`);

describe('TransactionModal: in-kind donations', () => {
  beforeEach(() => {
    window.electronAPI.getCategories = jest.fn().mockResolvedValue([]);
    window.electronAPI.getInKindCategories = jest.fn().mockResolvedValue([{ id: 1, name: 'كتب' }]);
  });

  it('records a new donation as goods: its value is the amount and it has no payment method', async () => {
    const onSave = jest.fn().mockResolvedValue();
    render(
      <TransactionModal
        show
        type="INCOME"
        transaction={null}
        onHide={() => {}}
        onSave={onSave}
        defaultCategory="التبرعات العينية"
      />,
    );
    fireEvent.change(field('item_name'), { target: { value: 'مصاحف' } });
    await screen.findByRole('option', { name: 'كتب' });
    fireEvent.change(field('item_category'), { target: { value: 'كتب' } });
    fireEvent.change(field('quantity'), { target: { value: '20' } });
    fireEvent.change(field('unit_value'), { target: { value: '30' } });

    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const [sent] = onSave.mock.calls[0];
    expect(sent).toMatchObject({ amount: 600, payment_method: null, check_number: null });
    expect(JSON.parse(sent.description)).toMatchObject({
      item_name: 'مصاحف',
      category: 'كتب',
      total_value: 600,
    });
  });

  it('shows the stored item details read-only when editing, and sends them back unchanged', async () => {
    const stored = {
      id: 7,
      type: 'INCOME',
      category: 'التبرعات العينية',
      amount: 360,
      payment_method: null,
      transaction_date: '2026-11-03',
      voucher_number: null,
      account_id: 1,
      related_person_name: 'فاعل خير',
      description: JSON.stringify({
        item_name: 'مصاحف',
        category: 'كتب',
        quantity: '12',
        unit_value: '30',
        condition: 'Good',
        total_value: 360,
      }),
    };
    const onSave = jest.fn().mockResolvedValue();
    render(
      <TransactionModal
        show
        type="INCOME"
        transaction={stored}
        onHide={() => {}}
        onSave={onSave}
        defaultCategory="التبرعات النقدية"
      />,
    );

    expect(field('item_name')).toHaveValue('مصاحف');
    expect(field('item_category')).toHaveValue('كتب');
    expect(field('quantity')).toHaveValue('12');
    expect(field('unit_value')).toHaveValue('30');
    expect(field('condition_status')).toHaveValue('جيد');
    expect(field('amount')).toHaveValue('360');
    ['item_name', 'item_category', 'quantity', 'unit_value', 'condition_status', 'amount'].forEach(
      (name) => expect(field(name)).toHaveAttribute('readonly'),
    );
    expect(screen.getByText(/تبويب «الجرد»/)).toBeInTheDocument();
    expect(field('payment_method')).toBeNull();

    fireEvent.change(field('related_person_name'), { target: { value: 'محمد' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التعديلات' }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const [sent, id] = onSave.mock.calls[0];
    expect(id).toBe(7);
    expect(sent).toMatchObject({
      type: 'INCOME',
      category: 'التبرعات العينية',
      amount: 360,
      description: stored.description,
      payment_method: null,
      related_person_name: 'محمد',
    });
  });
});

describe('an in-kind donation in the income list and on its receipt', () => {
  const donation = {
    id: 9,
    type: 'INCOME',
    category: 'التبرعات العينية',
    listed_category: 'عيني',
    income_type: null,
    amount: 600,
    payment_method: null,
    transaction_date: '2026-10-05',
    voucher_number: null,
  };

  it('is «عيني» in the list, without a type or a payment method', () => {
    render(<TransactionTable transactions={[donation]} loading={false} />);

    const cellUnder = (header) => {
      const headers = screen.getAllByRole('columnheader').map((cell) => cell.textContent);
      return screen.getAllByRole('cell')[headers.indexOf(header)];
    };
    expect(cellUnder('الفئة')).toHaveTextContent(/^عيني$/);
    expect(cellUnder('نوع المدخول')).toHaveTextContent(/^-$/);
    expect(cellUnder('طريقة الدفع')).toHaveTextContent(/^-$/);
  });

  it('prints «عيني» as its category and «تبرع عيني» as its payment method', () => {
    render(<VoucherPrintModal show transaction={donation} onHide={() => {}} />);

    expect(screen.getByText('الفئة:').nextSibling).toHaveTextContent(/^عيني$/);
    expect(screen.queryByText('نوع المدخول:')).toBeNull();
    expect(screen.getByText('طريقة الدفع:').nextSibling).toHaveTextContent('تبرع عيني');
  });

  it('prints the donated item in words, not the details stored as JSON', () => {
    const description = JSON.stringify({
      item_name: 'مصاحف',
      category: 'كتب',
      quantity: '20',
      unit_value: '30',
      condition: 'New',
      total_value: 600,
    });
    render(<VoucherPrintModal show transaction={{ ...donation, description }} onHide={() => {}} />);

    const statement = screen.getByText('البيان:').nextSibling;
    const unitValue = new Intl.NumberFormat('ar-TN', {
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }).format(30);
    expect(statement).toHaveTextContent(`مصاحف (كتب): 20 × ${unitValue} د.ت، الحالة: جديد`);
    expect(statement.textContent).not.toContain('{');
  });

  it('prints a plain-text description of an in-kind donation as it is', () => {
    render(
      <VoucherPrintModal
        show
        transaction={{ ...donation, description: 'كتب مستعملة' }}
        onHide={() => {}}
      />,
    );

    expect(screen.getByText('البيان:').nextSibling).toHaveTextContent('كتب مستعملة');
  });
});
