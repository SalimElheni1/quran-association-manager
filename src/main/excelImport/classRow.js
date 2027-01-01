/**
 * @fileoverview Imports one row of the sheet «الفصول».
 */

const { error: logError } = require('../logger');
const { arabicReason } = require('../utils/arabicMessages');
const { runQuery, getQuery } = require('../../db/db');
const { readRow, text, day, count, word, wordKey } = require('./cells');

const DAYS = {
  الإثنين: 'Monday',
  الثلاثاء: 'Tuesday',
  الأربعاء: 'Wednesday',
  الخميس: 'Thursday',
  الجمعة: 'Friday',
  السبت: 'Saturday',
  الأحد: 'Sunday',
};
const DAY_KEYS = new Map(
  Object.entries(DAYS).flatMap(([arabic, english]) => [
    [wordKey(arabic), english],
    [wordKey(english), english],
  ]),
);
// The class form offers these besides a time from one hour to another.
const PRAYER_TIMES = ['بعد صلاة الفجر', 'بعد صلاة العصر', 'بعد صلاة المغرب', 'بعد صلاة العشاء'];

/** One session («الإثنين 08:00-10:00», «السبت بعد صلاة العصر»); null when it cannot be read. */
function readSession(typed) {
  const key = wordKey(typed);
  const hours = /[0-2]?\d:[0-5]\d\s*-\s*[0-2]?\d:[0-5]\d/.exec(key)?.[0];
  const prayer = PRAYER_TIMES.find((time) => key.includes(wordKey(time)));
  const time = hours || (prayer && wordKey(prayer));
  if (!time) return null;
  const dayKey = DAY_KEYS.get(
    key
      .replace(time, '')
      .replace(/[\s:]+/g, ' ')
      .trim(),
  );
  return dayKey ? { day: dayKey, time: hours ? hours.replace(/\s/g, '') : prayer } : null;
}

/**
 * A class's sessions as the app stores them, from the words the template, the screens and the
 * exports use («الإثنين 08:00-10:00; الأربعاء 09:00-11:00») or from the stored JSON itself.
 * @param {*} value
 * @returns {string|null} JSON; null when a session cannot be read
 */
function readSchedule(value) {
  const typed = String(value).trim();
  let sessions;
  if (typed.startsWith('[')) {
    try {
      sessions = JSON.parse(typed).map((session) => {
        const dayKey = DAY_KEYS.get(wordKey(session?.day));
        return dayKey && session.time ? { ...session, day: dayKey } : null;
      });
    } catch {
      return null;
    }
  } else {
    sessions = typed
      .split(/[;؛|\n]/)
      .filter((part) => part.trim())
      .map(readSession);
  }
  return sessions.length > 0 && sessions.every(Boolean) ? JSON.stringify(sessions) : null;
}

const schedule = (header) => ({
  header,
  read: readSchedule,
  expected: 'اكتبه مثل: الإثنين 08:00-10:00; السبت بعد صلاة العصر.',
});

const COLUMNS = {
  teacherMatricule: text('معرف المعلم'),
  teacherName: text('اسم المعلم'),
  scheduleJson: schedule('الجدول الزمني (JSON)'),
  schedule: schedule('الجدول الزمني'),
  name: text('اسم الفصل'),
  class_type: text('نوع الفصل'),
  start_date: day('تاريخ البدء'),
  end_date: day('تاريخ الانتهاء'),
  status: word('الحالة', {
    'قيد الانتظار': 'pending',
    معلق: 'pending',
    نشط: 'active',
    منتهي: 'completed',
    مكتمل: 'completed',
  }),
  capacity: count('السعة'),
  gender: word('الجنس', {
    رجال: 'men',
    ذكر: 'men',
    ذكور: 'men',
    male: 'men',
    male_only: 'men',
    نساء: 'women',
    أنثى: 'women',
    إناث: 'women',
    female: 'women',
    female_only: 'women',
    أطفال: 'kids',
    مختلط: 'all',
    الكل: 'all',
    mixed: 'all',
  }),
};

async function processClassRow(row, headerRow) {
  try {
    const { data: cells, refusal } = readRow(headerRow, row, COLUMNS);
    if (refusal) return { success: false, message: refusal };
    const { teacherMatricule, teacherName, scheduleJson, ...fromSheet } = cells;

    // Accept either teacher matricule (معرف المعلم) or teacher name (اسم المعلم)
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

    const data = {
      ...fromSheet,
      teacher_id: teacher.id,
      schedule: scheduleJson || fromSheet.schedule,
    };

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
    return { success: false, message: arabicReason(error) };
  }
}

module.exports = {
  processClassRow,
};
