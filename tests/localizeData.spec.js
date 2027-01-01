const { localizeData } = require('../src/main/export/localizeData');

test.each([
  ['payment_method', 'CASH', 'نقداً'],
  ['payment_type', 'CUSTOM', 'دفعة مخصصة'],
  ['type', 'INCOME', 'مدخول'],
  ['type', 'EXPENSE', 'مصروف'],
  ['status', 'on_leave', 'في إجازة'],
  ['receipt_type', 'fee_payment', 'رسوم الطلاب'],
])('an exported %s of %s is written in Arabic', (field, stored, shown) => {
  expect(localizeData([{ [field]: stored }])[0][field]).toBe(shown);
});
