import React from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import TransactionModal from '@renderer/components/financial/TransactionModal';
import {
  breaksCashLimit,
  formTitle,
  toSavedTransaction,
} from '@renderer/components/financial/transactionForm/transactionForm';
import { IN_KIND_CATEGORY } from '@renderer/utils/inKindDonation';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));

describe('breaksCashLimit', () => {
  const cash = (amount, extra) => ({ amount, payment_method: 'CASH', category: 'أخرى', ...extra });

  it.each([
    ['500 in cash', cash('500'), undefined, false],
    ['one millime above', cash('500.001'), undefined, true],
    ['above by check', cash('600', { payment_method: 'CHECK' }), undefined, false],
    ['goods', cash('600', { category: IN_KIND_CATEGORY }), undefined, false],
    ['a stored amount kept', cash('600.000'), cash(600), false],
    ['a stored amount raised', cash('601'), cash(600), true],
    ['a stored check turned into cash', cash('600'), cash(600, { payment_method: 'CHECK' }), true],
    ['nothing typed', cash(''), undefined, false],
  ])('%s', (_label, formData, stored, expected) => {
    expect(breaksCashLimit(formData, stored)).toBe(expected);
  });
});

it('names the dialog after what is added or edited', () => {
  const title = (type, isEditMode, isInKindDonation) =>
    formTitle({ type, isEditMode, isInKindDonation });
  expect(title('INCOME', false, false)).toBe('إضافة مدخول');
  expect(title('INCOME', true, true)).toBe('تعديل تبرع عيني');
  expect(title('EXPENSE', false, false)).toBe('إضافة مصروف');
  expect(title('EXPENSE', true, false)).toBe('تعديل مصروف');
});

it('offers the income types, the monthly registration included, and saves the chosen one', async () => {
  window.electronAPI.getCategories = jest.fn().mockResolvedValue([]);
  window.electronAPI.getInKindCategories = jest.fn().mockResolvedValue([]);
  const onSave = jest.fn();
  render(
    <TransactionModal
      show
      type="INCOME"
      defaultCategory="التبرعات النقدية"
      onHide={jest.fn()}
      onSave={onSave}
    />,
  );
  const select = document.querySelector('[name=receipt_type]');
  expect([...select.options].map((option) => option.value).filter(Boolean)).toEqual([
    'تبرع',
    'انخراط',
    'ترسيم شهري',
    'نشاط',
  ]);

  fireEvent.change(select, { target: { value: 'ترسيم شهري' } });
  fireEvent.change(document.querySelector('[name=amount]'), { target: { value: '30' } });
  await act(async () => {
    fireEvent.submit(document.querySelector('form'));
  });
  expect(onSave.mock.calls[0][0]).toMatchObject({ receipt_type: 'ترسيم شهري', amount: '30' });
});

describe('the type of a saved income that is edited', () => {
  const FORM_TYPES = ['تبرع', 'انخراط', 'ترسيم شهري', 'نشاط'];
  const edit = (category, receiptType) => {
    window.electronAPI.getCategories = jest.fn().mockResolvedValue([]);
    window.electronAPI.getInKindCategories = jest.fn().mockResolvedValue([]);
    const onSave = jest.fn();
    const income = {
      id: 7,
      category,
      receipt_type: receiptType,
      amount: 40,
      payment_method: 'CASH',
      transaction_date: '2026-01-05',
      voucher_number: 'R-7',
    };
    render(
      <TransactionModal
        show
        type="INCOME"
        transaction={income}
        onHide={jest.fn()}
        onSave={onSave}
      />,
    );
    return onSave;
  };
  const typeSelect = () => document.querySelector('[name=receipt_type]');
  const save = () =>
    act(async () => {
      fireEvent.submit(document.querySelector('form'));
    });

  it.each([
    ['التبرعات النقدية', 'زكاة', 'زكاة', [...FORM_TYPES, 'زكاة']],
    ['التبرعات النقدية', null, 'تبرع', FORM_TYPES],
    ['مداخيل أخرى', null, 'مداخيل أخرى', [...FORM_TYPES, 'مداخيل أخرى']],
    ['مداخيل أخرى', 'نشاط', 'نشاط', FORM_TYPES],
  ])('is the one its list shows, and stays: %s, %s', async (category, stored, shown, offered) => {
    const onSave = edit(category, stored);
    expect(typeSelect()).toHaveValue(shown);
    expect([...typeSelect().options].map((option) => option.value).filter(Boolean)).toEqual(
      offered,
    );

    fireEvent.change(document.querySelector('[name=amount]'), { target: { value: '45' } });
    await save();
    expect(onSave.mock.calls[0][0]).toMatchObject({ category, receipt_type: shown, amount: '45' });
  });

  it('can be chosen for an income «مداخيل أخرى»', async () => {
    const onSave = edit('مداخيل أخرى', null);
    fireEvent.change(typeSelect(), { target: { value: 'نشاط' } });
    await save();
    expect(onSave.mock.calls[0][0]).toMatchObject({ receipt_type: 'نشاط' });
  });

  it('is not asked for a fee payment, which keeps its own', async () => {
    const onSave = edit('رسوم الطلاب', 'fee_payment');
    expect(typeSelect()).toBeNull();
    await save();
    expect(onSave.mock.calls[0][0]).toMatchObject({ receipt_type: 'fee_payment' });
  });
});

it('saves goods with their value and no payment method, and keeps a stored item as it is', () => {
  const goods = {
    category: IN_KIND_CATEGORY,
    item_name: 'مصحف',
    item_category: 'كتب',
    quantity: '3',
    unit_value: '2.5',
    condition_status: 'New',
    payment_method: 'CASH',
    amount: '',
    description: 'قديم',
  };
  const added = toSavedTransaction(goods, { type: 'INCOME', isEditMode: false });
  expect(added).toMatchObject({ amount: 7.5, payment_method: null, account_id: 1 });
  expect(JSON.parse(added.description)).toMatchObject({ item_name: 'مصحف', total_value: 7.5 });

  const edited = toSavedTransaction(goods, { type: 'INCOME', isEditMode: true });
  expect(edited).toMatchObject({ amount: '', description: 'قديم', payment_method: null });
});

it('can be saved after a refused cash amount when the category becomes an in-kind donation', async () => {
  window.electronAPI.getCategories = jest.fn().mockResolvedValue([
    { id: 1, name: 'أخرى' },
    { id: 2, name: IN_KIND_CATEGORY },
  ]);
  window.electronAPI.getInKindCategories = jest.fn().mockResolvedValue([]);
  render(<TransactionModal show type="INCOME" onHide={jest.fn()} onSave={jest.fn()} />);
  await screen.findByRole('option', { name: IN_KIND_CATEGORY });
  const change = (name, value) =>
    fireEvent.change(document.querySelector(`[name=${name}]`), { target: { value } });
  const saveButton = () => screen.getByRole('button', { name: 'حفظ' });

  change('category', 'أخرى');
  change('amount', '600');
  expect(saveButton()).toBeDisabled();

  change('category', IN_KIND_CATEGORY);
  await waitFor(() => expect(saveButton()).toBeEnabled());
});
