// Amounts on the student fees tab and in the age-group fees are shown to the millime, written
// like on the other finance screens (utils/money.js): 45,125 and not 45.13.
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import StudentFeesTab from '@renderer/components/financial/StudentFeesTab';
import AgeGroupsTab from '@renderer/components/settings/AgeGroupsTab';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));
jest.mock('@renderer/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}));

const YEAR = '2025-2026';
const TWO_DECIMALS = /\d\.\d{2}(?!\d)/;

const charge = (id, amount, amountPaid, extra = {}) => ({
  id,
  fee_type: 'MONTHLY',
  description: `رسوم ${id}`,
  amount,
  amount_paid: amountPaid,
  status: amountPaid > 0 ? 'PARTIALLY_PAID' : 'UNPAID',
  ...extra,
});

describe('fee amounts to the millime', () => {
  beforeEach(() => {
    Object.assign(window.electronAPI, {
      studentFeesGetAcademicYear: jest.fn(async () => ({ startMonth: 9, academicYear: YEAR })),
      studentFeesGetAll: jest.fn().mockResolvedValue([
        {
          id: 1,
          name: 'طالب مدين',
          fee_category: 'CAN_PAY',
          totalDue: 1045.125,
          totalPaid: 0.005,
          balance: 1045.12,
          previousYearsBalance: 7.375,
        },
        {
          id: 2,
          name: 'طالب دائن',
          fee_category: 'CAN_PAY',
          totalDue: 0,
          totalPaid: 2.255,
          balance: -2.255,
          previousYearsBalance: 0,
        },
      ]),
      studentFeesGetBalanceSummary: jest.fn().mockResolvedValue({
        totalDue: 1045.125,
        totalPaid: 0.005,
        balance: 1045.12,
        totalCredit: 0,
        displayType: 'owed',
        displayLabel: 'المبلغ المستحق',
        displayAmount: 1045.12,
        charges: [charge(11, 1045.125, 0.005)],
        previousYearsBalance: 7.375,
        previousYears: [
          { academicYear: '2024-2025', balance: 7.375, charges: [charge(12, 8.5, 1.125)] },
        ],
      }),
      studentFeesGetFeeGroup: jest.fn().mockResolvedValue({ groups: [] }),
      studentFeesGetPaymentHistory: jest.fn().mockResolvedValue([]),
      getSettings: jest.fn().mockResolvedValue({
        settings: { annual_fee: '30', standard_monthly_fee: '20.5' },
      }),
      getAccounts: jest.fn().mockResolvedValue([{ id: 1, name: 'الخزينة' }]),
      onImportCompleted: jest.fn(() => () => {}),
    });
  });

  it('in the list: due, paid, balance, credit and earlier years', async () => {
    render(<StudentFeesTab />);
    const owing = (await screen.findByText('طالب مدين')).closest('tr');
    const cells = within(owing).getAllByRole('cell');
    expect(cells[0]).toHaveTextContent('متخلدات سابقة: 7,375 د.ت');
    expect(cells[1]).toHaveTextContent('1.045,125 د.ت');
    expect(cells[2]).toHaveTextContent('0,005 د.ت');
    expect(cells[3]).toHaveTextContent('1.045,120 د.ت');

    const inCredit = screen.getByText('طالب دائن').closest('tr');
    expect(within(inCredit).getAllByRole('cell')[3]).toHaveTextContent('+2,255 د.ت');
  });

  it("in the details: each charge, the totals and the earlier years' charges", async () => {
    render(<StudentFeesTab />);
    const row = (await screen.findByText('طالب مدين')).closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: /تفاصيل/ }));

    const dialog = await screen.findByRole('dialog');
    const current = (await within(dialog).findByText('رسوم 11')).closest('tr');
    expect(current).toHaveTextContent('1.045,125 د.ت');
    expect(current).toHaveTextContent('0,005 د.ت');
    expect(current).toHaveTextContent('1.045,120 د.ت');
    const earlier = within(dialog).getByText('رسوم 12').closest('tr');
    expect(earlier).toHaveTextContent('8,500 د.ت');
    expect(earlier).toHaveTextContent('1,125 د.ت');
    expect(earlier).toHaveTextContent('7,375 د.ت');
    expect(dialog.textContent).not.toMatch(TWO_DECIMALS);
  });

  it('a payment can be typed to the millime', async () => {
    render(<StudentFeesTab />);
    const row = (await screen.findByText('طالب مدين')).closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'تسجيل دفعة' }));
    await screen.findByText('تسجيل دفعة جديدة');
    expect(document.querySelector('.modal input[type="number"]')).toHaveAttribute('step', '0.001');
  });

  it("in the settings: an age group's fees and the branch fees it falls back to", async () => {
    window.electronAPI.getAgeGroups = jest.fn().mockResolvedValue({
      success: true,
      ageGroups: [
        { id: 1, name: 'الأطفال', annual_fee: 25, monthly_fee: null, is_active: 1, min_age: 5 },
      ],
    });
    render(<AgeGroupsTab />);
    const row = (await screen.findByText('الأطفال')).closest('tr');
    expect(row).toHaveTextContent('25,000');
    expect(row).toHaveTextContent('20,500 في الشهر (افتراضي)');
  });
});
