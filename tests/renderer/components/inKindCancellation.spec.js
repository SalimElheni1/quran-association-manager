import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { toast } from 'react-toastify';
import TransactionsPage from '@renderer/components/financial/TransactionsPage';
import InventoryTab from '@renderer/components/financial/InventoryTab';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));
jest.mock('react-toastify', () => ({
  toast: { success: jest.fn(), warning: jest.fn(), error: jest.fn(), info: jest.fn() },
}));
jest.mock('@renderer/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}));

const donation = {
  id: 7,
  type: 'INCOME',
  category: 'التبرعات العينية',
  amount: 600,
  payment_method: null,
  transaction_date: '2026-10-05',
  voucher_number: null,
  description: JSON.stringify({ item_name: 'مصاحف', category: 'كتب', quantity: '20' }),
};
const cashIncome = {
  ...donation,
  id: 8,
  category: 'التبرعات النقدية',
  payment_method: 'CASH',
  voucher_number: 'V-1',
  description: 'تبرع',
};

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(window.electronAPI, {
    getTransactions: jest.fn(),
    getCategories: jest.fn().mockResolvedValue([]),
    getInKindCategories: jest.fn().mockResolvedValue([]),
    getInventoryItems: jest.fn().mockResolvedValue({ items: [], total: 0, page: 1, limit: 25 }),
    onImportCompleted: jest.fn(() => () => {}),
    deleteTransaction: jest.fn(),
  });
});

/** Opens the income list with this transaction and asks to cancel it. */
async function askToCancel(transaction) {
  window.electronAPI.getTransactions.mockResolvedValue({
    transactions: [transaction],
    total: 1,
    page: 1,
    limit: 25,
    totalPages: 1,
  });
  render(<TransactionsPage type="INCOME" />);
  fireEvent.click(await screen.findByRole('button', { name: 'إلغاء العملية' }));
  return screen.findByRole('dialog');
}

/** Cancels it; the app answers with this change of the stock. */
async function cancel(transaction, stock) {
  window.electronAPI.deleteTransaction.mockResolvedValue({ id: transaction.id, stock });
  const dialog = await askToCancel(transaction);
  fireEvent.click(within(dialog).getByRole('button', { name: 'نعم، إلغاء' }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  return toast.success.mock.calls[0][0];
}

describe('cancelling an in-kind donation', () => {
  it('says what will leave the inventory before it is confirmed', async () => {
    const dialog = await askToCancel(donation);
    expect(dialog).toHaveTextContent('يخرج معه من الجرد ما دخل بهذا التبرع: مصاحف (الكمية: 20)');
  });

  it('says nothing about the inventory for another income', async () => {
    expect(await askToCancel(cashIncome)).not.toHaveTextContent('الجرد');
  });

  it('then says that the item left the inventory', async () => {
    const message = await cancel(donation, {
      found: true,
      itemName: 'مصاحف',
      taken: 20,
      left: 0,
    });
    expect(message).toBe('تم إلغاء المدخول بنجاح. خرج الصنف «مصاحف» من الجرد (الكمية: 20).');
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('or what is left of an item that holds more', async () => {
    const message = await cancel(donation, {
      found: true,
      itemName: 'مصاحف',
      taken: 20,
      left: 5,
    });
    expect(message).toBe(
      'تم إلغاء المدخول بنجاح. نقصت كمية الصنف «مصاحف» في الجرد بـ 20، وبقي منه 5.',
    );
  });

  it('asks to check the inventory when the item is not found there', async () => {
    await cancel(donation, { found: false, itemName: 'مصاحف', taken: 0, left: 0 });
    expect(toast.warning).toHaveBeenCalledWith(
      'لم يُعثر على صنف هذا التبرع في الجرد. إذا كان مسجلاً فيه، فعدّل كميته أو احذفه من تبويب «الجرد».',
    );
  });

  it('keeps the usual message for another income, and for an item deleted before', async () => {
    expect(await cancel(cashIncome, undefined)).toBe('تم إلغاء المدخول بنجاح');
    toast.success.mockClear();
    document.body.innerHTML = '';
    expect(await cancel(donation, { found: true, itemName: 'مصاحف', taken: 0, left: 0 })).toBe(
      'تم إلغاء المدخول بنجاح',
    );
    expect(toast.warning).not.toHaveBeenCalled();
  });
});

it('the inventory, once open, reloads when a donation is cancelled in another tab', async () => {
  render(<InventoryTab />);
  await waitFor(() => expect(window.electronAPI.getInventoryItems).toHaveBeenCalledTimes(1));

  fireEvent(window, new Event('financial-data-changed'));

  await waitFor(() => expect(window.electronAPI.getInventoryItems).toHaveBeenCalledTimes(2));
});
