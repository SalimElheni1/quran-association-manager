import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { toast } from 'react-toastify';
import StudentFeesTab from '@renderer/components/financial/StudentFeesTab';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));
jest.mock('@renderer/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}));
jest.mock('@renderer/hooks/useAcademicYear', () => {
  const year = { startMonth: 9, academicYear: '2026-2027', loaded: true };
  const reload = async () => year;
  return { useAcademicYear: () => ({ ...year, reload }) };
});

const student = {
  id: 7,
  name: 'طالب الاختبار',
  matricule: 'S-000007',
  fee_category: 'CAN_PAY',
  balance: 40,
  totalDue: 40,
  totalPaid: 0,
};

// The payment form, opened for the student, filled with an amount and a receipt number.
async function openFilledPaymentForm() {
  render(<StudentFeesTab />);
  fireEvent.click(await screen.findByRole('button', { name: 'تسجيل دفعة' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(dialog.querySelector('input[type="number"]'), { target: { value: '40' } });
  fireEvent.change(screen.getByPlaceholderText('أدخل رقم الوصل'), { target: { value: 'R-12' } });
  return dialog;
}

describe('StudentFeesTab payment date', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout'] });
    jest.setSystemTime(new Date(2026, 9, 10, 10, 0, 0));
    Object.assign(window.electronAPI, {
      getAccounts: jest.fn().mockResolvedValue([{ id: 1, name: 'الخزينة' }]),
      getSettings: jest.fn().mockResolvedValue({ settings: { annual_fee: '100' } }),
      onImportCompleted: jest.fn(() => () => {}),
      studentFeesGetAll: jest.fn().mockResolvedValue([student]),
      studentFeesGetPaymentHistory: jest.fn().mockResolvedValue([]),
      studentFeesRecordPayment: jest.fn().mockResolvedValue({ id: 1 }),
    });
  });

  afterEach(() => jest.useRealTimers());

  it('records the payment on the day of its receipt, today unless changed', async () => {
    await openFilledPaymentForm();
    const date = screen.getByLabelText('تاريخ الدفع *');
    expect(date).toHaveValue('2026-10-10');
    expect(date).toHaveAttribute('max', '2026-10-10');

    fireEvent.change(date, { target: { value: '2026-09-15' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدفعة' }));

    await waitFor(() =>
      expect(window.electronAPI.studentFeesRecordPayment).toHaveBeenCalledWith(
        expect.objectContaining({ student_id: 7, amount: 40, payment_date: '2026-09-15' }),
      ),
    );
  });

  it('shows the refusal of the main process (the cash limit)', async () => {
    const refusal = 'المبالغ التي تتجاوز 500 دينار يجب أن تكون عبر شيك أو تحويل بنكي';
    window.electronAPI.studentFeesRecordPayment.mockRejectedValue(new Error(refusal));
    await openFilledPaymentForm();

    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدفعة' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(refusal));
  });
});
