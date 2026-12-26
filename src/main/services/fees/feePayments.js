/**
 * @fileoverview Records, voids and refunds fee payments, with their income transaction and credit.
 */

const db = require('../../../db/db');
const { getUserIdForEvent } = require('../../sessionManager');
const { log, error: logError } = require('../../logger');
const { toLocalISODate, toLocalISODateTime } = require('../../utils/dates');
const {
  INVALID_ACADEMIC_YEAR_MESSAGE,
  canonicalAcademicYear,
} = require('../../utils/academicYear');
const { toMillimes, fromMillimes } = require('../../utils');
const { notifyFinancialDataChanged } = require('../financialEvents');
const { getSetting, getConfiguredAcademicYear } = require('./academicYears');
const { billingOrder } = require('./feeRules');
const { validate500TndRule } = require('../cashRule');

const INVALID_PAYMENT_AMOUNT_MESSAGE = 'المبلغ يجب أن يكون مليماً واحداً (0.001 د.ت) على الأقل.';

const INVALID_PAYMENT_DATE_MESSAGE =
  'تاريخ الدفع غير صالح: اكتبه سنة-شهر-يوم (2026-09-15)، ولا يمكن أن يكون بعد اليوم.';

const INVALID_PAYMENT_ACCOUNT_MESSAGE = 'الحساب المالي المختار غير موجود أو غير نشط.';

// «الخزينة», the account a payment goes to when none is chosen.
const CASH_ACCOUNT_ID = 1;

/**
 * The day a payment was received, 'YYYY-MM-DD': the given one (a real day, not after today),
 * or today when none is given. A receipt written earlier is recorded on its own day.
 * @param {string|null|undefined} paymentDate
 * @returns {string}
 */
function resolvePaymentDay(paymentDate) {
  const today = toLocalISODate();
  if (paymentDate === null || paymentDate === undefined || paymentDate === '') return today;
  const match =
    typeof paymentDate === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(paymentDate) : null;
  const isCalendarDay =
    !!match &&
    new Date(Date.UTC(+match[1], +match[2] - 1, +match[3])).toISOString().slice(0, 10) ===
      paymentDate;
  if (!isCalendarDay || paymentDate > today) throw new Error(INVALID_PAYMENT_DATE_MESSAGE);
  return paymentDate;
}

/**
 * The academic year a payment settles: "YYYY-YYYY" (also typed "YYYY/YYYY"), or the current
 * one when none is given. Anything else is refused: a year no charge has would turn the whole
 * payment into credit, hidden from every year's history.
 * @param {string|null|undefined} academicYear
 * @returns {Promise<string>}
 */
async function resolvePaymentAcademicYear(academicYear) {
  if (academicYear === null || academicYear === undefined || academicYear === '') {
    return getConfiguredAcademicYear();
  }
  const year = canonicalAcademicYear(academicYear);
  if (!year) throw new Error(INVALID_ACADEMIC_YEAR_MESSAGE);
  return year;
}

/** Refuses a receipt number already used by any income that is not voided. */
async function assertReceiptNumberIsFree(receipt_number) {
  log(`[PAYMENT_RECEIPT] Validating receipt number: ${receipt_number}`);
  // Check payments table
  const existingPayment = await db.getQuery('SELECT id FROM payments WHERE receipt_number = ?', [
    receipt_number,
  ]);

  // Check donations table
  const existingDonation = await db.getQuery('SELECT id FROM donations WHERE receipt_number = ?', [
    receipt_number,
  ]);

  // Check student_payments table. A voided payment frees its receipt number for the
  // corrected entry (it stays on the voided row for history).
  const existingStudentPayment = await db.getQuery(
    'SELECT id FROM student_payments WHERE receipt_number = ? AND voided_at IS NULL',
    [receipt_number],
  );

  // Check unified transactions table (receipts are stored in voucher_number)
  const existingTransaction = await db.getQuery(
    'SELECT id FROM transactions WHERE voucher_number = ? AND voided_at IS NULL',
    [receipt_number],
  );

  if (existingPayment || existingDonation || existingStudentPayment || existingTransaction) {
    log(
      `[PAYMENT_RECEIPT] Duplicate receipt found - existingPayment: ${!!existingPayment}, existingDonation: ${!!existingDonation}, existingStudentPayment: ${!!existingStudentPayment}, existingTransaction: ${!!existingTransaction}`,
    );
    throw new Error('DUPLICATE_RECEIPT');
  }
  log(`[PAYMENT_RECEIPT] Receipt validation passed`);
}

/** Stores the payment itself; returns its id. */
async function insertPayment(paymentDetails, { paymentAmount, paymentDay, academicYear }) {
  const {
    student_id,
    payment_method,
    payment_type,
    notes,
    check_number,
    receipt_number,
    class_id,
    sponsor_name,
    sponsor_phone,
  } = paymentDetails;
  log(`[PAYMENT_DB] Creating payment record...`);
  const paymentResult = await db.runQuery(
    `
  INSERT INTO student_payments (student_id, amount, payment_method, payment_type, academic_year, notes, check_number, receipt_number, class_id, sponsor_name, sponsor_phone, payment_date)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`,
    [
      student_id,
      paymentAmount,
      payment_method,
      payment_type || 'رسوم الطلاب',
      academicYear,
      notes,
      check_number,
      receipt_number,
      class_id,
      sponsor_name,
      sponsor_phone,
      // The day received, at the local time it is recorded (CURRENT_TIMESTAMP would be UTC).
      `${paymentDay} ${toLocalISODateTime().slice(11)}`,
    ],
  );

  const studentPaymentId = paymentResult.id;
  log(`[PAYMENT_DB] Payment record created with ID: ${studentPaymentId}`);
  return studentPaymentId;
}

/**
 * Pays what it can of a charge from the student's credit, oldest first, and takes it off
 * `creditPool`.
 * @returns {Promise<number>} the millimes paid
 */
async function spendCredit(creditPool, chargeBalance, charge, studentPaymentId) {
  let spent = 0;
  for (const credit of creditPool) {
    if (spent >= chargeBalance) break;
    if (credit.available <= 0) continue;

    const creditToApply = Math.min(chargeBalance - spent, credit.available);
    if (creditToApply > 0) {
      await db.runQuery(
        `
      UPDATE student_fee_charges
      SET amount_paid = ?
      WHERE id = ?
    `,
        [fromMillimes(credit.available - creditToApply), credit.id],
      );
      // Record the credit this payment used as a negative breakdown row on the credit
      // charge, so deleting or refunding the payment gives the credit back (the
      // reversal subtracts each breakdown amount from its charge).
      await db.runQuery(
        `
      INSERT INTO student_payment_breakdown (student_payment_id, student_fee_charge_id, amount)
      VALUES (?, ?, ?)
    `,
        [studentPaymentId, credit.id, -fromMillimes(creditToApply)],
      );
      credit.available -= creditToApply;
      spent += creditToApply;
      log(
        `[PAYMENT_CREDIT] Applied ${fromMillimes(creditToApply)} of credit from charge ${credit.id} to charge ${charge.id}`,
      );
    }
  }
  return spent;
}

/**
 * Applies a payment to the student's outstanding charges, oldest first, each from existing credit
 * and then from the new money. Only charges of the payment's academic year are settled: arrears
 * from earlier years are kept apart and paid with a payment recorded for that year.
 * @returns {Promise<number>} the millimes left over
 */
async function settleCharges(
  studentPaymentId,
  { student_id, class_id },
  amountMillimes,
  academicYear,
) {
  log(`[PAYMENT_CREDIT] Checking for existing credit for student ${student_id}...`);
  const existingCreditCharges = await db.allQuery(
    `
  SELECT * FROM student_fee_charges
  WHERE student_id = ? AND fee_type = 'CREDIT' AND amount_paid > 0
  ORDER BY created_at ASC
`,
    [student_id],
  );

  log(`[PAYMENT_CREDIT] Found ${existingCreditCharges.length} credit charges`);
  // Cash still to apply, in millimes.
  let remainingMillimes = amountMillimes;

  // Track available credit in millimes (decremented as it is applied to charges). A float
  // residue stored as credit before amounts were counted in millimes is no credit.
  const creditPool = existingCreditCharges.map((c) => ({
    id: c.id,
    available: toMillimes(c.amount_paid),
  }));

  log(
    `[PAYMENT_CHARGES] Applying payment of ${fromMillimes(amountMillimes)} to outstanding charges...`,
  );
  const outstandingCharges = await db.allQuery(
    `
  SELECT * FROM student_fee_charges
  WHERE student_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID') AND fee_type != 'CREDIT'
    AND academic_year = ? AND cancelled_at IS NULL
  ORDER BY due_date ASC, created_at ASC
`,
    [student_id, academicYear],
  );
  const startMonth =
    Number.parseInt((await getSetting('academic_year_start_month')) || '9', 10) || 9;
  const chargesInBillingOrder = billingOrder(outstandingCharges, startMonth);

  // class_id-aware allocation: when a class is specified, satisfy that
  // class's charges first (oldest first), then fall back to remaining charges.
  const outstandingChargesSorted = class_id
    ? [
        ...chargesInBillingOrder.filter((c) => Number(c.related_class_id) === Number(class_id)),
        ...chargesInBillingOrder.filter((c) => Number(c.related_class_id) !== Number(class_id)),
      ]
    : chargesInBillingOrder;

  log(
    `[PAYMENT_CHARGES] Found ${outstandingCharges.length} outstanding charges to apply payment to`,
  );

  for (const charge of outstandingChargesSorted) {
    if (remainingMillimes <= 0 && creditPool.every((c) => c.available <= 0)) break;

    // In millimes: charges stored before amounts were rounded can carry a float residue.
    const paidMillimes = toMillimes(charge.amount_paid);
    const chargeMillimes = toMillimes(charge.amount);
    const chargeBalance = chargeMillimes - paidMillimes;
    if (chargeBalance <= 0) continue;

    // Existing credit first, then the new cash payment.
    const fromCredit = await spendCredit(creditPool, chargeBalance, charge, studentPaymentId);
    const fromCash = Math.min(remainingMillimes, chargeBalance - fromCredit);
    const appliedToCharge = fromCredit + fromCash;

    if (appliedToCharge <= 0) continue;

    log(
      `[PAYMENT_CHARGES] Applying ${fromMillimes(appliedToCharge)} to charge ${charge.id} (${charge.description}) - balance was ${fromMillimes(chargeBalance)} (credit: ${fromMillimes(fromCredit)}, cash: ${fromMillimes(fromCash)})`,
    );

    // Create a breakdown record for the total applied (credit + cash)
    await db.runQuery(
      `
    INSERT INTO student_payment_breakdown (student_payment_id, student_fee_charge_id, amount)
    VALUES (?, ?, ?)
  `,
      [studentPaymentId, charge.id, fromMillimes(appliedToCharge)],
    );

    // Update the charge record
    const newPaidMillimes = paidMillimes + appliedToCharge;
    const newStatus = newPaidMillimes >= chargeMillimes ? 'PAID' : 'PARTIALLY_PAID';

    await db.runQuery(
      `
    UPDATE student_fee_charges
    SET amount_paid = ?, status = ?
    WHERE id = ?
  `,
      [fromMillimes(newPaidMillimes), newStatus, charge.id],
    );

    remainingMillimes -= fromCash;
    log(
      `[PAYMENT_CHARGES] Charge ${charge.id} updated. New status: ${newStatus}, remaining cash to apply: ${fromMillimes(remainingMillimes)}`,
    );
  }
  return remainingMillimes;
}

/** Keeps what the charges did not need as credit for the student's future charges. */
async function storeOverpayment(
  studentPaymentId,
  student_id,
  remainingMillimes,
  { paymentDay, academicYear },
) {
  const creditAmount = fromMillimes(remainingMillimes);
  log(
    `[PAYMENT_OVERPAYMENT] Student ${student_id} overpaid by ${creditAmount}. Storing as credit.`,
  );

  // Update the payment record to reflect the credit amount (3 decimals, like the receipt)
  await db.runQuery(
    `
  UPDATE student_payments
  SET notes = COALESCE(notes, '') || ' | رصيد زائد: ' || ? || ' د.ت'
  WHERE id = ?
`,
    [creditAmount.toFixed(3), studentPaymentId],
  );

  // Create a special "credit" charge that can be applied to future charges
  // This ensures the credit appears in the student's balance calculations
  await db.runQuery(
    `
  INSERT INTO student_fee_charges (
    student_id,
    charge_date,
    due_date,
    fee_type,
    description,
    amount,
    amount_paid,
    status,
    academic_year,
    source_payment_id
  ) VALUES (?, ?, ?, 'CREDIT', ?, ?, ?, 'PAID', ?, ?)
`,
    [
      student_id,
      paymentDay, // charge_date
      paymentDay, // due_date (immediate)
      `رصيد زائد من دفعة سابقة (${creditAmount.toFixed(3)} د.ت)`,
      0, // amount (credit has no charge amount)
      creditAmount, // amount_paid (the credit amount)
      academicYear,
      studentPaymentId,
    ],
  );
  log(`[PAYMENT_OVERPAYMENT] Credit charge created for ${creditAmount}`);
}

/** The payment as income: the account's balance, the transaction, and the link between the two. */
async function recordIncome(
  studentPaymentId,
  { student_id, payment_type, payment_method, check_number, receipt_number, account_id },
  { paymentAmount, paymentDay, createdByUserId },
) {
  log(`[PAYMENT_TRANSACTION] Creating transaction record...`);
  const student = await db.getQuery('SELECT name, matricule FROM students WHERE id = ?', [
    student_id,
  ]);

  const paymentTypeMap = {
    CUSTOM: 'دفعة مخصصة',
    MONTHLY: 'رسوم شهرية',
    ANNUAL: 'رسوم سنوية',
    SPECIAL: 'رسوم خاصة',
  };
  const paymentTypeAr = paymentTypeMap[payment_type] || payment_type || 'رسوم';
  const studentName = student ? student.name : 'الطالب';
  const transactionDescription = `دفعة رسوم من الطالب: ${studentName} - ${paymentTypeAr}`;
  const targetAccountId = account_id ? Number(account_id) : CASH_ACCOUNT_ID;

  // Income into an account that does not exist (or is closed) would be in no balance.
  const { changes: accountsCredited } = await db.runQuery(
    'UPDATE accounts SET current_balance = current_balance + ? WHERE id = ? AND is_active = 1',
    [paymentAmount, targetAccountId],
  );
  if (accountsCredited !== 1) {
    throw Object.assign(new Error(INVALID_PAYMENT_ACCOUNT_MESSAGE), { userFacing: true });
  }

  const transactionResult = await db.runQuery(
    `
  INSERT INTO transactions (type, category, amount, transaction_date, description, payment_method, check_number, voucher_number, receipt_type, account_id, related_person_name, related_entity_type, related_entity_id, created_by_user_id, requires_dual_signature)
  VALUES ('INCOME', 'رسوم الطلاب', ?, ?, ?, ?, ?, ?, 'fee_payment', ?, ?, 'Student', ?, ?, ?)
`,
    [
      paymentAmount,
      paymentDay,
      transactionDescription,
      payment_method,
      check_number,
      receipt_number,
      targetAccountId,
      studentName,
      student_id,
      createdByUserId,
      // Like any transaction above 500 TND (financialHandlers).
      paymentAmount > 500 ? 1 : 0,
    ],
  );

  // Link the transaction to the payment
  await db.runQuery('UPDATE student_payments SET transaction_id = ? WHERE id = ?', [
    transactionResult.id,
    studentPaymentId,
  ]);
}

/**
 * Records a payment for a student, with the rules of any other income: the 500 TND cash limit
 * (and a second signature above 500 TND), an active account, and the day it was received.
 * @param {object} event The IPC event object (null when the Excel import records it).
 * @param {object} paymentDetails The details of the payment, already validated.
 * @param {{userId?: number|null}} [options] who records it, when there is no IPC event.
 * @returns {Promise<object>} The newly created student payment record.
 */
async function recordStudentPayment(event, paymentDetails, { userId } = {}) {
  const { student_id, amount, payment_method, academic_year, receipt_number, payment_date } =
    paymentDetails;

  log(
    `[PAYMENT_START] Recording payment for student ${student_id}, amount: ${amount}, method: ${payment_method}`,
  );

  // Counted in whole millimes from here on, so splitting the payment leaves no residue.
  const amountMillimes = toMillimes(amount);
  if (amountMillimes <= 0) throw new Error(INVALID_PAYMENT_AMOUNT_MESSAGE);
  const paymentAmount = fromMillimes(amountMillimes);
  // Tunisian law 2011-88 art. 37, as for any other income (financialHandlers).
  validate500TndRule(paymentAmount, payment_method);
  const recorded = {
    paymentAmount,
    paymentDay: resolvePaymentDay(payment_date),
    academicYear: await resolvePaymentAcademicYear(academic_year),
    createdByUserId: userId ?? getUserIdForEvent(event),
  };

  try {
    log(`[PAYMENT_DB] Starting transaction...`);
    const studentPaymentId = await db.withTransaction(async () => {
      log(`[PAYMENT_DB] Transaction started successfully`);

      const payer = await db.getQuery('SELECT deleted_at FROM students WHERE id = ?', [student_id]);
      if (payer && payer.deleted_at) throw new Error('DELETED_STUDENT');

      if (receipt_number) await assertReceiptNumberIsFree(receipt_number);

      const studentPaymentId = await insertPayment(paymentDetails, recorded);
      const remainingMillimes = await settleCharges(
        studentPaymentId,
        paymentDetails,
        amountMillimes,
        recorded.academicYear,
      );
      // At least one millime: a smaller residue is no credit.
      if (remainingMillimes > 0) {
        await storeOverpayment(studentPaymentId, student_id, remainingMillimes, recorded);
      }
      await recordIncome(studentPaymentId, paymentDetails, recorded);

      log(`[PAYMENT_COMMIT] Committing transaction...`);
      return studentPaymentId;
    });
    log(`[PAYMENT_SUCCESS] Payment recorded successfully with ID: ${studentPaymentId}`);

    // Notify all renderer processes about data change
    const { BrowserWindow } = require('electron');
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send('financial-data-changed');
    });

    return await db.getQuery('SELECT * FROM student_payments WHERE id = ?', [studentPaymentId]);
  } catch (error) {
    process.stderr.write((error && error.stack ? error.stack : String(error)) + '\n');
    logError('Error in recordStudentPayment:', error);
    if (error.userFacing) throw new Error(error.message);
    if (error.message === 'DUPLICATE_RECEIPT') {
      throw new Error('رقم الوصل الذي أدخلته موجود بالفعل. يرجى استخدام رقم وصل جديد.');
    }
    if (error.message === 'DELETED_STUDENT') {
      throw new Error('هذا الطالب محذوف. استعِده أولاً لتسجيل دفعة له.');
    }
    throw new Error('فشل في تسجيل الدفعة. يرجى المحاولة مرة أخرى.');
  }
}

const ALREADY_VOIDED_MESSAGE = 'هذه الدفعة ملغاة بالفعل.';

const CREDIT_USED_MESSAGE =
  'لا يمكن إلغاء أو استرجاع هذه الدفعة لأن رصيدها الزائد استُعمل في دفعة لاحقة. ألغِ الدفعة اللاحقة أولاً.';

/**
 * Throws when the overpayment credit a payment created has already been used by a later
 * payment. Reversing it would leave that later payment's charges paid with money that no
 * longer exists; the later payment has to be reversed first (which gives the credit back).
 * @param {number} paymentId - student_payments row about to be deleted or refunded
 */
async function assertCreditNotUsed(paymentId) {
  const used = await db.getQuery(
    `SELECT b.id FROM student_payment_breakdown b
     JOIN student_fee_charges c ON c.id = b.student_fee_charge_id
     WHERE c.source_payment_id = ? AND b.student_payment_id != ?
     LIMIT 1`,
    [paymentId, paymentId],
  );
  if (used) throw new Error(CREDIT_USED_MESSAGE);
}

// Takes one breakdown row of a reversed payment off its charge (params: amount ×3, charge id).
// What stays paid is rounded to the millime and the status follows from it, so a charge paid
// in parts and voided in full is unpaid with 0 paid, not "partly paid" with 8.9e-16.
const REVERSE_BREAKDOWN_SQL = `UPDATE student_fee_charges
   SET amount_paid = MAX(ROUND(amount_paid - ?, 3), 0),
       status = CASE
         WHEN ROUND(amount_paid - ?, 3) >= ROUND(amount, 3) THEN 'PAID'
         WHEN ROUND(amount_paid - ?, 3) > 0 THEN 'PARTIALLY_PAID'
         ELSE 'UNPAID'
       END
   WHERE id = ?`;

/**
 * Voids a student payment ("delete" in the UI), atomically. The payment and its transaction
 * stay in history marked voided; they no longer count anywhere. Reverses the charge
 * amount_paid/status, the breakdown rows, the overpayment credit created by this payment and
 * the account balance.
 * @param {number} paymentId - student_payments row to void
 * @param {number|null} [userId] - acting user id
 * @returns {Promise<{success: boolean, message: string}>}
 */
async function deleteStudentPayment(paymentId, userId = null) {
  try {
    const result = await db.withTransaction(async () => {
      const payment = await db.getQuery('SELECT * FROM student_payments WHERE id = ?', [paymentId]);
      if (!payment) throw new Error('الدفعة غير موجودة');
      if (payment.voided_at) throw new Error(ALREADY_VOIDED_MESSAGE);
      if (payment.refunded) throw new Error('لا يمكن حذف دفعة مسترجعة');
      await assertCreditNotUsed(paymentId);

      // 1. Reverse the charges this payment paid toward
      const breakdowns = await db.allQuery(
        'SELECT student_fee_charge_id, amount FROM student_payment_breakdown WHERE student_payment_id = ?',
        [paymentId],
      );
      for (const breakdown of breakdowns) {
        await db.runQuery(REVERSE_BREAKDOWN_SQL, [
          breakdown.amount,
          breakdown.amount,
          breakdown.amount,
          breakdown.student_fee_charge_id,
        ]);
      }

      // 2. Remove the breakdown rows
      await db.runQuery('DELETE FROM student_payment_breakdown WHERE student_payment_id = ?', [
        paymentId,
      ]);

      // 3. Remove the overpayment credit this payment created
      await db.runQuery('DELETE FROM student_fee_charges WHERE source_payment_id = ?', [paymentId]);

      const voidedAt = toLocalISODateTime();

      // 4. Void the linked INCOME transaction and reverse the account balance
      if (payment.transaction_id) {
        const txn = await db.getQuery(
          'SELECT amount, account_id, type, voided_at FROM transactions WHERE id = ?',
          [payment.transaction_id],
        );
        if (txn && !txn.voided_at) {
          if (txn.type === 'INCOME') {
            await db.runQuery(
              'UPDATE accounts SET current_balance = current_balance - ? WHERE id = ?',
              [txn.amount, txn.account_id],
            );
          }
          await db.runQuery('UPDATE transactions SET voided_at = ?, voided_by = ? WHERE id = ?', [
            voidedAt,
            userId,
            payment.transaction_id,
          ]);
        }
      }

      // 5. Void the payment record (kept for history)
      await db.runQuery('UPDATE student_payments SET voided_at = ?, voided_by = ? WHERE id = ?', [
        voidedAt,
        userId,
        paymentId,
      ]);

      return { success: true, message: 'تم إلغاء الدفعة بنجاح' };
    });

    notifyFinancialDataChanged();
    return result;
  } catch (error) {
    logError('Error deleting student payment:', error);
    if (
      error.message === 'الدفعة غير موجودة' ||
      error.message === 'لا يمكن حذف دفعة مسترجعة' ||
      error.message === ALREADY_VOIDED_MESSAGE ||
      error.message === CREDIT_USED_MESSAGE
    ) {
      throw error;
    }
    throw new Error('فشل في إلغاء الدفعة');
  }
}

/**
 * Refunds a student payment: reverses the charges/credit/balance the same way
 * a delete would, but keeps the payment in the audit trail marked as refunded
 * and records an EXPENSE reversal transaction. Atomic.
 * @param {number} paymentId - student_payments row to refund
 * @param {number|null} userId - acting user id
 * @returns {Promise<{success: boolean, message: string}>}
 */
async function refundStudentPayment(paymentId, userId = null) {
  try {
    const result = await db.withTransaction(async () => {
      const payment = await db.getQuery('SELECT * FROM student_payments WHERE id = ?', [paymentId]);
      if (!payment) throw new Error('الدفعة غير موجودة');
      if (payment.voided_at) throw new Error(ALREADY_VOIDED_MESSAGE);
      if (payment.refunded) throw new Error('الدفعة مسترجعة بالفعل');
      await assertCreditNotUsed(paymentId);

      // 1. Reverse the charges this payment paid toward
      const breakdowns = await db.allQuery(
        'SELECT student_fee_charge_id, amount FROM student_payment_breakdown WHERE student_payment_id = ?',
        [paymentId],
      );
      for (const breakdown of breakdowns) {
        await db.runQuery(REVERSE_BREAKDOWN_SQL, [
          breakdown.amount,
          breakdown.amount,
          breakdown.amount,
          breakdown.student_fee_charge_id,
        ]);
      }

      // 2. Remove the breakdown rows
      await db.runQuery('DELETE FROM student_payment_breakdown WHERE student_payment_id = ?', [
        paymentId,
      ]);

      // 3. Remove the overpayment credit this payment created
      await db.runQuery('DELETE FROM student_fee_charges WHERE source_payment_id = ?', [paymentId]);

      // 4. Reverse the account balance and record an EXPENSE reversal transaction
      if (payment.transaction_id) {
        const txn = await db.getQuery(
          'SELECT amount, account_id, type FROM transactions WHERE id = ?',
          [payment.transaction_id],
        );
        if (txn && txn.type === 'INCOME') {
          await db.runQuery(
            'UPDATE accounts SET current_balance = current_balance - ? WHERE id = ?',
            [txn.amount, txn.account_id],
          );
          await db.runQuery(
            `INSERT INTO transactions
             (type, category, amount, transaction_date, description, payment_method, receipt_type, account_id, related_entity_type, related_entity_id, created_by_user_id)
             VALUES ('EXPENSE', 'استرجاع رسوم', ?, ?, ?, ?, 'fee_payment', ?, 'Student', ?, ?)`,
            [
              txn.amount,
              toLocalISODate(),
              `استرجاع دفعة #${paymentId}`,
              payment.payment_method,
              txn.account_id,
              payment.student_id,
              userId,
            ],
          );
        }
      }

      // 5. Keep the payment row but mark it refunded
      await db.runQuery('UPDATE student_payments SET refunded = 1 WHERE id = ?', [paymentId]);

      return { success: true, message: 'تم استرجاع الدفعة بنجاح' };
    });

    notifyFinancialDataChanged();
    return result;
  } catch (error) {
    logError('Error refunding student payment:', error);
    if (
      error.message === 'الدفعة غير موجودة' ||
      error.message === 'الدفعة مسترجعة بالفعل' ||
      error.message === ALREADY_VOIDED_MESSAGE ||
      error.message === CREDIT_USED_MESSAGE
    ) {
      throw error;
    }
    throw new Error('فشل في استرجاع الدفعة');
  }
}

module.exports = {
  recordStudentPayment,
  deleteStudentPayment,
  refundStudentPayment,
};
