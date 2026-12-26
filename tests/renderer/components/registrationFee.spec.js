// The registration fee («معلوم الترسيم») and the fee of the class are two fees: the age group form
// asks for both, by the payment system of the group, and the student's screens name them.
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import AgeGroupsTab from '@renderer/components/settings/AgeGroupsTab';
import FeeChargesTable from '@renderer/components/financial/studentFees/FeeChargesTable';
import FeeGroupChoice from '@renderer/components/financial/studentFees/FeeGroupChoice';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));

const group = (id, name, fields) => ({
  ...{ id, uuid: `g${id}`, name, description: '', min_age: 6, max_age: 12, gender: 'any' },
  ...{ payment_frequency: 'MONTHLY', annual_fee: null, monthly_fee: null, class_year_fee: null },
  ...fields,
});
const YEARLY = { payment_frequency: 'ANNUAL' };

beforeEach(() => {
  const saved = { success: true, message: 'تم الحفظ' };
  Object.assign(window.electronAPI, {
    getSettings: jest.fn(async () => ({
      settings: { annual_fee: '20', standard_monthly_fee: '30' },
    })),
    getAgeGroups: jest.fn(async () => ({
      success: true,
      ageGroups: [
        group(1, 'الأطفال', {}),
        group(2, 'الناشئون', { annual_fee: 15, monthly_fee: 40 }),
        group(3, 'الحفظة', { ...YEARLY, monthly_fee: 35, class_year_fee: 300 }),
        group(4, 'النساء', { ...YEARLY, annual_fee: 0 }),
      ],
    })),
    createAgeGroup: jest.fn(async () => saved),
    updateAgeGroup: jest.fn(async () => saved),
  });
});

const field = (name) => document.querySelector(`.modal [name="${name}"]`);
const type = (name, value) => fireEvent.change(field(name), { target: { name, value } });
const save = async (handler) => {
  fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
  await waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
  return handler.mock.calls[0];
};
const edit = async (name) => {
  render(<AgeGroupsTab />);
  const row = (await screen.findByText(name)).closest('tr');
  fireEvent.click(within(row).getByRole('button', { name: 'تعديل' }));
};

describe('the age groups in the settings', () => {
  it('show the registration fee and what the class costs, by the month or for the year', async () => {
    render(<AgeGroupsTab />);
    await screen.findByText('الحفظة');
    await screen.findAllByText(/20,000 \(افتراضي\)/);

    const fees = screen
      .getAllByRole('row')
      .slice(1)
      .map((row) => [...row.cells].slice(3, 6).map((cell) => cell.textContent));
    expect(fees).toEqual([
      ['شهري', '20,000 (افتراضي)', '30,000 في الشهر (افتراضي)'],
      ['شهري', '15,000', '40,000 في الشهر'],
      ['سنوي', '20,000 (افتراضي)', '300,000 في السنة'],
      ['سنوي', '0,000', 'معلوم الترسيم فقط'],
    ]);
  });

  it('ask a new group paid yearly for its registration fee and its yearly fee', async () => {
    render(<AgeGroupsTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'إضافة فئة جديدة' }));
    expect(field('monthly_fee')).toBeInTheDocument();
    expect(field('class_year_fee')).not.toBeInTheDocument();

    type('name', 'المرتلون');
    type('min_age', '8');
    type('payment_frequency', 'ANNUAL');
    expect(field('monthly_fee')).not.toBeInTheDocument();
    type('annual_fee', '25');
    type('class_year_fee', '320.5');

    expect(await save(window.electronAPI.createAgeGroup)).toEqual([
      expect.objectContaining({
        ...{ payment_frequency: 'ANNUAL', annual_fee: 25, monthly_fee: null },
        class_year_fee: 320.5,
      }),
    ]);
  });

  it('keep the fees that are not changed, those of the other payment system too', async () => {
    await edit('الحفظة');
    expect(field('class_year_fee')).toHaveValue(300);
    type('name', 'الحفظة الكبار');

    expect(await save(window.electronAPI.updateAgeGroup)).toEqual([
      3,
      expect.objectContaining({ annual_fee: null, monthly_fee: 35, class_year_fee: 300 }),
    ]);
  });

  it('ask for no yearly fee once it is emptied', async () => {
    await edit('الحفظة');
    type('class_year_fee', '');

    const [, saved] = await save(window.electronAPI.updateAgeGroup);
    expect(saved).toMatchObject({ payment_frequency: 'ANNUAL', class_year_fee: null });
  });
});

it("the student's charges: both are yearly, each with its name", () => {
  const charge = (id, feeType, description, amount) => ({
    ...{ id, fee_type: feeType, description, amount, amount_paid: 0, status: 'UNPAID' },
  });
  const charges = [
    charge(1, 'ANNUAL', 'معلوم الترسيم - 2026-2027', 20),
    charge(2, 'CLASS_YEAR', 'رسوم الفصل السنوية - 2026-2027', 300),
    charge(3, 'MONTHLY', 'رسوم شهرية سبتمبر - 2026-2027', 30),
  ];
  render(<FeeChargesTable summary={{ charges, totalDue: 350, totalPaid: 0, balance: 350 }} />);

  const rows = screen.getAllByRole('row').slice(1, 4);
  expect(rows.map((row) => [...row.cells].slice(0, 3).map((cell) => cell.textContent))).toEqual([
    ['سنوي', 'معلوم الترسيم - 2026-2027', '20,000 د.ت'],
    ['سنوي', 'رسوم الفصل السنوية - 2026-2027', '300,000 د.ت'],
    ['شهري', 'رسوم شهرية سبتمبر - 2026-2027', '30,000 د.ت'],
  ]);
});

it('the choice of the fee group: each group with what it asks for', () => {
  const groups = [
    { id: 1, name: 'الأطفال', annualFee: 20, monthlyFee: 30, classYearFee: 0, paysAnnually: false },
    { id: 3, name: 'الحفظة', annualFee: 15, monthlyFee: 35, classYearFee: 300, paysAnnually: true },
  ];
  render(
    <FeeGroupChoice
      charges={{
        feeGroup: { groups, needsChoice: true },
        feeGroupChoice: '3',
        saveFeeGroup: jest.fn(),
      }}
    />,
  );

  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
    'الأطفال — ترسيم 20,000 / شهري 30,000 د.ت',
    'الحفظة — ترسيم 15,000 / سنوي 300,000 د.ت',
  ]);
});
