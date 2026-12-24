const Joi = require('joi');
const { passwordPolicyValidator, JOI_RULE_MESSAGES } = require('./passwordPolicy');
const { isWholeMillimes } = require('./utils');

const studentValidationSchema = Joi.object({
  matricule: Joi.string()
    .pattern(/^S-[\d-]{4,15}$/)
    .messages({
      'string.pattern.base': 'الرقم التعريفي للطالب غير صالح.',
    }),
  name: Joi.string().min(3).max(100).required().messages({
    'string.base': 'الاسم يجب أن يكون نصاً',
    'string.empty': 'الاسم مطلوب',
    'string.min': 'يجب أن يكون الاسم 3 أحرف على الأقل',
    'any.required': 'الاسم مطلوب',
  }),
  status: Joi.string().valid('active', 'inactive', 'graduated', 'on_leave'),
  date_of_birth: Joi.date().iso().allow(null, ''),
  gender: Joi.string().valid('Male', 'Female').allow(null, ''),
  email: Joi.string()
    .email({ tlds: { allow: false } })
    .allow(null, ''),
  contact_info: Joi.string()
    .pattern(/^\d{8}$/)
    .allow(null, '')
    .messages({
      'string.pattern.base': 'رقم الهاتف يجب أن يتكون من 8 أرقام.',
    }),
  parent_contact: Joi.string()
    .pattern(/^[0-9\s+()-]+$/)
    .allow(null, ''),
  national_id: Joi.string()
    .pattern(/^\d{8}$/)
    .allow(null, '')
    .messages({
      'string.pattern.base': 'رقم الهوية الوطنية يجب أن يتكون من 8 أرقام.',
    }),
  fee_category: Joi.string().valid('CAN_PAY', 'EXEMPT', 'SPONSORED').allow(null, ''),
  sponsor_name: Joi.string().allow(null, ''),
  sponsor_phone: Joi.string().allow(null, ''),
  sponsor_cin: Joi.string()
    .pattern(/^\d{8}$/)
    .allow(null, '')
    .messages({
      'string.pattern.base': 'رقم بطاقة الكافل يجب أن يتكون من 8 أرقام.',
    }),
  financial_assistance_notes: Joi.string().allow(null, ''),
  discount_percentage: Joi.number().min(0).max(100).allow(null, '').default(0),
  discount_reason: Joi.string().allow(null, ''),
}).unknown(true);

const studentPaymentValidationSchema = Joi.object({
  student_id: Joi.number().integer().positive().required().messages({
    'number.base': 'معرف الطالب يجب أن يكون رقماً',
    'any.required': 'معرف الطالب مطلوب',
  }),
  // Money is counted to the millime: a finer amount (0.0001) cannot be paid or given back.
  amount: Joi.number()
    .positive()
    .custom((value, helpers) =>
      isWholeMillimes(value) ? value : helpers.error('number.precision'),
    )
    .required()
    .messages({
      'number.base': 'المبلغ يجب أن يكون رقماً',
      'number.positive': 'المبلغ يجب أن يكون موجباً',
      'number.precision': 'المبلغ لا يقبل أكثر من ثلاثة أرقام بعد الفاصلة (المليم).',
      'any.required': 'المبلغ مطلوب',
    }),
  payment_method: Joi.string().valid('CASH', 'CHECK', 'TRANSFER').required().messages({
    'any.only': 'طريقة الدفع غير صالحة',
    'any.required': 'طريقة الدفع مطلوبة',
  }),
  payment_type: Joi.string().allow(null, ''),
  academic_year: Joi.string().allow(null, ''),
  notes: Joi.string().allow(null, ''),
  check_number: Joi.string().when('payment_method', {
    is: 'CHECK',
    then: Joi.string().required().messages({
      'any.required': 'رقم الشيك مطلوب',
    }),
    otherwise: Joi.string().allow(null, ''),
  }),
  receipt_number: Joi.string().allow(null, ''),
  account_id: Joi.number().integer().positive().allow(null).messages({
    'number.base': 'الحساب المالي غير صالح',
  }),
  // 'YYYY-MM-DD'; the day itself (real, not after today) is checked where it is recorded.
  payment_date: Joi.string().allow(null, ''),
}).unknown(true);

const classValidationSchema = Joi.object({
  name: Joi.string().min(3).max(100).required().messages({
    'string.base': 'اسم الفصل يجب أن يكون نصاً',
    'string.empty': 'اسم الفصل مطلوب',
    'string.min': 'يجب أن يكون اسم الفصل 3 أحرف على الأقل',
    'any.required': 'اسم الفصل مطلوب',
  }),
  teacher_id: Joi.number().integer().positive().allow(null),
  status: Joi.string().valid('pending', 'active', 'completed'),
  capacity: Joi.number().integer().min(1).allow(null, ''),
  schedule: Joi.string().allow(null, ''),
  gender: Joi.string().valid('women', 'men', 'kids', 'all').allow(null, ''),
  age_group_id: Joi.number().integer().positive().required().messages({
    'number.base': 'معرف فئة العمر يجب أن يكون رقماً',
    'any.required': 'فئة العمر مطلوبة',
  }),
  class_type: Joi.string().allow(null, ''),
  start_date: Joi.date().iso().allow(null, ''),
  end_date: Joi.date().iso().allow(null, ''),
  fee_type: Joi.string().valid('standard', 'special').allow(null, ''),
  monthly_fee: Joi.number()
    .positive()
    .when('fee_type', {
      is: 'special',
      then: Joi.number().positive().required().messages({
        'number.positive': 'المعلم الشهري يجب أن يكون موجباً',
        'any.required': 'المعلم الشهري مطلوب عند اختيار معلوم خاص',
      }),
      otherwise: Joi.number().positive().allow(null, ''),
    }),
}).unknown(true);

const teacherValidationSchema = Joi.object({
  matricule: Joi.string()
    .pattern(/^T-\d{4}$/)
    .messages({
      'string.pattern.base': 'الرقم التعريفي للمعلم غير صالح.',
    }),
  name: Joi.string().min(3).max(100).required().messages({
    'string.base': 'الاسم يجب أن يكون نصاً',
    'string.empty': 'الاسم مطلوب',
    'string.min': 'يجب أن يكون الاسم 3 أحرف على الأقل',
    'any.required': 'الاسم مطلوب',
  }),
  email: Joi.string()
    .email({ tlds: { allow: false } })
    .allow(null, ''),
  contact_info: Joi.string()
    .pattern(/^\d{8}$/)
    .required()
    .messages({
      'string.pattern.base': 'رقم الهاتف يجب أن يتكون من 8 أرقام.',
      'string.empty': 'رقم الهاتف مطلوب',
      'any.required': 'رقم الهاتف مطلوب',
    }),
}).unknown(true);

const userValidationSchema = Joi.object({
  matricule: Joi.string()
    .pattern(/^U-\d{4}$/)
    .messages({
      'string.pattern.base': 'الرقم التعريفي للمستخدم غير صالح.',
    }),
  // The names the first-run setup accepts (setupSuperadminValidationSchema).
  username: Joi.string()
    .pattern(/^[a-zA-Z0-9_]+$/)
    .min(3)
    .max(50)
    .required()
    .messages({
      'string.pattern.base': 'اسم المستخدم يجب أن يكون بالإنجليزية: حروف وأرقام فقط',
      'string.min': 'اسم المستخدم يجب أن يكون 3 أحرف على الأقل',
      'string.empty': 'اسم المستخدم مطلوب',
      'any.required': 'اسم المستخدم مطلوب',
    }),
  password: Joi.string()
    .custom(passwordPolicyValidator)
    .required()
    .messages({
      ...JOI_RULE_MESSAGES,
      'string.empty': 'كلمة المرور مطلوبة',
      'any.required': 'كلمة المرور مطلوبة',
    }),
  first_name: Joi.string().min(2).max(50).required().messages({
    'string.empty': 'الاسم الأول مطلوب',
    'any.required': 'الاسم الأول مطلوب',
  }),
  last_name: Joi.string().min(2).max(50).required().messages({
    'string.empty': 'اللقب مطلوب',
    'any.required': 'اللقب مطلوب',
  }),
  // Not required: the first Superadmin (created by the setup) and imported users have none.
  employment_type: Joi.string().valid('volunteer', 'contract').allow(null, ''),
  roles: Joi.array()
    .items(Joi.string().valid('Superadmin', 'Administrator', 'FinanceManager', 'SessionSupervisor'))
    .min(1)
    .required(),
  date_of_birth: Joi.date().iso().allow(null, ''),
  national_id: Joi.string()
    .pattern(/^\d{8}$/)
    .required()
    .messages({
      'string.pattern.base': 'رقم الهوية الوطنية يجب أن يتكون من 8 أرقام.',
      'string.empty': 'رقم الهوية الوطنية (CIN) مطلوب',
      'any.required': 'رقم الهوية الوطنية (CIN) مطلوب',
    }),
  email: Joi.string()
    .email({ tlds: { allow: false } })
    .allow(null, ''),
  phone_number: Joi.string()
    .pattern(/^\d{8}$/)
    .required()
    .messages({
      'string.pattern.base': 'رقم الهاتف يجب أن يتكون من 8 أرقام.',
      'string.empty': 'رقم الهاتف مطلوب',
      'any.required': 'رقم الهاتف مطلوب',
    }),
  occupation: Joi.string().allow(null, ''),
  civil_status: Joi.string().valid('Single', 'Married', 'Divorced', 'Widowed').allow(null, ''),
  end_date: Joi.date().iso().allow(null, ''),
  notes: Joi.string().allow(null, ''),
  start_date: Joi.date().iso().allow(null, ''),
  need_guide: Joi.alternatives()
    .try(Joi.boolean(), Joi.number().integer().valid(0, 1))
    .default(true),
  current_step: Joi.number().integer().min(0).default(0),
}).unknown(true);

const userUpdateValidationSchema = userValidationSchema.keys({
  // An empty password keeps the current one; a non-empty one must pass the policy.
  password: Joi.string()
    .custom(passwordPolicyValidator)
    .allow(null, '')
    .messages({
      ...JOI_RULE_MESSAGES,
    }),
  status: Joi.string().valid('active', 'inactive').required(),
  roles: Joi.array()
    .items(Joi.string().valid('Superadmin', 'Administrator', 'FinanceManager', 'SessionSupervisor'))
    .min(1),
});

const passwordUpdateValidationSchema = Joi.object({
  current_password: Joi.string().required().messages({
    'string.empty': 'كلمة المرور الحالية مطلوبة',
    'any.required': 'كلمة المرور الحالية مطلوبة',
  }),
  new_password: Joi.string()
    .custom(passwordPolicyValidator)
    .required()
    .messages({
      ...JOI_RULE_MESSAGES,
      'string.empty': 'كلمة المرور الجديدة مطلوبة',
      'any.required': 'كلمة المرور الجديدة مطلوبة',
    }),
  confirm_new_password: Joi.any().valid(Joi.ref('new_password')).required().messages({
    'any.only': 'كلمة المرور الجديدة غير متطابقة',
    'any.required': 'يجب تأكيد كلمة المرور الجديدة',
  }),
});

const transactionValidationSchema = Joi.object({
  type: Joi.string().valid('INCOME', 'EXPENSE').required().messages({
    'any.only': 'نوع العملية يجب أن يكون مدخول أو مصروف',
    'any.required': 'نوع العملية مطلوب',
  }),
  category: Joi.string().required().messages({
    'string.empty': 'الفئة مطلوبة',
    'any.required': 'الفئة مطلوبة',
  }),
  amount: Joi.number().positive().required().messages({
    'number.base': 'المبلغ يجب أن يكون رقماً',
    'number.positive': 'المبلغ يجب أن يكون موجباً',
    'any.required': 'المبلغ مطلوب',
  }),
  transaction_date: Joi.date().iso().required().messages({
    'date.base': 'التاريخ غير صالح',
    'any.required': 'التاريخ مطلوب',
  }),
  description: Joi.string().allow(null, ''),
  // In-kind donations are goods, not money paid: they have no payment method.
  payment_method: Joi.string()
    .valid('CASH', 'CHECK', 'TRANSFER')
    .when('category', {
      is: 'التبرعات العينية',
      then: Joi.string().allow(null, ''),
      otherwise: Joi.string().required(),
    })
    .messages({
      'any.only': 'طريقة الدفع غير صالحة',
      'any.required': 'طريقة الدفع مطلوبة',
    }),
  // In-kind donations don't need a voucher number (the form marks it optional), and the refund of
  // a fee payment has none.
  voucher_number: Joi.string().when('category', {
    is: Joi.valid('التبرعات العينية', 'استرجاع رسوم'),
    then: Joi.string().allow('', null),
    otherwise: Joi.string().required().messages({
      'string.empty': 'رقم الوصل مطلوب',
      'any.required': 'رقم الوصل مطلوب',
    }),
  }),
  check_number: Joi.string().when('payment_method', {
    is: 'CHECK',
    then: Joi.string().required().messages({
      'any.required': 'رقم الشيك مطلوب',
    }),
    otherwise: Joi.string().allow(null, ''),
  }),
  account_id: Joi.number().integer().positive().required().messages({
    'number.base': 'الحساب غير صالح',
    'any.required': 'الحساب مطلوب',
  }),
  related_person_name: Joi.string().allow(null, ''),
  related_entity_type: Joi.string()
    .valid('Student', 'Teacher', 'Donor', 'Supplier', 'InventoryItem')
    .allow(null, ''),
  related_entity_id: Joi.number().integer().positive().allow(null),
  receipt_type: Joi.string().allow(null, ''),
  class_id: Joi.number().integer().positive().allow(null),
  donor_cin: Joi.string()
    .pattern(/^\d{8}$/)
    .allow(null, '')
    .messages({
      'string.pattern.base': 'رقم بطاقة التعريف الوطنية يجب أن يتكون من 8 أرقام.',
    }),
}).unknown(true);

module.exports = {
  studentValidationSchema,
  studentPaymentValidationSchema,
  classValidationSchema,
  teacherValidationSchema,
  userValidationSchema,
  userUpdateValidationSchema,
  passwordUpdateValidationSchema,
  transactionValidationSchema,
};
