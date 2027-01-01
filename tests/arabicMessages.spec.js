const {
  DATABASE_MESSAGE,
  UNEXPECTED_MESSAGE,
  isArabicMessage,
  arabicReason,
  joiReasons,
} = require('../src/main/utils/arabicMessages');

const withCode = (message, code) => Object.assign(new Error(message), { code });

describe('arabicReason', () => {
  test('keeps a message that is already in Arabic', () => {
    expect(arabicReason(new Error('الطالب غير موجود.'))).toBe('الطالب غير موجود.');
  });

  test.each([
    ['an English error', new Error('Something broke')],
    ['an error without a message', new Error()],
    ['nothing', undefined],
  ])('gives the general message for %s', (_label, error) => {
    expect(arabicReason(error)).toBe(UNEXPECTED_MESSAGE);
  });

  test('names the field of a duplicate value', () => {
    expect(arabicReason(new Error('UNIQUE constraint failed: users.username'))).toBe(
      '«اسم المستخدم» مسجل من قبل. اكتب قيمة أخرى.',
    );
    expect(arabicReason(new Error('UNIQUE constraint failed: t.a, t.b'))).toBe(
      'هذا السجل موجود من قبل.',
    );
  });

  test('hides the other SQLite errors', () => {
    expect(arabicReason(withCode('disk I/O error', 'SQLITE_IOERR'))).toBe(DATABASE_MESSAGE);
    expect(arabicReason(new Error('no such column: foo'))).toBe(DATABASE_MESSAGE);
  });

  test('explains a file error, from its code or its text', () => {
    const busy = 'الملف مفتوح في برنامج آخر. أغلقه ثم أعد المحاولة.';
    expect(arabicReason(withCode('EBUSY: resource busy', 'EBUSY'))).toBe(busy);
    expect(arabicReason(new Error('EBUSY: resource busy'))).toBe(busy);
  });
});

test('isArabicMessage looks at the first letter', () => {
  expect(isArabicMessage('«Excel» غير صالح')).toBe(false);
  expect(isArabicMessage('12. ملف Excel غير صالح')).toBe(true);
  expect(isArabicMessage(null)).toBe(false);
});

test('joiReasons words each failed rule in Arabic and keeps the custom messages', () => {
  const detail = (type, path, context = {}) => ({ type, path, context, message: 'english' });
  expect(
    joiReasons({
      details: [
        detail('any.required', ['name']),
        detail('number.min', ['capacity'], { limit: 1 }),
        detail('any.only', ['roles', 0]),
        { type: 'any.custom', path: ['name'], message: 'رسالة خاصة' },
      ],
    }),
  ).toBe('«الاسم» مطلوب; «سعة الفصل»: أقل قيمة هي 1; «الأدوار» غير صالح; رسالة خاصة');
});
