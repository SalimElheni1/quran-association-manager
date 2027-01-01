/**
 * @fileoverview Turns stored values into the Arabic words and dates an export shows. No database.
 */

const { CONDITION_LABELS } = require('../services/finance/inKindRules');

function humanizeSchedule(scheduleJson) {
  if (!scheduleJson) return '';

  try {
    // Parse JSON if it's a string
    const schedule = typeof scheduleJson === 'string' ? JSON.parse(scheduleJson) : scheduleJson;

    if (!Array.isArray(schedule) || schedule.length === 0) return '';

    // Arabic day name mapping
    const arabicDays = {
      Monday: 'الإثنين',
      Tuesday: 'الثلاثاء',
      Wednesday: 'الأربعاء',
      Thursday: 'الخميس',
      Friday: 'الجمعة',
      Saturday: 'السبت',
      Sunday: 'الأحد',
    };

    // Humanize each schedule entry
    const humanizedParts = schedule.map((entry) => {
      const arabicDay = arabicDays[entry.day] || entry.day;
      const time = entry.time || '';
      return `${arabicDay} ${time}`;
    });

    // Join with semicolon and space
    return humanizedParts.join('; ');
  } catch (e) {
    // If parsing fails, return original string
    return scheduleJson;
  }
}

function localizeData(data) {
  const genderMap = {
    Male: 'ذكر',
    Female: 'أنثى',
    men: 'رجال',
    women: 'نساء',
    kids: 'أطفال',
    all: 'الكل',
  };
  const statusMap = {
    active: 'نشط',
    inactive: 'غير نشط',
    pending: 'معلق',
    completed: 'منتهي',
    graduated: 'متخرج',
    on_leave: 'في إجازة',
    present: 'حاضر',
    absent: 'غائب',
    late: 'متأخر',
  };
  const civilStatusMap = {
    single: 'أعزب',
    Single: 'أعزب',
    married: 'متزوج',
    Married: 'متزوج',
    divorced: 'مطلق',
    Divorced: 'مطلق',
    widowed: 'أرمل',
    Widowed: 'أرمل',
  };
  const feeCategories = {
    CAN_PAY: 'يستطيع الدفع',
    CANNOT_PAY: 'لا يستطيع الدفع',
    SPONSORED: 'مكفول',
    EXEMPT: 'معفى',
  };
  const specializationMap = {
    Taajoed: 'تجويد',
    Tajweed: 'تجويد',
    Qiraat: 'قراءات',
    Memorization: 'حفظ',
    Hifdh: 'حفظ',
    'Islamic Studies': 'دراسات إسلامية',
    'Islamic Education': 'تربية إسلامية',
    Fiqh: 'فقه',
    Hadith: 'حديث',
    Aqeedah: 'عقيدة',
    Arabic: 'عربية',
  };
  const roleMap = {
    'Branch Admin': 'مدير فرع',
    Superadmin: 'مدير النظام',
    Administrator: 'الهيئة المديرة',
    FinanceManager: 'مسؤول مالي',
    Finance_manager: 'مدير مالي',
    SessionSupervisor: 'مشرف حصص',
    BranchManager: 'مدير فرع',
    Admin: 'مدير',
  };

  const paymentMethodMap = {
    Cash: 'نقداً',
    'Bank Transfer': 'تحويل بنكي',
    cash: 'نقداً',
    'bank transfer': 'تحويل بنكي',
    CASH: 'نقداً',
    CHECK: 'شيك',
    TRANSFER: 'تحويل بنكي',
  };
  const paymentTypeMap = {
    MONTHLY: 'رسوم شهرية',
    ANNUAL: 'رسوم سنوية',
    SPECIAL: 'رسوم خاصة',
    CUSTOM: 'دفعة مخصصة',
  };
  const transactionTypeMap = { INCOME: 'مدخول', EXPENSE: 'مصروف' };
  const receiptTypeMap = { fee_payment: 'رسوم الطلاب' };
  const donationTypeMap = {
    Cash: 'نقدي',
    'In-kind': 'عيني',
    cash: 'نقدي',
    'in-kind': 'عيني',
    // Add missing mappings
    'In-Kind': 'عيني',
    CASH: 'نقدي',
    'IN-KIND': 'عيني',
  };

  return data.map((row) => {
    const out = { ...row };
    if (out.gender && genderMap[out.gender]) out.gender = genderMap[out.gender];
    if (out.status && statusMap[out.status]) out.status = statusMap[out.status];
    if (out.specialization && specializationMap[out.specialization])
      out.specialization = specializationMap[out.specialization];
    if (out.role && roleMap[out.role]) out.role = roleMap[out.role];
    if (out.payment_method && paymentMethodMap[out.payment_method])
      out.payment_method = paymentMethodMap[out.payment_method];
    if (out.payment_type && paymentTypeMap[out.payment_type])
      out.payment_type = paymentTypeMap[out.payment_type];
    if (out.type && transactionTypeMap[out.type]) out.type = transactionTypeMap[out.type];
    if (out.receipt_type && receiptTypeMap[out.receipt_type])
      out.receipt_type = receiptTypeMap[out.receipt_type];
    if (out.condition_status && CONDITION_LABELS[out.condition_status])
      out.condition_status = CONDITION_LABELS[out.condition_status];
    if (out.donation_type && donationTypeMap[out.donation_type])
      out.donation_type = donationTypeMap[out.donation_type];
    if (out.civil_status && civilStatusMap[out.civil_status]) {
      out.civil_status = civilStatusMap[out.civil_status];
    }
    if (out.fee_category && feeCategories[out.fee_category])
      out.fee_category = feeCategories[out.fee_category];

    // Format dates as YYYY-MM-DD if they're timestamps
    if (out.date_of_birth && typeof out.date_of_birth === 'number') {
      out.date_of_birth = new Date(out.date_of_birth).toISOString().split('T')[0];
    }
    if (out.payment_date && typeof out.payment_date === 'number') {
      out.payment_date = new Date(out.payment_date).toISOString().split('T')[0];
    }
    if (out.transaction_date && typeof out.transaction_date === 'number') {
      out.transaction_date = new Date(out.transaction_date).toISOString().split('T')[0];
    }

    // Humanize schedule field for classes export
    if (out.schedule) out.schedule = humanizeSchedule(out.schedule);

    return out;
  });
}

module.exports = {
  localizeData,
};
