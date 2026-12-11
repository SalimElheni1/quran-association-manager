import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { toast } from 'react-toastify';
import StudentFeesTab from '@renderer/components/financial/StudentFeesTab';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));
jest.mock('@renderer/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}));

const studentsN = (n) =>
  Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    name: `طالب ${String(i + 1).padStart(2, '0')}`,
    fee_category: 'CAN_PAY',
    totalDue: 30,
    totalPaid: 0,
    balance: 30,
    previousYearsBalance: 0,
  }));

let configuredYear;

beforeEach(() => {
  configuredYear = '2025-2026';
  Object.assign(window.electronAPI, {
    studentFeesGetAcademicYear: jest.fn(async () => ({
      startMonth: 9,
      academicYear: configuredYear,
    })),
    studentFeesGetAll: jest.fn().mockResolvedValue(studentsN(25)),
    studentFeesGetBalanceSummary: jest.fn().mockResolvedValue({ balance: 30 }),
    getSettings: jest.fn().mockResolvedValue({ settings: { annual_fee: '30' } }),
    getAccounts: jest.fn().mockResolvedValue([{ id: 1, name: 'الخزينة' }]),
    onImportCompleted: jest.fn(() => () => {}),
    studentFeesGetPaymentHistory: jest.fn().mockResolvedValue([]),
    studentFeesRecordPayment: jest.fn().mockResolvedValue({ id: 99 }),
  });
});

const getAllCalls = () => window.electronAPI.studentFeesGetAll.mock.calls;

async function openPaymentForm(index = 0) {
  fireEvent.click(screen.getAllByRole('button', { name: 'تسجيل دفعة' })[index]);
  await screen.findByText('تسجيل دفعة جديدة');
}

function fillPaymentForm(amount, receipt) {
  fireEvent.change(document.querySelector('.modal input[type="number"]'), {
    target: { value: amount },
  });
  fireEvent.change(screen.getByPlaceholderText('أدخل رقم الوصل'), { target: { value: receipt } });
}

describe('StudentFeesTab reloads', () => {
  it('«تحديث» reloads the list of the current academic year', async () => {
    render(<StudentFeesTab />);
    await screen.findByText('طالب 01');

    fireEvent.click(screen.getByRole('button', { name: 'تحديث' }));

    await waitFor(() => expect(getAllCalls()).toHaveLength(2));
    expect(getAllCalls()[1][0]).toBe('2025-2026');
  });

  it('a financial change elsewhere keeps the page and the open dialog', async () => {
    render(<StudentFeesTab />);
    await screen.findByText('طالب 01');
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    await screen.findByText('طالب 21');
    await openPaymentForm();
    fillPaymentForm('12', 'R-1');

    act(() => {
      window.dispatchEvent(new Event('financial-data-changed'));
    });

    await waitFor(() => expect(getAllCalls()).toHaveLength(2));
    // Still on page 3 (students 21 to 25), with the payment form open as it was.
    expect(document.querySelector('tbody tr td')).toHaveTextContent('طالب 21');
    expect(screen.queryByText('طالب 01')).toBeNull();
    expect(screen.getByPlaceholderText('أدخل رقم الوصل')).toHaveValue('R-1');
  });

  it('a page that no longer exists after a reload moves to the last page', async () => {
    render(<StudentFeesTab />);
    await screen.findByText('طالب 01');
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    await screen.findByText('طالب 21');

    window.electronAPI.studentFeesGetAll.mockResolvedValue(studentsN(15));
    act(() => {
      window.dispatchEvent(new Event('financial-data-changed'));
    });

    expect(await screen.findByText('طالب 11')).toBeInTheDocument();
  });

  it('a payment reloads the list once', async () => {
    render(<StudentFeesTab />);
    await screen.findByText('طالب 01');
    await openPaymentForm();
    fillPaymentForm('30', 'R-2');

    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدفعة' }));

    await waitFor(() => expect(window.electronAPI.studentFeesRecordPayment).toHaveBeenCalled());
    await waitFor(() => expect(getAllCalls()).toHaveLength(2));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(getAllCalls()).toHaveLength(2);
  });

  it('the payment form opens empty for the next student after a cancel', async () => {
    render(<StudentFeesTab />);
    await screen.findByText('طالب 01');
    await openPaymentForm(0);
    fillPaymentForm('17', 'R-3');
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    await waitFor(() => expect(screen.queryByText('تسجيل دفعة جديدة')).toBeNull());

    await openPaymentForm(1);

    expect(document.querySelector('.modal input[type="number"]')).toHaveValue(null);
    expect(screen.getByPlaceholderText('أدخل رقم الوصل')).toHaveValue('');
  });
});

describe('StudentFeesTab academic year', () => {
  it('follows a new academic year when the window gets the focus again', async () => {
    render(<StudentFeesTab />);
    await screen.findByText('طالب 01');
    expect(getAllCalls()[0][0]).toBe('2025-2026');

    configuredYear = '2026-2027';
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => expect(getAllCalls().at(-1)[0]).toBe('2026-2027'));
  });

  it('does not record a payment for a year that ended while the form was open', async () => {
    render(<StudentFeesTab />);
    await screen.findByText('طالب 01');
    await openPaymentForm();
    fillPaymentForm('30', 'R-4');

    configuredYear = '2026-2027'; // 1 September passed with the form open
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدفعة' }));

    await waitFor(() => expect(toast.warn).toHaveBeenCalled());
    expect(window.electronAPI.studentFeesRecordPayment).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدفعة' }));
    await waitFor(() =>
      expect(window.electronAPI.studentFeesRecordPayment).toHaveBeenCalledWith(
        expect.objectContaining({ academic_year: '2026-2027' }),
      ),
    );
  });
});
