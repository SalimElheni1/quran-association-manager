/**
 * @fileoverview Records, changes and voids income and expenses, keeping the account balances and
 * the student fee records in step. The Excel import uses it too.
 */

const db = require('../../../db/db');
const { transactionValidationSchema } = require('../../validationSchemas');
const { invalidDataError } = require('../../utils/handlerData');
const { roundCurrency } = require('../../utils');
const { toLocalISODateTime } = require('../../utils/dates');
const { generateTransactionMatricule } = require('../matriculeService');
const { validate500TndRule } = require('../cashRule');
const feePayments = require('../fees/feePayments');
const { assertAccountUsable, updateAccountBalance } = require('./accounts');
const {
  isInKind,
  withoutPaymentIfInKind,
  requiresDualSignature,
  IN_KIND_LOCKED_MESSAGE,
  changesInKindItem,
} = require('./inKindRules');
const { takeDonatedItemOut } = require('./inKindStock');

/** The day a validated transaction_date is stored as ('YYYY-MM-DD'). */
const storedDay = (transactionDate) => new Date(transactionDate).toISOString().split('T')[0];

const DUPLICATE_VOUCHER_MESSAGE = 'رقم الوصل موجود مسبقاً. الرجاء استخدام رقم آخر';

/**
 * better-sqlite3 reports extended result codes (SQLITE_CONSTRAINT_UNIQUE), so match the prefix.
 * @param {Error} error
 * @returns {boolean}
 */
function isDuplicateVoucherError(error) {
  return (
    typeof error.code === 'string' &&
    error.code.startsWith('SQLITE_CONSTRAINT') &&
    error.message.includes('voucher_number')
  );
}

/** A refusal: its Arabic message is for the user, in the screens and in the Excel import. */
const refusal = (message) => Object.assign(new Error(message), { userFacing: true });

/** The refusal behind invalid data or a voucher number in use; any other error as it is. */
function asRefusal(error) {
  if (error.isJoi) return refusal(invalidDataError(error).message);
  if (isDuplicateVoucherError(error)) return refusal(DUPLICATE_VOUCHER_MESSAGE);
  return error;
}

/**
 * Records an income or expense and moves its account's balance, in one transaction: what the
 * income and expense screens (transactions:add) and the Excel import do.
 * @param {object} transaction - the transactions:add payload
 * @param {number|null} userId - who records it
 * @returns {Promise<number>} the new transaction's id
 * @throws {Error} a refusal (invalid data, cash limit, account, voucher number in use) has
 *   `userFacing: true` and an Arabic message; any other failure is thrown as it is
 */
async function addTransaction(transaction, userId) {
  try {
    return await db.withTransaction(async () => {
      const input = withoutPaymentIfInKind(transaction);
      // Validate 500 TND rule
      validate500TndRule(input.amount, input.payment_method);

      // Validate data
      const validatedData = await transactionValidationSchema.validateAsync(input, {
        abortEarly: false,
        stripUnknown: false,
      });
      await assertAccountUsable(validatedData.account_id);

      const transactionDay = storedDay(validatedData.transaction_date);
      const matricule = await generateTransactionMatricule(validatedData.type, transactionDay);

      // For in-kind donations, if voucher_number conflicts, make it unique by prefixing
      if (validatedData.category === 'التبرعات العينية' && validatedData.voucher_number) {
        const existing = await db.getQuery(
          'SELECT id FROM transactions WHERE voucher_number = ? AND voided_at IS NULL',
          [validatedData.voucher_number],
        );
        if (existing) {
          validatedData.voucher_number = `INK-${validatedData.voucher_number}-${Date.now()}`;
        }
      }

      // Insert transaction
      const sql = `
      INSERT INTO transactions (
        matricule, type, category, amount, transaction_date, description,
        payment_method, check_number, voucher_number, account_id,
        related_person_name, related_entity_type, related_entity_id,
        requires_dual_signature, created_by_user_id, receipt_type, donor_cin
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

      const insertResult = await db.runQuery(sql, [
        matricule,
        validatedData.type,
        validatedData.category,
        validatedData.amount,
        transactionDay,
        validatedData.description,
        validatedData.payment_method || null,
        validatedData.check_number || null,
        validatedData.voucher_number || null,
        validatedData.account_id,
        validatedData.related_person_name || null,
        validatedData.related_entity_type || null,
        validatedData.related_entity_id || null,
        requiresDualSignature(validatedData),
        userId,
        validatedData.receipt_type || null,
        validatedData.donor_cin || null,
      ]);

      // Update account balance
      await updateAccountBalance(
        validatedData.account_id,
        validatedData.type,
        validatedData.amount,
      );

      return insertResult.id;
    });
  } catch (error) {
    throw asRefusal(error);
  }
}

/**
 * Changes a transaction and moves its account's balance from the old amount to the new one.
 * @param {number} id
 * @param {object} transaction - the transactions:update payload
 * @throws {Error} a refusal has `userFacing: true` and an Arabic message, as addTransaction's
 */
async function updateTransaction(id, transaction) {
  try {
    await db.withTransaction(async () => {
      const input = withoutPaymentIfInKind(transaction);

      // Get old transaction to reverse balance
      const oldTransaction = await db.getQuery('SELECT * FROM transactions WHERE id = ?', [id]);
      if (!oldTransaction) {
        throw refusal('العملية المالية غير موجودة');
      }
      if (oldTransaction.voided_at) {
        throw refusal('لا يمكن تعديل عملية ملغاة.');
      }

      // Validate data
      const validatedData = await transactionValidationSchema.validateAsync(input, {
        abortEarly: false,
        stripUnknown: false,
      });
      const transactionDay = storedDay(validatedData.transaction_date);

      // An in-kind donation keeps what it shares with the item added to the inventory with it.
      if (changesInKindItem(oldTransaction, validatedData)) {
        throw refusal(IN_KIND_LOCKED_MESSAGE);
      }

      // A fee payment (or its refund) keeps what it shares with the student's fee records;
      // only its other details may be edited here.
      const { payment, isFeeRefund } = await findFeeLink(oldTransaction);
      if ((payment || isFeeRefund) && changesFeeRecord(oldTransaction, validatedData)) {
        throw refusal(FEE_LINKED_EDIT_MESSAGE);
      }

      // The cash limit applies to the amount and method being set: a transaction recorded
      // before the rule (or by the fees tab) can still have its other details corrected.
      if (changesPayment(oldTransaction, validatedData)) {
        validate500TndRule(validatedData.amount, validatedData.payment_method);
      }

      const accountChanged = Number(validatedData.account_id) !== Number(oldTransaction.account_id);
      await assertAccountUsable(validatedData.account_id, { allowInactive: !accountChanged });

      // Reverse old balance
      await updateAccountBalance(
        oldTransaction.account_id,
        oldTransaction.type,
        -oldTransaction.amount,
      );

      // An in-kind donation stays linked to the item it brought in, whatever the form sends.
      const link = isInKind(oldTransaction) ? oldTransaction : validatedData;

      // Update transaction
      const sql = `
      UPDATE transactions SET
        type = ?, category = ?, amount = ?, transaction_date = ?, description = ?,
        payment_method = ?, check_number = ?, voucher_number = ?, account_id = ?,
        related_person_name = ?, related_entity_type = ?, related_entity_id = ?,
        requires_dual_signature = ?, receipt_type = ?, donor_cin = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `;

      await db.runQuery(sql, [
        validatedData.type,
        validatedData.category,
        validatedData.amount,
        transactionDay,
        validatedData.description,
        validatedData.payment_method || null,
        validatedData.check_number || null,
        validatedData.voucher_number || null,
        validatedData.account_id,
        validatedData.related_person_name || null,
        link.related_entity_type || null,
        link.related_entity_id || null,
        requiresDualSignature(validatedData),
        validatedData.receipt_type || null,
        validatedData.donor_cin || null,
        id,
      ]);

      // Apply new balance using the validated (new) type, so an INCOME→EXPENSE
      // (or account change) edit reverses and re-applies with the correct sign.
      await updateAccountBalance(
        validatedData.account_id,
        validatedData.type,
        validatedData.amount,
      );
    });
  } catch (error) {
    throw asRefusal(error);
  }
}

const FEE_LINKED_MESSAGE =
  'هذه العملية مرتبطة برسوم الطلاب. عدّل المبلغ أو احذف الدفعة من تبويب رسوم الطلاب.';

const FEE_LINKED_EDIT_MESSAGE =
  'هذه العملية مرتبطة برسوم الطلاب: لا يُعدَّل منها هنا إلا الوصف واسم الشخص ورقم بطاقته. المبلغ والتاريخ والحساب والفئة ورقم الوصل وطريقة الدفع والطالب تُدار من تبويب رسوم الطلاب.';

const FEE_REFUND_CATEGORY = 'استرجاع رسوم';

// What a fee payment or refund shares with the student's fee records besides its money: the
// receipt (its number is the payment's receipt number), how it was paid and whose it is.
const FEE_RECORD_FIELDS = [
  'voucher_number',
  'payment_method',
  'check_number',
  'related_entity_type',
  'related_entity_id',
  'receipt_type',
];

const asText = (value) => (value === null || value === undefined ? '' : String(value));

/**
 * Whether an edit changes what a fee payment or refund shares with the student's fee records.
 * @param {object} oldTransaction - the stored transactions row
 * @param {object} newTransaction - the validated edit
 * @returns {boolean}
 */
function changesFeeRecord(oldTransaction, newTransaction) {
  return (
    newTransaction.type !== oldTransaction.type ||
    newTransaction.category !== oldTransaction.category ||
    roundCurrency(newTransaction.amount) !== roundCurrency(oldTransaction.amount) ||
    Number(newTransaction.account_id) !== Number(oldTransaction.account_id) ||
    storedDay(newTransaction.transaction_date) !==
      String(oldTransaction.transaction_date).slice(0, 10) ||
    FEE_RECORD_FIELDS.some(
      (field) => asText(newTransaction[field]) !== asText(oldTransaction[field]),
    )
  );
}

/** Whether an edit changes the amount or the payment method of a transaction. */
function changesPayment(oldTransaction, newTransaction) {
  return (
    roundCurrency(newTransaction.amount) !== roundCurrency(oldTransaction.amount) ||
    asText(newTransaction.payment_method) !== asText(oldTransaction.payment_method)
  );
}

/**
 * Finds the student fee record a transaction belongs to: the student_payments row of a fee
 * payment, or the refund of one (the 'استرجاع رسوم' EXPENSE the fees tab records). Changing
 * either transaction on its own would leave the student's charges, and the fee totals built
 * from student_payments, out of step with the account balance.
 * @param {object} transaction - transactions row
 * @returns {Promise<{payment: object|null, isFeeRefund: boolean}>}
 */
async function findFeeLink(transaction) {
  const payment = await db.getQuery(
    'SELECT id FROM student_payments WHERE transaction_id = ? AND voided_at IS NULL',
    [transaction.id],
  );
  // Nothing links a refund to its payment but what the fees tab wrote on it. Its type and
  // category cannot be edited, so they tell it apart; its receipt type, which earlier versions
  // let be cleared, does not.
  const isFeeRefund =
    transaction.type === 'EXPENSE' && transaction.category === FEE_REFUND_CATEGORY;
  return { payment: payment || null, isFeeRefund };
}

const ALREADY_VOIDED_MESSAGE = 'هذه العملية ملغاة بالفعل.';

/**
 * Voids a transaction ("delete" in the UI): the row stays in history marked voided, its amount
 * is taken back out of the account balance and it no longer counts in totals or reports. What an
 * in-kind donation brought in leaves the stock with it.
 * @param {number} transactionId
 * @param {number|null} userId - who voids it
 * @returns {Promise<{voidedFeePayment: boolean, stock?: object}>} `voidedFeePayment`: it was a fee
 *   payment, voided with its charges and credit; `stock`: what an in-kind donation took out of the
 *   inventory (see takeDonatedItemOut)
 */
async function voidTransaction(transactionId, userId) {
  const existing = await db.getQuery('SELECT * FROM transactions WHERE id = ?', [transactionId]);
  if (existing && existing.voided_at) {
    throw refusal(ALREADY_VOIDED_MESSAGE);
  }
  if (existing) {
    const { payment, isFeeRefund } = await findFeeLink(existing);
    if (isFeeRefund) {
      throw refusal(FEE_LINKED_MESSAGE);
    }
    if (payment) {
      // Void it the way the student fees tab does: charges, credit, balance and the
      // transaction are all reversed together.
      try {
        await feePayments.deleteStudentPayment(payment.id, userId);
      } catch (feeError) {
        throw refusal(feeError.message);
      }
      return { voidedFeePayment: true };
    }
  }

  const stock = await db.withTransaction(async () => {
    const transaction = await db.getQuery('SELECT * FROM transactions WHERE id = ?', [
      transactionId,
    ]);
    if (!transaction) {
      throw new Error('العملية المالية غير موجودة');
    }

    // Only the call that marks the row voided takes its amount out of the balance: another
    // void of the same transaction (a double click, a second window) changes nothing.
    const { changes } = await db.runQuery(
      'UPDATE transactions SET voided_at = ?, voided_by = ? WHERE id = ? AND voided_at IS NULL',
      [toLocalISODateTime(), userId, transactionId],
    );
    if (changes !== 1) {
      throw refusal(ALREADY_VOIDED_MESSAGE);
    }

    // Reverse balance
    await updateAccountBalance(transaction.account_id, transaction.type, -transaction.amount);
    return isInKind(transaction) ? takeDonatedItemOut(transaction, userId) : undefined;
  });
  return { voidedFeePayment: false, stock };
}

module.exports = {
  FEE_REFUND_CATEGORY,
  addTransaction,
  updateTransaction,
  voidTransaction,
};
