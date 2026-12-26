// Who fits a class, by the age and gender of its age group. Four places decide it: the list of
// the enrolment window, the check it makes on each student, the classes the student form offers,
// and the match of a student with the age groups. They must agree.
const { useRealDb } = require('./helpers/realDb');
const { addStudent, addAgeGroup, addClass } = require('./helpers/fixtures');
const { registerAgeGroupHandlers } = require('../../src/main/handlers/ageGroupHandlers');
const { registerClassHandlers } = require('../../src/main/handlers/classHandlers');
const { registerStudentHandlers } = require('../../src/main/handlers/studentHandlers');

const ctx = useRealDb({
  register: [registerAgeGroupHandlers, registerClassHandlers, registerStudentHandlers],
});

beforeEach(async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  jest.setSystemTime(new Date(2026, 9, 5, 10, 0, 0));
  ctx.quietLogs();
  await ctx.resetDatabase();
  // Only the age groups of the test: the app creates some of its own.
  ctx.run('UPDATE age_groups SET is_active = 0');
});

afterEach(() => jest.useRealTimers());

/** A class with its own age group. */
async function classFor(ageGroup) {
  const ageGroupId = await addAgeGroup(ctx, ageGroup);
  return { ageGroupId, classId: await addClass(ctx, { age_group_id: ageGroupId }) };
}

/** What each of the four places says about a student of that age and gender. */
async function verdicts({ ageGroupId, classId }, studentId, age, gender) {
  const window = await ctx.invoke('classes:getEnrollmentData', {
    classId,
    classAgeGroupId: ageGroupId,
  });
  const check = await ctx.invoke('ageGroups:validateStudentForClass', age, gender, ageGroupId);
  const offered = await ctx.invoke('classes:getForStudent', {
    studentGender: gender,
    studentAge: age,
  });
  const matched = await ctx.invoke('ageGroups:matchStudent', age, gender);
  return {
    listed: window.notEnrolledStudents.some((student) => student.id === studentId),
    valid: check.isValid,
    offered: offered.some((classItem) => classItem.id === classId),
    matched: matched.ageGroups.some((group) => group.id === ageGroupId),
  };
}

const all = (answer) => ({
  listed: answer,
  valid: answer,
  offered: answer,
  matched: answer,
});

const CHILDREN = { min_age: 5, max_age: 13, gender: 'any' };
const YOUNG_MEN = { min_age: 14, max_age: 17, gender: 'male_only' };
const WOMEN = { min_age: 18, max_age: null, gender: 'female_only' };

test.each([
  ['children', CHILDREN, 4, 'Male', false],
  ['children', CHILDREN, 5, 'Male', true],
  ['children', CHILDREN, 13, 'Female', true],
  ['children', CHILDREN, 14, 'Female', false],
  ['young men', YOUNG_MEN, 14, 'Male', true],
  ['young men', YOUNG_MEN, 17, 'Male', true],
  ['young men', YOUNG_MEN, 18, 'Male', false],
  ['young men', YOUNG_MEN, 15, 'Female', false],
  ['women', WOMEN, 17, 'Female', false],
  ['women', WOMEN, 18, 'Female', true],
  ['women', WOMEN, 75, 'Female', true],
  ['women', WOMEN, 30, 'Male', false],
])('a class for %s, %j: age %i, %s → %s', async (_name, ageGroup, age, gender, fits) => {
  const target = await classFor(ageGroup);
  const student = await addStudent(ctx, {
    gender,
    // Had that birthday today: the day an age changes.
    date_of_birth: `${2026 - age}-10-05`,
  });

  expect(await verdicts(target, student, age, gender)).toEqual(all(fits));
});

test('the day before a birthday, the student is still in the younger class', async () => {
  const children = await classFor(CHILDREN);
  const student = await addStudent(ctx, { date_of_birth: '2012-10-06' });

  expect(await verdicts(children, student, 13, 'Male')).toEqual(all(true));
});

test('a student whose birth date is unknown can be enrolled, with a warning', async () => {
  const { ageGroupId, classId } = await classFor(CHILDREN);
  const student = await addStudent(ctx);
  ctx.run('UPDATE students SET date_of_birth = NULL WHERE id = ?', [student]);

  const { notEnrolledStudents } = await ctx.invoke('classes:getEnrollmentData', {
    classId,
    classAgeGroupId: ageGroupId,
  });

  expect(notEnrolledStudents).toMatchObject([{ id: student }]);
  expect(await ctx.invoke('ageGroups:validateStudentForClass', null, 'Male', ageGroupId)).toEqual({
    success: true,
    isValid: true,
    warning: 'عمر الطالب غير محدد، يرجى تحديثه',
  });
});
