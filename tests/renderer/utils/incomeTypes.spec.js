import * as renderer from '@renderer/utils/incomeTypes';
import * as main from '../../../src/main/services/finance/incomeTypes';
import { STORED_INCOMES } from '../../helpers/storedIncomes';

it('lists the same types as the main process', () => {
  expect(renderer.CASH_INCOME_TYPES).toEqual(main.CASH_INCOME_TYPES);
});

const MONEY = STORED_INCOMES.filter(([, , listedCategory]) => listedCategory === 'نقدي');

it.each(MONEY)('a receipt names %s / %s as the list does', (...income) => {
  const [category, receiptType, , incomeType] = income;
  expect(renderer.incomeTypeOf({ category, receipt_type: receiptType })).toBe(incomeType);
});

it('a fee payment, which has no receipt type of its own, is «رسوم الطلاب»', () => {
  expect(renderer.incomeTypeOf({ category: 'رسوم الطلاب' })).toBe('رسوم الطلاب');
});
