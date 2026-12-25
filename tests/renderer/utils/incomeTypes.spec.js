import * as renderer from '@renderer/utils/incomeTypes';
import * as main from '../../../src/main/services/finance/incomeTypes';

it('lists the same types as the main process', () => {
  expect(renderer.CASH_INCOME_TYPES).toEqual(main.CASH_INCOME_TYPES);
});

it.each([
  ['التبرعات النقدية', 'ترسيم شهري', 'ترسيم شهري'],
  ['التبرعات النقدية', 'انخراط', 'انخراط'],
  ['التبرعات النقدية', 'تبرع', 'التبرعات النقدية'],
  ['التبرعات النقدية', null, 'التبرعات النقدية'],
  // Older versions offered these: the form until 1.1.3, the Excel import until 1.4.2.
  ['التبرعات النقدية', 'معلوم شهري', 'معلوم شهري'],
  ['التبرعات النقدية', 'زكاة', 'زكاة'],
  ['رسوم الطلاب', 'fee_payment', 'رسوم الطلاب'],
  ['كراء وفواتير', null, 'كراء وفواتير'],
])('a receipt for %s / %s gives «%s»', (category, receiptType, expected) => {
  expect(renderer.receiptCategory({ category, receipt_type: receiptType })).toBe(expected);
});
