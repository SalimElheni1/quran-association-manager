/**
 * @fileoverview Imports one row of the sheet «الفصول».
 */

const { error: logError } = require('../logger');
const { runQuery, getQuery } = require('../../db/db');
const { getCellValueByHeader } = require('./cells');

const CLASS_GENDER_MAP = {
  ذكر: 'men',
  أنثى: 'women',
  مختلط: 'all',
  رجال: 'men',
  نساء: 'women',
  أطفال: 'kids',
  male: 'men',
  female: 'women',
  mixed: 'all',
  male_only: 'men',
  female_only: 'women',
  kids: 'kids',
  all: 'all',
  women: 'women',
  men: 'men',
};

// Parse a human-friendly schedule cell into the internal JSON array format.
// Accepts either a JSON string/array or a simple Arabic string like:
// "الإثنين 08:00-10:00; الأربعاء 09:00-11:00" or "Monday 08:00-10:00|Wednesday 09:00-11:00"
const parseScheduleCell = (raw) => {
  if (!raw) return null;
  // If already a JSON array string or JS array, try parse
  if (typeof raw === 'object') {
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    // Try JSON
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
    } catch (e) {
      // Not JSON, fall through to friendly parse
    }

    // Split on semicolon or pipe
    const parts = trimmed
      .split(/;|\|/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) return null;

    const arabicDayMap = {
      الاثنين: 'Monday',
      الإثنين: 'Monday',
      الثلاثاء: 'Tuesday',
      الأربعاء: 'Wednesday',
      الخميس: 'Thursday',
      الجمعة: 'Friday',
      السبت: 'Saturday',
      الاحد: 'Sunday',
      الأحد: 'Sunday',
    };

    const enDayMapLower = {
      monday: 'Monday',
      tuesday: 'Tuesday',
      wednesday: 'Wednesday',
      thursday: 'Thursday',
      friday: 'Friday',
      saturday: 'Saturday',
      sunday: 'Sunday',
    };

    const schedule = [];
    for (const part of parts) {
      // Try to capture "day time-range" e.g. "الإثنين 08:00-10:00" or "Monday 08:00-10:00"
      const m = part.match(/^(\S+)\s+([0-2]?\d:[0-5]\d\s*-\s*[0-2]?\d:[0-5]\d)\s*$/);
      if (m) {
        let dayToken = m[1];
        const timeToken = m[2].replace(/\s+/g, '');
        // Map Arabic day to English key if needed
        const dayKey = arabicDayMap[dayToken] || enDayMapLower[dayToken.toLowerCase()] || dayToken;
        schedule.push({ day: dayKey, time: timeToken });
        continue;
      }

      // If not matching the strict pattern, attempt a relaxed parse: find time range then the remaining is day
      const timeMatch = part.match(/([0-2]?\d:[0-5]\d\s*-\s*[0-2]?\d:[0-5]\d)/);
      if (timeMatch) {
        const timeToken = timeMatch[1].replace(/\s+/g, '');
        const dayToken = part.replace(timeMatch[0], '').trim();
        const dayKey = arabicDayMap[dayToken] || enDayMapLower[dayToken.toLowerCase()] || dayToken;
        schedule.push({ day: dayKey, time: timeToken });
        continue;
      }

      // As a last resort, skip badly formatted part
    }

    return schedule.length > 0 ? schedule : null;
  }
  return null;
};

async function processClassRow(row, headerRow) {
  try {
    // Accept either teacher matricule (معرف المعلم) or teacher name (اسم المعلم)
    const teacherMatricule = getCellValueByHeader(headerRow, row, 'معرف المعلم');
    const teacherName = getCellValueByHeader(headerRow, row, 'اسم المعلم');

    let teacher = null;
    if (teacherMatricule) {
      // A class is never assigned to a deleted teacher.
      teacher = await getQuery(
        'SELECT id FROM teachers WHERE matricule = ? AND deleted_at IS NULL',
        [teacherMatricule],
      );
      if (!teacher) {
        return { success: false, message: `لم يتم العثور على معلم بالمعرف "${teacherMatricule}".` };
      }
    } else if (teacherName) {
      // Try to find teacher by name (case-insensitive)
      teacher = await getQuery(
        'SELECT id FROM teachers WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL',
        [teacherName],
      );
      if (!teacher) {
        // Try a LIKE search as fallback
        const likeMatch = await getQuery(
          'SELECT id FROM teachers WHERE name LIKE ? AND deleted_at IS NULL',
          [`%${teacherName}%`],
        );
        if (likeMatch) teacher = likeMatch;
      }
      if (!teacher) {
        return { success: false, message: `لم يتم العثور على معلم بالاسم "${teacherName}".` };
      }
    } else {
      return { success: false, message: 'معرف المعلم أو اسم المعلم مطلوب.' };
    }

    const rawSchedule =
      getCellValueByHeader(headerRow, row, 'الجدول الزمني (JSON)') ||
      getCellValueByHeader(headerRow, row, 'الجدول الزمني');
    let parsedSchedule = null;
    try {
      parsedSchedule = parseScheduleCell(rawSchedule);
    } catch (e) {
      parsedSchedule = null;
    }

    const data = {
      name: getCellValueByHeader(headerRow, row, 'اسم الفصل'),
      teacher_id: teacher.id,
      class_type: getCellValueByHeader(headerRow, row, 'نوع الفصل'),
      schedule: parsedSchedule ? JSON.stringify(parsedSchedule) : rawSchedule || null,
      start_date: getCellValueByHeader(headerRow, row, 'تاريخ البدء'),
      end_date: getCellValueByHeader(headerRow, row, 'تاريخ الانتهاء'),
      status: getCellValueByHeader(headerRow, row, 'الحالة'),
      capacity: getCellValueByHeader(headerRow, row, 'السعة'),
      gender: getCellValueByHeader(headerRow, row, 'الجنس'),
    };

    // Normalize class gender to allowed DB values
    try {
      if (data.gender) {
        const rawGender = String(data.gender).trim();
        const lower = rawGender.toLowerCase();
        data.gender = CLASS_GENDER_MAP[rawGender] || CLASS_GENDER_MAP[lower] || data.gender;
      }
    } catch (e) {
      /* ignore and keep original */
    }

    // Normalize class status to DB keys
    try {
      if (data.status) {
        const rawStatus = String(data.status).trim();
        data.status =
          CLASS_STATUS_MAP[rawStatus] || CLASS_STATUS_MAP[rawStatus.toLowerCase()] || data.status;
      }
    } catch (e) {
      /* ignore and keep original */
    }

    if (!data.name) {
      return { success: false, message: 'اسم الفصل مطلوب.' };
    }

    const fields = Object.keys(data).filter((k) => data[k] !== null && data[k] !== undefined);
    const placeholders = fields.map(() => '?').join(', ');
    const values = fields.map((k) => data[k]);

    await runQuery(`INSERT INTO classes (${fields.join(', ')}) VALUES (${placeholders})`, values);
    return { success: true };
  } catch (error) {
    logError('Error processing class row:', error);
    return { success: false, message: `حدث خطأ غير متوقع: ${error.message}` };
  }
}

// Mapping for class status values (database uses: 'pending','active','completed')
const CLASS_STATUS_MAP = {
  'قيد الانتظار': 'pending',
  قيد_الانتظار: 'pending',
  pending: 'pending',
  نشط: 'active',
  active: 'active',
  مكتمل: 'completed',
  completed: 'completed',
};

module.exports = {
  processClassRow,
};
