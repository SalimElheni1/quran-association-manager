/**
 * @fileoverview The Arabic wording of what goes wrong. The window only ever shows Arabic: an error
 * of SQLite, of the file system, of Joi or of a library is written in English, so its text goes to
 * the log and the user reads one of these instead.
 */

const DATABASE_MESSAGE = 'تعذر إتمام العملية بسبب خطأ في قاعدة البيانات. التفاصيل في سجل البرنامج.';
const UNEXPECTED_MESSAGE = 'حدث خطأ غير متوقع. التفاصيل في سجل البرنامج.';
const ALREADY_RECORDED_MESSAGE = 'هذا السجل موجود من قبل.';

// Node's file errors a user can do something about.
const FILE_MESSAGES = {
  EBUSY: 'الملف مفتوح في برنامج آخر. أغلقه ثم أعد المحاولة.',
  EPERM: 'لا يمكن الكتابة في هذا المكان، أو الملف مفتوح في برنامج آخر.',
  EACCES: 'لا يمكن الوصول إلى هذا الملف أو المجلد.',
  EROFS: 'لا يمكن الكتابة في هذا المكان: إنه للقراءة فقط.',
  ENOSPC: 'لا توجد مساحة كافية على القرص.',
  ENOENT: 'الملف أو المجلد غير موجود.',
};

// The name of a field as the forms show it.
const FIELD_LABELS = {
  name: 'الاسم',
  username: 'اسم المستخدم',
  first_name: 'الاسم الأول',
  last_name: 'اللقب',
  password: 'كلمة المرور',
  current_password: 'كلمة المرور الحالية',
  new_password: 'كلمة المرور الجديدة',
  email: 'البريد الإلكتروني',
  guardian_email: 'بريد ولي الأمر',
  contact_info: 'رقم الهاتف',
  phone_number: 'رقم الهاتف',
  parent_contact: 'هاتف ولي الأمر',
  sponsor_name: 'اسم الكفيل',
  sponsor_phone: 'هاتف الكفيل',
  sponsor_cin: 'رقم هوية الكفيل',
  national_id: 'رقم الهوية',
  donor_cin: 'رقم هوية المتبرع',
  date_of_birth: 'تاريخ الميلاد',
  start_date: 'تاريخ البدء',
  end_date: 'تاريخ الانتهاء',
  gender: 'الجنس',
  status: 'الحالة',
  roles: 'الأدوار',
  civil_status: 'الحالة الاجتماعية',
  employment_type: 'نوع التوظيف',
  occupation: 'المهنة',
  notes: 'ملاحظات',
  description: 'الوصف',
  matricule: 'الرقم التعريفي',
  fee_category: 'فئة الرسوم',
  discount_percentage: 'نسبة التخفيض',
  discount_reason: 'سبب التخفيض',
  teacher_id: 'المعلم المسؤول',
  age_group_id: 'الفئة العمرية',
  class_id: 'الفصل',
  capacity: 'سعة الفصل',
  schedule: 'الجدول الزمني',
  monthly_fee: 'الرسوم الشهرية',
  annual_fee: 'معلوم الترسيم',
  class_year_fee: 'رسوم الفصل السنوية',
  standard_monthly_fee: 'الرسوم الشهرية',
  min_age: 'العمر الأدنى',
  max_age: 'العمر الأقصى',
  payment_frequency: 'نظام الدفع',
  type: 'النوع',
  category: 'الفئة',
  amount: 'المبلغ',
  transaction_date: 'التاريخ',
  payment_date: 'تاريخ الدفع',
  payment_method: 'طريقة الدفع',
  payment_type: 'نوع الدفعة',
  academic_year: 'السنة الدراسية',
  voucher_number: 'رقم الوصل',
  receipt_number: 'رقم الوصل',
  check_number: 'رقم الشيك',
  account_id: 'الحساب',
  related_person_name: 'الاسم',
  national_association_name: 'اسم الجمعية الوطنية',
  regional_association_name: 'اسم الجمعية الجهوية',
  local_branch_name: 'اسم الفرع المحلي',
  president_full_name: 'اسم الرئيس',
  backup_path: 'مسار النسخ الاحتياطي',
  backup_frequency: 'تواتر النسخ الاحتياطي',
  backup_time: 'وقت النسخ الاحتياطي',
  backup_reminder_frequency_days: 'عدد أيام التذكير بالنسخ الاحتياطي',
  academic_year_start_month: 'شهر بداية السنة الدراسية',
  charge_generation_day: 'يوم توليد الرسوم',
};

/** Whether a message is written in Arabic: its first letter is, whatever names it quotes. */
function isArabicMessage(message) {
  return typeof message === 'string' && /^[^A-Za-z؀-ۿ]*[؀-ۿ]/.test(message);
}

// SQLite's own wording, for errors a handler re-threw as `new Error(err.message)` (the code is
// lost then, not the text).
const SQLITE_MESSAGE =
  /\b(?:UNIQUE|NOT NULL|CHECK|FOREIGN KEY|PRIMARY KEY) constraint failed\b|\bno such (?:table|column)\b|\bnear ".*": syntax error\b|\bSQLITE_[A-Z_]+\b/;

function isSqliteError(error) {
  return (
    (typeof error?.code === 'string' && error.code.startsWith('SQLITE_')) ||
    SQLITE_MESSAGE.test(String(error?.message))
  );
}

function sqliteReason(message) {
  const unique = /UNIQUE constraint failed: (.+)/.exec(message);
  if (!unique) return DATABASE_MESSAGE;
  const columns = unique[1].split(',');
  const label = columns.length === 1 && FIELD_LABELS[columns[0].trim().split('.').pop()];
  return label ? `«${label}» مسجل من قبل. اكتب قيمة أخرى.` : ALREADY_RECORDED_MESSAGE;
}

/**
 * Why something failed, in Arabic: the error's own message when it is in Arabic already, else the
 * message of a file or database error, else a general one. The caller logs the error itself.
 * @param {{message?: string, code?: string}} error
 * @returns {string}
 */
function arabicReason(error) {
  const message = String(error?.message ?? '');
  if (isSqliteError(error)) return sqliteReason(message);
  const code = error?.code || /^(E[A-Z]+):/.exec(message)?.[1];
  if (Object.hasOwn(FILE_MESSAGES, String(code))) return FILE_MESSAGES[code];
  return isArabicMessage(message) ? message : UNEXPECTED_MESSAGE;
}

/** What one failed Joi rule means, in Arabic. Rules with a message of their own keep it. */
function joiDetailMessage(detail) {
  if (!detail.type || isArabicMessage(detail.message)) return detail.message;
  const label = (field) => `«${FIELD_LABELS[field] || 'أحد الحقول'}»`;
  const { limit, peer } = detail.context || {};
  // path ends with a position for an item of a list (roles.0).
  const field = label([...(detail.path || [])].reverse().find((part) => typeof part === 'string'));
  const shownLimit = typeof limit === 'number' ? limit : null;
  switch (detail.type) {
    case 'any.required':
    case 'string.empty':
      return `${field} مطلوب`;
    case 'object.with':
      return `${label(peer)} مطلوب`;
    case 'array.min':
      return `${field}: اختر واحداً على الأقل`;
    case 'string.min':
      return `${field} قصير جداً (${shownLimit} أحرف على الأقل)`;
    case 'string.max':
      return `${field} طويل جداً (${shownLimit} حرفاً على الأكثر)`;
    case 'number.min':
      return shownLimit === null
        ? `${field} أصغر من المسموح`
        : `${field}: أقل قيمة هي ${shownLimit}`;
    case 'number.max':
      return shownLimit === null
        ? `${field} أكبر من المسموح`
        : `${field}: أكبر قيمة هي ${shownLimit}`;
    case 'number.positive':
      return `${field} يجب أن يكون أكبر من صفر`;
    case 'number.integer':
      return `${field} يجب أن يكون عدداً صحيحاً`;
    case 'number.base':
      return `${field} يجب أن يكون رقماً`;
    default:
      return `${field} غير صالح`;
  }
}

/** The Arabic text of a failed Joi validation, one reason after the other. */
function joiReasons(joiError) {
  return joiError.details.map(joiDetailMessage).join('; ');
}

module.exports = {
  DATABASE_MESSAGE,
  UNEXPECTED_MESSAGE,
  FIELD_LABELS,
  isArabicMessage,
  isSqliteError,
  arabicReason,
  joiReasons,
};
