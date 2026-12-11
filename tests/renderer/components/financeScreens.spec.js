import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import ConfirmationModal from '@renderer/components/common/ConfirmationModal';
import InventoryFormModal from '@renderer/components/financial/InventoryFormModal';
import SummaryCard from '@renderer/components/financial/SummaryCard';
import CategoryChart from '@renderer/components/financial/CategoryChart';
import FinancialDashboard from '@renderer/pages/FinancialDashboard';
import FinancialsPage from '@renderer/pages/FinancialsPage';
import MonthlyFeesTrendChart from '@renderer/components/dashboard/MonthlyFeesTrendChart';
import { formatTND } from '@renderer/utils/money';
import { toLocalISODate } from '@renderer/utils/dates';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));
jest.mock('@renderer/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}));
// Each finance tab announces when it mounts.
jest.mock('@renderer/pages/IncomePage', () => () => 'income-tab-mounted');
jest.mock('@renderer/pages/ExpensesPage', () => () => 'expenses-tab-mounted');
jest.mock('@renderer/pages/AccountsPage', () => () => 'accounts-tab-mounted');
jest.mock('@renderer/components/financial/StudentFeesTab', () => () => 'fees-tab-mounted');
jest.mock('@renderer/components/financial/InventoryTab', () => () => 'inventory-mounted');
jest.mock('@renderer/components/financial/FinancialReportsTab', () => () => 'reports-tab-mounted');

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('ConfirmationModal', () => {
  it('confirms once while the confirmed action is still running', async () => {
    const pending = deferred();
    const handleConfirm = jest.fn(() => pending.promise);
    render(
      <ConfirmationModal show handleClose={() => {}} handleConfirm={handleConfirm} title="t" />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد' }));
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد' }));

    expect(handleConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'تأكيد' })).toBeDisabled();
    await act(async () => pending.resolve());
    expect(screen.getByRole('button', { name: 'تأكيد' })).toBeEnabled();
  });
});

describe('InventoryFormModal', () => {
  beforeEach(() => {
    window.electronAPI.getInKindCategories = jest
      .fn()
      .mockResolvedValue([{ id: 1, name: 'مصاحف' }]);
  });

  async function fillAndSubmit(onSave, onHide) {
    render(<InventoryFormModal show onHide={onHide} onSave={onSave} item={null} />);
    await screen.findByRole('option', { name: 'مصاحف' });
    const dialog = screen.getByRole('dialog');
    fireEvent.change(dialog.querySelector('input[name="item_name"]'), {
      target: { name: 'item_name', value: 'مصحف' },
    });
    fireEvent.change(dialog.querySelector('select[name="category"]'), {
      target: { name: 'category', value: 'مصاحف' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة الصنف' }));
    return dialog;
  }

  it('saves once and stays open, with the button disabled, until the save ends', async () => {
    const pending = deferred();
    const onSave = jest.fn(() => pending.promise);
    const onHide = jest.fn();
    await fillAndSubmit(onSave, onHide);

    const button = await screen.findByRole('button', { name: /جاري الحفظ/ });
    expect(button).toBeDisabled();
    fireEvent.submit(button.closest('form'));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onHide).not.toHaveBeenCalled();
    await act(async () => pending.resolve());
  });

  it('keeps the typed data when the save fails', async () => {
    const onSave = jest.fn().mockRejectedValue(new Error('refused'));
    const onHide = jest.fn();
    const dialog = await fillAndSubmit(onSave, onHide);

    await waitFor(() => expect(screen.getByRole('button', { name: 'إضافة الصنف' })).toBeEnabled());
    expect(onHide).not.toHaveBeenCalled();
    expect(dialog.querySelector('input[name="item_name"]')).toHaveValue('مصحف');
  });
});

describe('amounts', () => {
  it('are shown in dinars with three decimals (millimes)', () => {
    expect(formatTND(50.199999999999996)).toBe(formatTND(50.2));
    expect(formatTND(50.2)).toMatch(/50[.,]200$/);
    expect(formatTND(null)).toMatch(/0[.,]000$/);
  });

  it('summary cards and category lists show millimes', () => {
    render(
      <>
        <SummaryCard title="income" value={12.345} />
        <CategoryChart title="c" data={[{ category: 'تبرع', total: 7.125 }]} />
      </>,
    );
    expect(screen.getByText(/12[.,]345/)).toBeInTheDocument();
    expect(screen.getByText(/7[.,]125/)).toBeInTheDocument();
  });

  it('the fee trend tooltip rounds the month total', async () => {
    const now = new Date();
    const thisMonth = toLocalISODate(new Date(now.getFullYear(), now.getMonth(), 1));
    window.electronAPI.getFinancialSummary = jest.fn(async (period) => ({
      incomeByCategory:
        period.startDate === thisMonth ? [{ category: 'رسوم الطلاب', total: 60.2 }] : [],
      expensesByCategory:
        period.startDate === thisMonth
          ? [{ category: 'استرجاع رسوم', total: 10.000000000000004 }]
          : [],
    }));

    const { container } = render(<MonthlyFeesTrendChart />);

    await waitFor(() => expect(container.querySelectorAll('rect title')).toHaveLength(12));
    const titles = [...container.querySelectorAll('rect title')].map((t) => t.textContent);
    expect(titles[11]).toContain(formatTND(50.2));
  });
});

describe('FinancialDashboard', () => {
  it('says when the summary cannot be loaded instead of showing zero totals', async () => {
    window.electronAPI.getFinancialSummary = jest.fn().mockRejectedValue(new Error('boom'));
    window.electronAPI.studentFeesGetAcademicYear = jest
      .fn()
      .mockResolvedValue({ startMonth: 9, academicYear: '2026-2027' });

    render(<FinancialDashboard />);

    expect(await screen.findByText(/تعذر تحميل الملخص المالي/)).toBeInTheDocument();
    expect(screen.queryByText('إجمالي المداخيل')).toBeNull();
  });
});

describe('FinancialsPage', () => {
  it('mounts a finance tab when it is first opened, not before', async () => {
    window.electronAPI.getFinancialSummary = jest.fn().mockResolvedValue({
      incomeByCategory: [],
      expensesByCategory: [],
    });
    window.electronAPI.studentFeesGetAcademicYear = jest
      .fn()
      .mockResolvedValue({ startMonth: 9, academicYear: '2026-2027' });
    window.electronAPI.onImportCompleted = jest.fn(() => () => {});

    render(<FinancialsPage />);
    await waitFor(() => expect(window.electronAPI.getFinancialSummary).toHaveBeenCalled());

    expect(screen.queryByText('fees-tab-mounted')).toBeNull();
    expect(screen.queryByText('income-tab-mounted')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'رسوم الطلاب' }));
    expect(await screen.findByText('fees-tab-mounted')).toBeInTheDocument();
    expect(screen.queryByText('reports-tab-mounted')).toBeNull();
  });
});
