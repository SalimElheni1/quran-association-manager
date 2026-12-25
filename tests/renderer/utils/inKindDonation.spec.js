import * as renderer from '@renderer/utils/inKindDonation';
import { formatTND } from '@renderer/utils/money';
import * as main from '../../../src/main/services/finance/inKindRules';

it.each([
  [
    { item_name: 'مصحف', category: 'كتب', quantity: '4', unit_value: '20', condition: 'New' },
    'مصحف (كتب): 4 × 20,000 د.ت، الحالة: جديد',
  ],
  [
    { item_name: 'مكيّف', quantity: 1, unit_value: 1250.5, condition: 'Poor' },
    'مكيّف: 1 × 1.250,500 د.ت، الحالة: رديء',
  ],
  [{ item_name: 'طاولة', category: 'أثاث' }, 'طاولة (أثاث): - × 0,000 د.ت'],
])('the receipt and the exported list write a donated item in the same words', (item, words) => {
  expect(renderer.describeInKindItem(item, formatTND)).toBe(words);
  expect(main.describeInKindItem(item)).toBe(words);
});
