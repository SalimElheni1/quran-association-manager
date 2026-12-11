import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import TransactionModal from '@renderer/components/financial/TransactionModal';
import VoucherPrintModal from '@renderer/components/financial/VoucherPrintModal';

// The shared setup mocks react-bootstrap without Modal: use the real components.
jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));

const field = (name) => document.querySelector(`[name="${name}"]`);
const CASH_LIMIT = /المبالغ التي تتجاوز 500 دينار/;

describe('TransactionModal: editing a cash transaction recorded over 500', () => {
  // A fee payment the student fees tab recorded in cash (it has no 500 limit).
  const stored = {
    id: 4,
    type: 'مدخول', // as transactions:get translates it
    category: 'رسوم الطلاب',
    amount: 600,
    payment_method: 'CASH',
    transaction_date: '2026-10-05',
    voucher_number: 'R-100',
    account_id: 1,
    description: 'رسوم',
    receipt_type: 'fee_payment',
  };

  // As the income page opens it, once its category lists have loaded.
  const renderEdit = async () => {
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
    await act(async () => {});
    return onSave;
  };

  beforeEach(() => {
    window.electronAPI.getCategories = jest.fn().mockResolvedValue([]);
    window.electronAPI.getInKindCategories = jest.fn().mockResolvedValue([]);
  });

  it('saves a correction that keeps the amount and the method', async () => {
    const onSave = await renderEdit();
    expect(screen.queryByText(CASH_LIMIT)).toBeNull();

    fireEvent.change(field('description'), { target: { value: 'رسوم السنة' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التعديلات' }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0]).toMatchObject({
      amount: 600,
      payment_method: 'CASH',
      description: 'رسوم السنة',
    });
  });

  it('still refuses a new cash amount over 500', async () => {
    const onSave = await renderEdit();

    fireEvent.change(field('amount'), { target: { value: '700' } });

    expect(screen.getByText(CASH_LIMIT)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'حفظ التعديلات' })).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("a receipt with the donor's ID card number", () => {
  const donation = {
    id: 3,
    type: 'INCOME',
    category: 'التبرعات النقدية',
    amount: 50,
    payment_method: 'CASH',
    transaction_date: '2026-10-05',
    voucher_number: 'V-1',
    related_person_name: 'فاعل خير',
  };

  it('prints the number under the donor', () => {
    render(
      <VoucherPrintModal
        show
        transaction={{ ...donation, donor_cin: '01234567' }}
        onHide={() => {}}
      />,
    );

    expect(screen.getByText('رقم بطاقة التعريف:').nextSibling).toHaveTextContent('01234567');
  });

  it('prints no number row when none was recorded', () => {
    render(<VoucherPrintModal show transaction={donation} onHide={() => {}} />);

    expect(screen.queryByText('رقم بطاقة التعريف:')).toBeNull();
  });
});
