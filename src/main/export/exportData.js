/**
 * @fileoverview What an export holds: its columns, its rows from the database, and its header.
 */

const { allQuery } = require('../../db/db');
const { getSetting } = require('../settingsManager');
const { INCOME_TYPE_SQL, LISTED_CATEGORY_SQL } = require('../services/finance/incomeTypes');
const { describeInKindItem, parseInKindDetails } = require('../services/finance/inKindRules');

async function getExportHeaderData() {
  const [
    nationalAssociationName,
    regionalAssociationName,
    localBranchName,
    nationalLogoPath,
    regionalLocalLogoPath,
  ] = await Promise.all([
    getSetting('national_association_name'),
    getSetting('regional_association_name'),
    getSetting('local_branch_name'),
    getSetting('national_logo_path'),
    getSetting('regional_local_logo_path'),
  ]);

  return {
    nationalAssociationName,
    regionalAssociationName,
    localBranchName,
    nationalLogoPath,
    regionalLocalLogoPath,
  };
}

// Column keys each export accepts, and what each one selects. A key the window sends that is not
// listed here is ignored: only these strings ever reach the SQL, so no key can inject any.
const EXPORT_COLUMNS = {
  students: {
    matricule: 'matricule',
    name: 'name',
    date_of_birth: 'date_of_birth',
    gender: 'gender',
    address: 'address',
    contact_info: 'contact_info',
    email: 'email',
    enrollment_date: 'enrollment_date',
    status: 'status',
    // The memorised surahs and hizbs (the old memorization_level column was replaced by them).
    memorization_level: `NULLIF(TRIM(
      COALESCE((SELECT group_concat(su.name_ar, '، ') FROM student_surahs ss
                JOIN surahs su ON su.id = ss.surah_id WHERE ss.student_id = s.id), '')
      || ' ' ||
      COALESCE((SELECT group_concat('الحزب ' || h.hizb_number, '، ') FROM student_hizbs sh
                JOIN hizbs h ON h.id = sh.hizb_id WHERE sh.student_id = s.id), '')
    ), '') as memorization_level`,
    notes: 'notes',
    parent_name: 'parent_name',
    guardian_relation: 'guardian_relation',
    parent_contact: 'parent_contact',
    guardian_email: 'guardian_email',
    emergency_contact_name: 'emergency_contact_name',
    emergency_contact_phone: 'emergency_contact_phone',
    health_conditions: 'health_conditions',
    national_id: 'national_id',
    school_name: 'school_name',
    grade_level: 'grade_level',
    educational_level: 'educational_level',
    occupation: 'occupation',
    civil_status: 'civil_status',
    related_family_members: 'related_family_members',
    fee_category: 'fee_category',
    sponsor_name: 'sponsor_name',
    sponsor_phone: 'sponsor_phone',
    sponsor_cin: 'sponsor_cin',
    financial_assistance_notes: 'financial_assistance_notes',
  },
  teachers: {
    matricule: 'matricule',
    name: 'name',
    national_id: 'national_id',
    contact_info: 'contact_info',
    email: 'email',
    address: 'address',
    date_of_birth: 'date_of_birth',
    gender: 'gender',
    educational_level: 'educational_level',
    specialization: 'specialization',
    years_of_experience: 'years_of_experience',
    availability: 'availability',
    notes: 'notes',
    // Keys older screens used.
    date_of_joining: 'created_at as date_of_joining',
    qualifications: 'educational_level as qualifications',
  },
  admins: {
    matricule: 'matricule',
    username: 'username',
    first_name: 'first_name',
    last_name: 'last_name',
    email: 'email',
    phone_number: 'phone_number',
    role: 'r.name as role',
    status: 'status',
    notes: 'notes',
  },
  classes: {
    name: 'c.name',
    teacher_name: 't.name as teacher_name',
    schedule: 'c.schedule',
    gender: 'c.gender',
    status: 'c.status',
    age_group_name: 'ag.name as age_group_name',
  },
  inventory: {
    matricule: 'matricule',
    item_name: 'item_name',
    category: 'category',
    quantity: 'quantity',
    unit_value: 'unit_value',
    total_value: 'total_value',
    acquisition_date: 'acquisition_date',
    acquisition_source: 'acquisition_source',
    condition_status: 'condition_status',
    location: 'location',
    notes: 'notes',
  },
  attendance: {
    student_name: 's.name as student_name',
    class_name: 'c.name as class_name',
    date: 'a.date',
    status: 'a.status',
  },
  'student-fees': {
    student_matricule: 's.matricule as student_matricule',
    student_name: 's.name as student_name',
    amount: 'sp.amount',
    payment_date: 'sp.payment_date',
    payment_method: 'sp.payment_method',
    payment_type: 'sp.payment_type',
    // Classes have no matricule: the column shows the class id.
    class_matricule: 'sp.class_id as class_matricule',
    academic_year: 'sp.academic_year',
    receipt_number: 'sp.receipt_number',
    check_number: 'sp.check_number',
    notes: 'sp.notes',
    sponsor_name: 'sp.sponsor_name',
    sponsor_phone: 'sp.sponsor_phone',
  },
  expenses: {
    date: 'transaction_date as date',
    description: 'description',
    amount: 'amount',
    category: 'category',
    category_name: 'category as category_name',
    payment_method: 'payment_method',
  },
  income: {
    date: 'transaction_date as date',
    description: 'description',
    amount: 'amount',
    category: 'category',
    category_name: `${LISTED_CATEGORY_SQL} as category_name`,
    income_type: `${INCOME_TYPE_SQL} as income_type`,
    payment_method: 'payment_method',
    type: 'type',
    receipt_type: 'receipt_type',
    check_number: 'check_number',
    voucher_number: 'voucher_number',
    related_person_name: 'related_person_name',
  },
};

/**
 * The SQL selected for the export's column keys, in the order asked. Unknown keys are dropped.
 * @param {string} type
 * @param {string[]} fields
 * @returns {string[]}
 */
function selectExportColumns(type, fields) {
  const columns = EXPORT_COLUMNS[type];
  if (!columns) throw new Error(`Invalid export type: ${type}`);
  const known = fields.filter((key) => typeof key === 'string' && Object.hasOwn(columns, key));
  const ignored = fields.filter((key) => !known.includes(key));
  if (ignored.length > 0) {
    console.warn(`Export (${type}): ignored unknown column keys:`, ignored.length);
  }
  return [...new Set(known)].map((key) => columns[key]);
}

async function getTableColumns(tableName) {
  try {
    const cols = await allQuery(`PRAGMA table_info(${tableName})`, []);
    return new Set((cols || []).map((c) => c.name));
  } catch (err) {
    return new Set();
  }
}

/**
 * Keeps the selected plain columns that exist in the table (an older database may lack one);
 * selections that are expressions from EXPORT_COLUMNS are kept as they are.
 */
async function keepExistingColumns(selections, tableName, label) {
  const tableColumns = await getTableColumns(tableName);
  const kept = selections.filter((sql) => !/^\w+$/.test(sql) || tableColumns.has(sql));
  if (kept.length < selections.length) {
    console.warn(`Export: omitted ${selections.length - kept.length} missing ${label} column(s).`);
  }
  return kept;
}

async function fetchExportData({ type, fields, options = {} }) {
  if (!fields || fields.length === 0) {
    throw new Error('No fields selected for export.');
  }
  const selections = selectExportColumns(type, fields);
  const params = [];

  switch (type) {
    case 'students': {
      const allowed = await keepExistingColumns(selections, 'students', 'student');
      if (allowed.length === 0) {
        throw new Error(
          'No valid student fields available for export after validating against DB columns.',
        );
      }
      const fieldSelection = allowed.join(', ');

      let query;
      if (options.groupId) {
        query = `SELECT ${fieldSelection} FROM students s JOIN student_groups sg ON s.id = sg.student_id WHERE sg.group_id = ? AND s.deleted_at IS NULL ORDER BY s.name`;
        params.push(options.groupId);
      } else {
        query = `SELECT ${fieldSelection} FROM students s WHERE s.deleted_at IS NULL ORDER BY s.name`;
      }

      const results = await allQuery(query, params);
      // Format date fields from timestamps to YYYY-MM-DD
      return results.map((row) => {
        if (row.date_of_birth && typeof row.date_of_birth === 'number') {
          row.date_of_birth = new Date(row.date_of_birth).toISOString().split('T')[0];
        }
        return row;
      });
    }
    case 'teachers': {
      const allowed = await keepExistingColumns(selections, 'teachers', 'teacher');
      if (allowed.length === 0) throw new Error('No valid teacher fields available for export.');
      let query = `SELECT ${allowed.join(', ')} FROM teachers`;
      // Deleted teachers are not exported (they stay in the database for history).
      const whereClauses = ['deleted_at IS NULL'];
      if (options.gender && options.gender !== 'all') {
        if (options.gender === 'men' || options.gender === 'Male') {
          whereClauses.push('gender = ? AND gender IS NOT NULL');
          params.push('Male');
        } else if (options.gender === 'women' || options.gender === 'Female') {
          whereClauses.push('gender = ? AND gender IS NOT NULL');
          params.push('Female');
        }
      }
      query += ` WHERE ${whereClauses.join(' AND ')}`;
      query += ' ORDER BY name';
      return allQuery(query, params);
    }
    case 'admins': {
      const allowed = await keepExistingColumns(selections, 'users', 'user');
      if (allowed.length === 0) {
        throw new Error('No valid user/admin fields available for export.');
      }
      const query = `SELECT ${allowed.join(', ')}
               FROM users u
               JOIN user_roles ur ON u.id = ur.user_id
               JOIN roles r ON ur.role_id = r.id
               WHERE r.name IN ('Superadmin', 'Administrator', 'FinanceManager', 'SessionSupervisor')
                 AND u.deleted_at IS NULL
               ORDER BY u.username`;
      return allQuery(query, params);
    }
    case 'attendance': {
      if (selections.length === 0) {
        throw new Error('No valid attendance fields selected.');
      }
      let query = `SELECT ${selections.join(', ')}
               FROM attendance a
               JOIN students s ON s.id = a.student_id
               LEFT JOIN classes c ON c.id = a.class_id`;
      const whereClauses = ['a.date BETWEEN ? AND ?'];
      params.push(options.startDate, options.endDate);

      if (options.classId && options.classId !== 'all') {
        whereClauses.push('c.id = ?');
        params.push(options.classId);
      }

      query += ` WHERE ${whereClauses.join(' AND ')} ORDER BY a.date`;
      return allQuery(query, params);
    }
    case 'classes': {
      if (selections.length === 0) {
        throw new Error(
          'No valid class fields available for export after validating against DB columns.',
        );
      }
      let query = `SELECT ${selections.join(', ')}
               FROM classes c
               LEFT JOIN teachers t ON c.teacher_id = t.id
               LEFT JOIN age_groups ag ON c.age_group_id = ag.id
               WHERE c.deleted_at IS NULL`;
      if (options.classId && options.classId !== 'all') {
        query += ' AND c.id = ?';
        params.push(options.classId);
      }
      query += ' ORDER BY c.name';
      return allQuery(query, params);
    }
    case 'inventory': {
      const allowed = await keepExistingColumns(selections, 'inventory_items', 'inventory');
      if (allowed.length === 0) {
        throw new Error(
          'No valid inventory fields available for export after validating against DB columns.',
        );
      }
      let query = `SELECT ${allowed.join(', ')} FROM inventory_items i WHERE i.deleted_at IS NULL`;
      if (options.category) {
        query += ' AND i.category = ?';
        params.push(options.category);
      }
      query += ' ORDER BY i.item_name';
      return allQuery(query, params);
    }
    case 'student-fees': {
      if (selections.length === 0) {
        throw new Error('No valid student fees fields selected.');
      }
      const query = `SELECT ${selections.join(', ')}
               FROM student_payments sp
               JOIN students s ON sp.student_id = s.id
               WHERE sp.voided_at IS NULL AND sp.refunded = 0
               ORDER BY sp.payment_date DESC, s.name`;
      return allQuery(query, params);
    }
    case 'expenses': {
      if (selections.length === 0) {
        throw new Error('No valid expense fields selected.');
      }
      const query = `SELECT ${selections.join(', ')}
               FROM transactions
               WHERE type = 'EXPENSE' AND voided_at IS NULL
               ORDER BY transaction_date DESC`;
      return allQuery(query, params);
    }
    case 'income': {
      if (selections.length === 0) {
        throw new Error('No valid income fields selected.');
      }
      const query = `SELECT ${selections.join(', ')}
               FROM transactions t
               WHERE type = 'INCOME' AND voided_at IS NULL
               ORDER BY transaction_date DESC`;
      const rows = await allQuery(query, params);
      // An in-kind donation's description holds its item as JSON: export it in words.
      return rows.map((row) => {
        const item = parseInKindDetails(row.description);
        return item?.item_name ? { ...row, description: describeInKindItem(item) } : row;
      });
    }
    default:
      throw new Error(`Invalid export type: ${type}`);
  }
}

module.exports = {
  getExportHeaderData,
  fetchExportData,
};
