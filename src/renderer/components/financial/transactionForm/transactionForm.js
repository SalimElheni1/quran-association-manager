import { toDateInputValue, toLocalISODate } from '@renderer/utils/dates';
import { IN_KIND_CATEGORY, parseInKindDetails } from '@renderer/utils/inKindDonation';

export const CASH_DONATION_CATEGORY = 'التبرعات النقدية';
// «نوع المدخول» of a cash income. Keep in step with TRANSACTION_RECEIPT_TYPES in
// src/main/excelImport/transactionRow.js, which refuses any other in an imported file.
export const INCOME_TYPES = ['تبرع', 'انخراط', 'ترسيم شهري', 'نشاط'];
export const CASH_LIMIT_MESSAGE = 'المبالغ التي تتجاوز 500 دينار يجب أن تكون عبر شيك أو تحويل بنكي';

/** What the form starts with: a new transaction, or the stored one to edit. */
export function initialFormData(transaction, defaultCategory) {
  const initialData = {
    transaction_date: toLocalISODate(new Date()),
    category: defaultCategory || '',
    amount: '',
    description: '',
    payment_method: 'CASH',
    check_number: '',
    voucher_number: '',
    account_id: 1,
    related_person_name: '',
    donor_cin: '',
    receipt_type: '',
    // In-kind donation fields
    item_name: '',
    item_category: '',
    quantity: 1,
    unit_value: 0,
    condition_status: 'New',
  };

  if (!transaction) return initialData;

  const merged = {
    ...initialData,
    ...transaction,
    transaction_date: transaction.transaction_date
      ? toDateInputValue(transaction.transaction_date)
      : initialData.transaction_date,
  };
  // An in-kind donation's item is shown as it was recorded (read-only).
  const details =
    transaction.category === IN_KIND_CATEGORY ? parseInKindDetails(transaction.description) : null;
  if (details) {
    Object.assign(merged, {
      item_name: details.item_name ?? '',
      item_category: details.category ?? '',
      quantity: details.quantity ?? '',
      unit_value: details.unit_value ?? '',
      condition_status: details.condition ?? '',
    });
  }
  return merged;
}

const sameAmount = (a, b) => Math.round(parseFloat(a) * 1000) === Math.round(parseFloat(b) * 1000);

/**
 * Whether an amount and method break the cash limit. It applies to the ones being set: an edit
 * that keeps those a transaction was recorded with (before the limit, or by the student fees
 * tab) is not refused, and goods (an in-kind donation) are no cash.
 */
export function breaksCashLimit({ amount, payment_method, category }, transaction) {
  if (category === IN_KIND_CATEGORY) return false;
  if (!(parseFloat(amount) > 500 && payment_method === 'CASH')) return false;
  const isUnchanged =
    !!transaction &&
    sameAmount(amount, transaction.amount) &&
    payment_method === transaction.payment_method;
  return !isUnchanged;
}

/** The transaction as it is saved. */
export function toSavedTransaction(formData, { type, isEditMode }) {
  const saved = { ...formData, type };
  if (formData.category !== IN_KIND_CATEGORY) return saved;

  // Goods, not money paid: no payment method (the select is hidden for them).
  saved.payment_method = null;
  saved.check_number = null;
  // An edited in-kind donation keeps its stored details and amount (they match its item).
  if (isEditMode) return saved;

  const details = {
    item_name: formData.item_name,
    category: formData.item_category,
    quantity: formData.quantity,
    unit_value: formData.unit_value,
    condition: formData.condition_status,
    total_value: formData.quantity * formData.unit_value,
  };
  saved.description = JSON.stringify(details);
  saved.amount = details.total_value;
  saved.account_id = 1; // الخزينة
  return saved;
}

/** The dialog's title. */
export function formTitle({ type, isEditMode, isInKindDonation }) {
  if (isInKindDonation && (isEditMode || type === 'INCOME')) {
    return isEditMode ? 'تعديل تبرع عيني' : 'إضافة تبرع عيني';
  }
  if (type === 'INCOME') return isEditMode ? 'تعديل مدخول' : 'إضافة مدخول';
  return isEditMode ? 'تعديل مصروف' : 'إضافة مصروف';
}
