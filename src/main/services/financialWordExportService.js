/**
 * @fileoverview Financial Word Document Export Service
 * @author Salim Elhani
 */

const { ipcMain, dialog } = require('electron');
// docx is loaded on the first report, not at start-up.
let docx;
const docxLib = () => (docx ??= require('docx'));
const fs = require('fs').promises;
const db = require('../../db/db');
const { error: logError } = require('../logger');
const { requireRoles } = require('../authMiddleware');
const { arabicReason } = require('../utils/arabicMessages');

/**
 * Format date to Arabic
 */
function formatDateArabic(dateStr) {
  const date = new Date(dateStr);
  return date.toLocaleDateString('ar-TN');
}

const { periodFigures, reportLabel } = require('./reportFigures');

/**
 * The figures of the Word report of a period: where the income came from, the income and
 * expenses per category, their totals, the part of the income that is in-kind donations and the
 * cash (without them) at the start and end of the period.
 * @param {{startDate: string, endDate: string}} period
 */
async function getWordReportData({ startDate, endDate }) {
  // Income sources only (no amounts)
  const incomeRaw = await db.allQuery(
    `SELECT DISTINCT category, receipt_type FROM transactions
     WHERE transaction_date BETWEEN ? AND ? AND type = 'INCOME' AND voided_at IS NULL
     AND category NOT IN ('معلوم الترسيم', 'معلوم شهري')`,
    [startDate, endDate],
  );

  // Fees paid in the period. payment_date holds a time: compare its day, or the period's last
  // day would be left out.
  const studentFees = await db.getQuery(
    `SELECT COUNT(*) as count FROM student_payments
     WHERE date(payment_date) BETWEEN ? AND ? AND voided_at IS NULL`,
    [startDate, endDate],
  );

  // Build income sources list (names only) - use Set to avoid duplicates
  const incomeSourcesSet = new Set();
  if (studentFees?.count > 0) {
    incomeSourcesSet.add('رسوم الطلاب');
  }
  incomeRaw.forEach((item) => {
    // The fees are named above, under one name
    if (item.category === 'Student Fees' || item.category === 'رسوم الطلاب') return;
    // Each income by its own type: a membership or an activity is no donation
    const source = reportLabel(item);
    incomeSourcesSet.add(source === 'تبرع' ? 'التبرعات النقدية' : source);
  });

  const byCategory = (type) =>
    db.allQuery(
      `SELECT category, SUM(amount) as total
       FROM transactions
       WHERE transaction_date BETWEEN ? AND ? AND type = ? AND voided_at IS NULL
       GROUP BY category`,
      [startDate, endDate, type],
    );

  return {
    incomeSources: Array.from(incomeSourcesSet),
    income: await byCategory('INCOME'),
    expenses: await byCategory('EXPENSE'),
    ...(await periodFigures(startDate, endDate)),
  };
}

/**
 * Generate Financial Report as Word Document
 */
async function generateFinancialReportWord(event, { period }) {
  try {
    console.log('[Word Export] Starting financial report generation...');
    console.log('[Word Export] Period:', period);
    const { startDate, endDate } = period;

    // Get settings
    console.log('[Word Export] Fetching settings...');
    const nationalName = await db.getQuery(
      "SELECT value FROM settings WHERE key = 'national_association_name'",
    );
    const regionalName = await db.getQuery(
      "SELECT value FROM settings WHERE key = 'regional_association_name'",
    );
    const localName = await db.getQuery(
      "SELECT value FROM settings WHERE key = 'local_branch_name'",
    );
    console.log('[Word Export] Settings fetched:', { nationalName, regionalName, localName });

    const orgName = nationalName?.value || 'الرابطة الوطنية للقرآن الكريم';
    const branchName = regionalName?.value || '';
    const schoolName = localName?.value || regionalName?.value || '';

    const {
      incomeSources,
      expenses,
      totalIncome,
      totalExpenses,
      inKindIncome,
      openingCash: startingBalance,
      closingCash: endingBalance,
    } = await getWordReportData({ startDate, endDate });

    // Show save dialog
    console.log('[Word Export] Showing save dialog...');
    const { filePath } = await dialog.showSaveDialog({
      title: 'حفظ التقرير المالي',
      defaultPath: `التقرير-المالي-${startDate}-${endDate}.docx`,
      filters: [{ name: 'ملفات Word', extensions: ['docx'] }],
    });

    if (!filePath) {
      console.log('[Word Export] User cancelled save dialog');
      return { cancelled: true };
    }
    console.log('[Word Export] File path selected:', filePath);

    // Create Word document
    console.log('[Word Export] Creating Word document...');
    const {
      Document,
      Paragraph,
      Table,
      TableRow,
      TableCell,
      WidthType,
      AlignmentType,
      Packer,
      TextRun,
    } = docxLib();
    const doc = new Document({
      styles: {
        default: {
          document: {
            run: {
              font: 'Traditional Arabic',
              size: 28,
              rightToLeft: true,
            },
            paragraph: {
              alignment: AlignmentType.RIGHT,
            },
          },
        },
      },
      sections: [
        {
          properties: {
            page: {
              margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
            },
          },
          children: [
            // Header with decorative border
            new Paragraph({
              text: '═'.repeat(60),
              alignment: AlignmentType.CENTER,
              spacing: { after: 200 },
            }),
            new Paragraph({
              children: [new TextRun({ text: orgName, bold: true, size: 32, rightToLeft: true })],
              alignment: AlignmentType.CENTER,
              spacing: { after: 100 },
            }),
            new Paragraph({
              children: [new TextRun({ text: branchName, size: 24, rightToLeft: true })],
              alignment: AlignmentType.CENTER,
              spacing: { after: 100 },
            }),
            new Paragraph({
              children: [new TextRun({ text: schoolName, size: 24, rightToLeft: true })],
              alignment: AlignmentType.CENTER,
              spacing: { after: 200 },
            }),
            new Paragraph({
              text: '═'.repeat(60),
              alignment: AlignmentType.CENTER,
              spacing: { after: 400 },
            }),

            // Report Title
            new Paragraph({
              children: [
                new TextRun({
                  text: `التقرير المالي للفترة الممتدة بين ${formatDateArabic(startDate)} و ${formatDateArabic(endDate)}`,
                  bold: true,
                  size: 28,
                  rightToLeft: true,
                }),
              ],
              alignment: AlignmentType.CENTER,
              spacing: { after: 400 },
            }),

            // Key Figures
            new Paragraph({
              children: [
                new TextRun({
                  text: `السيولة بتاريخ ${formatDateArabic(startDate)}: ${startingBalance.toFixed(3)} دينار`,
                  size: 28,
                  rightToLeft: true,
                }),
              ],
              alignment: AlignmentType.RIGHT,
              spacing: { after: 200 },
            }),
            new Paragraph({
              children: [
                new TextRun({
                  text: `مجموع المداخيل: ${totalIncome.toFixed(3)} دينار`,
                  size: 28,
                  rightToLeft: true,
                }),
              ],
              alignment: AlignmentType.RIGHT,
              spacing: { after: 200 },
            }),
            // Donated goods are income but not cash: say how much of the income they are.
            ...(inKindIncome > 0
              ? [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: `منها تبرعات عينية (لا تدخل في السيولة): ${inKindIncome.toFixed(3)} دينار`,
                        size: 28,
                        rightToLeft: true,
                      }),
                    ],
                    alignment: AlignmentType.RIGHT,
                    spacing: { after: 200 },
                  }),
                ]
              : []),
            new Paragraph({
              children: [
                new TextRun({
                  text: `مجموع المصاريف: ${totalExpenses.toFixed(3)} دينار`,
                  size: 28,
                  rightToLeft: true,
                }),
              ],
              alignment: AlignmentType.RIGHT,
              spacing: { after: 200 },
            }),
            new Paragraph({
              children: [
                new TextRun({
                  text: `السيولة بتاريخ ${formatDateArabic(endDate)}: ${endingBalance.toFixed(3)} دينار`,
                  bold: true,
                  size: 28,
                  rightToLeft: true,
                }),
              ],
              alignment: AlignmentType.RIGHT,
              spacing: { after: 400 },
            }),

            // Details Section
            new Paragraph({
              children: [
                new TextRun({
                  text: 'التفصيل',
                  bold: true,
                  underline: {},
                  size: 32,
                  rightToLeft: true,
                }),
              ],
              alignment: AlignmentType.RIGHT,
              spacing: { before: 400, after: 200 },
            }),

            // Income Description
            new Paragraph({
              children: [
                new TextRun({
                  text: 'المداخيل: كل المداخيل متأتية من ' + incomeSources.join('، '),
                  bold: true,
                  size: 28,
                  rightToLeft: true,
                }),
              ],
              alignment: AlignmentType.RIGHT,
              spacing: { after: 200 },
            }),

            new Paragraph({
              text: '',
              spacing: { after: 300 },
            }),

            // Expense Description
            new Paragraph({
              children: [
                new TextRun({
                  text: 'المصاريف: تنقسم المصاريف كما يلي:',
                  bold: true,
                  size: 28,
                  rightToLeft: true,
                }),
              ],
              alignment: AlignmentType.RIGHT,
              spacing: { after: 200 },
            }),

            // Expense Table
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: [
                new TableRow({
                  children: [
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [
                            new TextRun({
                              text: 'البيان',
                              bold: true,
                              size: 28,
                              rightToLeft: true,
                            }),
                          ],
                          alignment: AlignmentType.CENTER,
                        }),
                      ],
                      width: { size: 70, type: WidthType.PERCENTAGE },
                    }),
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [
                            new TextRun({
                              text: 'المبلغ',
                              bold: true,
                              size: 28,
                              rightToLeft: true,
                            }),
                          ],
                          alignment: AlignmentType.CENTER,
                        }),
                      ],
                      width: { size: 30, type: WidthType.PERCENTAGE },
                    }),
                  ],
                }),
                ...expenses.map(
                  (item) =>
                    new TableRow({
                      children: [
                        new TableCell({
                          children: [
                            new Paragraph({
                              children: [
                                new TextRun({ text: item.category, size: 28, rightToLeft: true }),
                              ],
                              alignment: AlignmentType.RIGHT,
                            }),
                          ],
                        }),
                        new TableCell({
                          children: [
                            new Paragraph({
                              children: [
                                new TextRun({
                                  text: `${item.total.toFixed(3)} دينار`,
                                  size: 28,
                                  rightToLeft: true,
                                }),
                              ],
                              alignment: AlignmentType.CENTER,
                            }),
                          ],
                        }),
                      ],
                    }),
                ),
              ],
            }),
          ],
        },
      ],
    });

    // Write file
    console.log('[Word Export] Converting document to buffer...');
    const buffer = await Packer.toBuffer(doc);
    console.log('[Word Export] Writing file to disk...');
    await fs.writeFile(filePath, buffer);
    console.log('[Word Export] File written successfully!');

    return { success: true, filePath };
  } catch (error) {
    console.error('[Word Export] ERROR:', error);
    console.error('[Word Export] Error stack:', error.stack);
    logError('Error generating financial report Word:', error);
    throw new Error(`فشل في إنشاء التقرير المالي: ${arabicReason(error)}`);
  }
}

/**
 * Register Financial Word Export Handlers
 */
function registerFinancialWordExportHandlers() {
  ipcMain.handle(
    'financial-export:word-report',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(generateFinancialReportWord),
  );
}

module.exports = {
  registerFinancialWordExportHandlers,
  getWordReportData,
};
