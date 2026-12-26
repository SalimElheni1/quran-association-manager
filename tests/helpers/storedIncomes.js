// What the published versions stored for an income (category, receipt type), and what the program
// calls it («الفئة», «نوع المدخول»). The income list works the names out in SQL
// (tests/db/transactionsList.spec.js) and a receipt in the renderer
// (tests/renderer/utils/incomeTypes.spec.js): both must give these.
const FEES = 'رسوم الطلاب';
const CASH = 'التبرعات النقدية';
const IN_KIND = 'التبرعات العينية';
const OTHER = 'مداخيل أخرى';

const STORED_INCOMES = [
  [FEES, 'fee_payment', 'نقدي', FEES], // the student fees tab, since 1.2.9
  [FEES, FEES, 'نقدي', FEES], // the student fees tab of 1.2
  [CASH, 'تبرع', 'نقدي', 'تبرع'],
  [CASH, null, 'نقدي', 'تبرع'],
  [CASH, '', 'نقدي', 'تبرع'],
  [CASH, 'انخراط', 'نقدي', 'انخراط'],
  [CASH, 'ترسيم شهري', 'نقدي', 'ترسيم شهري'],
  [CASH, 'نشاط', 'نقدي', 'نشاط'],
  [IN_KIND, null, 'عيني', null],
  // The Excel import.
  [OTHER, null, 'نقدي', OTHER],
  [OTHER, 'نشاط', 'نقدي', 'نشاط'],
  // The income form, 1.1.0 to 1.1.3.
  [CASH, 'معلوم سنوي', 'نقدي', 'معلوم سنوي'],
  [CASH, 'معلوم الترسيم', 'نقدي', 'معلوم الترسيم'],
  [CASH, 'معلوم شهري', 'نقدي', 'معلوم شهري'],
  // The Excel import, 1.1.0 to 1.4.2: any type, with any category.
  [CASH, 'هبة', 'نقدي', 'هبة'],
  [CASH, 'صدقة', 'نقدي', 'صدقة'],
  [OTHER, 'زكاة', 'نقدي', 'زكاة'],
  [IN_KIND, 'زكاة', 'عيني', null],
];

module.exports = { STORED_INCOMES };
