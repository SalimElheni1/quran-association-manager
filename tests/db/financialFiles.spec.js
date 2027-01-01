// The financial report files themselves, read back the way a person opens them: every figure in
// the cash ledger, the financial summary, the two inventory files (Excel) and the financial
// report (Word). financialReports.spec.js checks the data behind them.
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const PizZip = require('pizzip');
const { dialog } = require('electron');
const { useFeeWorld } = require('./helpers/feeWorld');
const { registerInventoryHandlers } = require('../../src/main/handlers/inventoryHandlers');
const { generateCashLedgerReport } = require('../../src/main/services/cashLedgerExport');
const {
  registerFinancialExportHandlers,
} = require('../../src/main/services/financialExportService');
const {
  registerFinancialWordExportHandlers,
} = require('../../src/main/services/financialWordExportService');
const { generateInventoryLedger } = require('../../src/main/services/inventoryLedgerExport');

const ctx = useFeeWorld();

beforeAll(() => {
  registerInventoryHandlers();
  registerFinancialExportHandlers();
  registerFinancialWordExportHandlers();
});

const OCTOBER = { startDate: '2026-10-01', endDate: '2026-10-31' };

// How each report is asked for, by the name of the file it is saved under here.
const REPORTS = {
  'cash-ledger.xlsx': (period) => generateCashLedgerReport(null, { period }),
  'inventory-ledger.xlsx': () => generateInventoryLedger(),
  'inventory-register.xlsx': (period) =>
    ctx.invoke('financial-export:inventory-register', { period }),
  'summary.xlsx': (period) => ctx.invoke('financial-export:financial-summary', { period }),
  'report.docx': (period) => ctx.invoke('financial-export:word-report', { period }),
};

const answerSaveDialog = (filePath) =>
  jest.spyOn(dialog, 'showSaveDialog').mockResolvedValue({ filePath });

/** Saves a report and returns the path of its file. */
async function save(name) {
  const file = path.join(ctx.dir, name);
  answerSaveDialog(file);
  expect(await REPORTS[name](OCTOBER)).toEqual({ success: true, filePath: file });
  return file;
}

// The right-to-left marks that the long dates hold.
const withoutMarks = (value) => (typeof value === 'string' ? value.replace(/\u200f/g, '') : value);

/** The sheet of a saved Excel report. */
async function savedSheet(name) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await save(name));
  return book.worksheets[0];
}

/** The rows of a saved Excel report: the values of the filled cells, merged cells once. */
async function savedRows(name) {
  const rows = [];
  (await savedSheet(name)).eachRow((row) => {
    const values = [];
    row.eachCell((cell) => {
      const repeated = cell.isMerged && cell.master.address !== cell.address;
      if (!repeated && cell.value !== '' && cell.value !== null) {
        values.push(withoutMarks(cell.value));
      }
    });
    rows.push(values);
  });
  return rows;
}

/** The text of the saved Word report. */
async function savedText() {
  const zip = new PizZip(fs.readFileSync(await save('report.docx')));
  const texts = zip
    .file('word/document.xml')
    .asText()
    .matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g);
  return [...texts].map((match) => withoutMarks(match[1]));
}

const add = (transaction) =>
  ctx.invoke('transactions:add', { payment_method: 'CASH', account_id: 1, ...transaction });

const donation = (amount, date, voucher) =>
  add({
    type: 'INCOME',
    category: 'التبرعات النقدية',
    receipt_type: 'تبرع',
    amount,
    transaction_date: date,
    voucher_number: voucher,
  });

const expense = (amount, date, voucher) =>
  add({
    type: 'EXPENSE',
    category: 'كراء وفواتير',
    amount,
    transaction_date: date,
    voucher_number: voucher,
  });

const donatedGoods = (name, quantity, unitValue, date) =>
  ctx.invoke('inventory:add-in-kind', {
    transaction: {
      type: 'INCOME',
      category: 'التبرعات العينية',
      amount: quantity * unitValue,
      transaction_date: date,
      description: JSON.stringify({
        item_name: name,
        category: 'أثاث',
        quantity,
        unit_value: unitValue,
        condition: 'New',
        total_value: quantity * unitValue,
      }),
      payment_method: 'CASH',
      voucher_number: '',
      account_id: 1,
      related_person_name: 'فاعل خير',
    },
    item: {
      item_name: name,
      category: 'أثاث',
      quantity,
      unit_value: unitValue,
      acquisition_date: date,
      acquisition_source: 'تبرع',
      condition_status: 'New',
    },
  });

/**
 * September: a donation of 500, October's opening cash.
 * October: donations of 100 and 50.250 on the same day, donated chairs worth 300, an expense of
 * 40.500 and fee payments of 200 and 60, the second given back on the 20th. A donation of 450 and
 * an expense of 430 were entered by mistake and deleted.
 * November: a donation of 70, outside the period.
 */
beforeEach(async () => {
  ctx.today(2026, 9, 10);
  ctx.branchFees(0, 400);
  const student = await ctx.addStudent();
  await donation(500, '2026-09-10', '5');

  ctx.today(2026, 10, 5);
  await donation(100, '2026-10-05', '11');
  await donation(50.25, '2026-10-05', '12');
  await donatedGoods('كراسي', 10, 30, '2026-10-07');
  await expense(40.5, '2026-10-08', '7');
  for (const mistake of [
    await donation(450, '2026-10-08', '13'),
    await expense(430, '2026-10-08', '8'),
  ]) {
    await ctx.invoke('transactions:delete', mistake.id);
  }

  ctx.today(2026, 10, 9);
  await ctx.pay(student, 200, { receipt_number: '21' });
  await ctx.pay(student, 60, { receipt_number: '22' });
  const second = ctx.get("SELECT id FROM student_payments WHERE receipt_number = '22'");
  ctx.today(2026, 10, 20);
  await ctx.invoke('student-fees:refundPayment', { paymentId: second.id });

  ctx.today(2026, 11, 3);
  await donation(70, '2026-11-02', '14');
  // Reading and writing files needs the real clock.
  jest.useRealTimers();
});

afterEach(() => jest.restoreAllMocks());

test('the cash ledger file: one line per day and kind, and the cash after each', async () => {
  expect(await savedRows('cash-ledger.xlsx')).toEqual([
    ['أكتوبر 2026'],
    ['الرصيد بداية الشهر'],
    ['السيولة', 500],
    ['الرصيد البنكي', 0],
    ['المجموع', 500],
    ['رقم التسلسل', 'التاريخ', 'البيان', 'مداخيل', 'مصاريف', 'الرصيد', 'وثيقة الإثبات'],
    [1, '05/10/2026', 'تبرع', 150.25, 650.25, 'وصل إستلام أموال من عدد :011 إلى عدد 012'],
    [2, '08/10/2026', 'كراء وفواتير', 40.5, 609.75, 'إذن بالدفع عدد 7'],
    [3, '09/10/2026', 'رسوم الطلاب', 260, 869.75, 'وصل إستلام أموال من عدد :021 إلى عدد 022'],
    [4, '20/10/2026', 'استرجاع رسوم', 60, 809.75, '-'],
    ['> إلى 31/10/2026'],
    ['السيولة', 809.75],
    ['الرصيد البنكي', 0],
    ['المجموع', 809.75],
  ]);
});

test('the financial summary file: the totals and the lines that make them up', async () => {
  expect(await savedRows('summary.xlsx')).toEqual([
    ['الرابطة الوطنية للقرآن الكريم'],
    ['الفرع المحلي'],
    ['التقرير المالي'],
    ['للفترة الممتدة بين 1/10/2026 و 31/10/2026'],
    ['السيولة بتاريخ 1/10/2026', '500.000 د.ت'],
    ['مجموع المداخيل', '710.250 د.ت'],
    ['منها تبرعات عينية (لا تدخل في السيولة)', '300.000 د.ت'],
    ['مجموع المصاريف', '100.500 د.ت'],
    ['السيولة بتاريخ 31/10/2026', '809.750 د.ت'],
    ['التفصيل:'],
    ['المداخيل:'],
    ['التبرعات العينية (300.000 د.ت)، رسوم الطلاب (260.000 د.ت)، تبرع (150.250 د.ت)'],
    ['المصاريف:'],
    ['البيان', 'المبلغ'],
    ['استرجاع رسوم', '60.000 د.ت'],
    ['كراء وفواتير', '40.500 د.ت'],
  ]);
});

test('the financial summary file is laid out to be printed', async () => {
  const sheet = await savedSheet('summary.xlsx');
  const cell = (start) => {
    let found;
    sheet.eachRow((row) => {
      const first = row.getCell(1);
      if (String(first.value).startsWith(start)) found = first;
    });
    return found;
  };

  expect(cell('التقرير المالي').font).toMatchObject({ size: 16, bold: true });
  expect(cell('التقرير المالي').alignment).toMatchObject({ horizontal: 'center' });
  // One long line lists every income: without wrapping, the page shows only its beginning.
  expect(cell('التبرعات العينية (').alignment).toMatchObject({ wrapText: true });
});

test('the Word report: the same totals and lines', async () => {
  const text = await savedText();

  expect(text).toEqual(
    expect.arrayContaining([
      'التقرير المالي للفترة الممتدة بين 1/10/2026 و 31/10/2026',
      'السيولة بتاريخ 1/10/2026: 500.000 دينار',
      'مجموع المداخيل: 710.250 دينار',
      'منها تبرعات عينية (لا تدخل في السيولة): 300.000 دينار',
      'مجموع المصاريف: 100.500 دينار',
      'السيولة بتاريخ 31/10/2026: 809.750 دينار',
      'المداخيل: كل المداخيل متأتية من رسوم الطلاب، التبرعات النقدية، التبرعات العينية',
    ]),
  );
  // The table of expenses comes last.
  expect(text.slice(text.indexOf('البيان'))).toEqual([
    ...['البيان', 'المبلغ'],
    ...['استرجاع رسوم', '60.000 دينار'],
    ...['كراء وفواتير', '40.500 دينار'],
  ]);
});

test.each([
  ['cash-ledger.xlsx', 'فشل في إنشاء سجل المحاسبة'],
  ['inventory-ledger.xlsx', 'فشل في إنشاء سجل الجرد'],
  ['inventory-register.xlsx', 'فشل في إنشاء سجل الجرد'],
  ['summary.xlsx', 'فشل في إنشاء التقرير المالي'],
  ['report.docx', 'فشل في إنشاء التقرير المالي'],
])('%s: a file that cannot be written gives the reason in Arabic', async (name, failure) => {
  ctx.expectErrorLogs();
  answerSaveDialog(path.join(ctx.dir, 'no-such-folder', name));

  await expect(REPORTS[name](OCTOBER)).rejects.toThrow(`${failure}: الملف أو المجلد غير موجود.`);
});

test('the inventory files: the items, and the goods donated in the period', async () => {
  await ctx.invoke('inventory:add', {
    item_name: 'سبورات',
    category: 'أثاث',
    quantity: 3,
    unit_value: 12.255,
    acquisition_date: '2026-09-09',
    acquisition_source: 'شراء',
    condition_status: 'Good',
    notes: 'قاعة 1',
  });

  expect(await savedRows('inventory-ledger.xlsx')).toEqual([
    [
      'الأصول الملموسة',
      'التسمية',
      'تاريخ الإقتناء',
      'تكلفة الوحدة',
      'الكمية',
      'القيمة',
      'الملاحظات',
    ],
    // The category is written once, in a cell merged over its items.
    ['أثاث', 'سبورات', '09/09/2026', 12.255, 3, 36.765, 'قاعة 1'],
    ['كراسي', '07/10/2026', 30, 10, 300, '-'],
  ]);

  const register = await savedRows('inventory-register.xlsx');
  expect(register.slice(4)).toEqual([
    [1, 'سبورات', 'أثاث', 3, '12.255', '36.765', 'جيد', '9/9/2026', 'شراء', 'قاعة 1'],
    [2, 'كراسي', 'أثاث', 10, '30.000', '300.000', 'جديد', '7/10/2026', 'تبرع', '-'],
    ['التبرعات العينية خلال الفترة:'],
    ['كراسي', 'أثاث', 10, '30.000', '300.000', 'جديد', '7/10/2026', 'تبرع', 'فاعل خير'],
    ['القيمة الإجمالية:', '336.765', 'د.ت'],
  ]);
});

describe.each(Object.keys(REPORTS))('%s', (name) => {
  test('nothing is written when the save window is cancelled', async () => {
    const before = fs.readdirSync(ctx.dir);
    answerSaveDialog(undefined);

    expect(await REPORTS[name](OCTOBER)).toEqual({ cancelled: true });
    expect(fs.readdirSync(ctx.dir)).toEqual(before);
  });

  test('a file that cannot be written is reported, not announced as saved', async () => {
    ctx.expectErrorLogs();
    // A folder has that name.
    answerSaveDialog(fs.mkdtempSync(path.join(ctx.dir, 'folder-')));

    // In Arabic to the end: the system's own text, in English, goes to the log.
    await expect(REPORTS[name](OCTOBER)).rejects.toThrow(/^فشل في إنشاء[^A-Za-z]*$/);
  });
});
