// Class handlers against a real database.
const { useRealDb } = require('./helpers/realDb');
const { addStudent, addTeacher, addAgeGroup, addClass } = require('./helpers/fixtures');
const { registerStudentHandlers } = require('../../src/main/handlers/studentHandlers');
const { registerTeacherHandlers } = require('../../src/main/handlers/teacherHandlers');
const { registerClassHandlers } = require('../../src/main/handlers/classHandlers');
const { registerSettingsHandlers } = require('../../src/main/handlers/settingsHandlers');
const { registerAgeGroupHandlers } = require('../../src/main/handlers/ageGroupHandlers');
const chargeSync = require('../../src/main/services/fees/chargeSync');

const ctx = useRealDb({
  register: [
    registerStudentHandlers,
    registerTeacherHandlers,
    registerClassHandlers,
    () => registerSettingsHandlers(async () => {}),
    registerAgeGroupHandlers,
  ],
});

beforeEach(() => ctx.resetDatabase());

describe('classes:updateEnrollments', () => {
  let classId;
  let active;
  let inactive;
  let newcomer;

  const enrolled = () =>
    ctx
      .all('SELECT student_id FROM class_students WHERE class_id = ? ORDER BY student_id', [
        classId,
      ])
      .map((r) => r.student_id);

  beforeEach(async () => {
    const ageGroupId = await addAgeGroup(ctx);
    classId = await addClass(ctx, { age_group_id: ageGroupId, teacher_id: await addTeacher(ctx) });
    active = await addStudent(ctx);
    inactive = await addStudent(ctx);
    newcomer = await addStudent(ctx);
    ctx.run('INSERT INTO class_students (class_id, student_id) VALUES (?, ?), (?, ?)', [
      classId,
      active,
      classId,
      inactive,
    ]);
    ctx.run("UPDATE students SET status = 'inactive' WHERE id = ?", [inactive]);
  });

  test('keeps inactive students, whom the dialog does not show, enrolled', async () => {
    // What the dialog sends: the active students it lists as enrolled, plus a newcomer.
    const result = await ctx.invoke('classes:updateEnrollments', {
      classId,
      studentIds: [active, newcomer],
    });

    expect(result.affectedStudents).toEqual([newcomer]);
    expect(enrolled()).toEqual([active, inactive, newcomer].sort((a, b) => a - b));
  });

  test('removes the students taken out in the dialog, and only them', async () => {
    const result = await ctx.invoke('classes:updateEnrollments', { classId, studentIds: [] });

    expect(result.affectedStudents).toEqual([active]);
    expect(enrolled()).toEqual([inactive]);
  });

  test('regenerates charges as the logged-in user, not a user id from the window', async () => {
    const regenerate = jest
      .spyOn(chargeSync, 'triggerChargeRegenerationForStudent')
      .mockResolvedValue({ success: true });
    try {
      await ctx.invoke('classes:updateEnrollments', {
        classId,
        studentIds: [active, newcomer],
        userId: 999,
      });

      expect(regenerate).toHaveBeenCalledWith(
        newcomer,
        expect.objectContaining({ userId: ctx.user.id }),
      );
    } finally {
      regenerate.mockRestore();
    }
  });
});

describe('a deleted class', () => {
  test('gets its students back when restored, also those saved in the meantime', async () => {
    const age_group_id = await addAgeGroup(ctx);
    const [deleted, left, joined] = [
      await addClass(ctx, { age_group_id }),
      await addClass(ctx, { age_group_id }),
      await addClass(ctx, { age_group_id }),
    ];
    const student = {
      name: 'طالب',
      gender: 'Male',
      date_of_birth: '2000-01-01',
      status: 'active',
      fee_category: 'CAN_PAY',
    };
    const id = await addStudent(ctx, { ...student, classIds: [deleted, left] });
    const classesShown = async () =>
      (await ctx.invoke('students:getById', id)).classes.map((c) => c.id).sort((a, b) => a - b);

    await ctx.invoke('classes:delete', deleted);
    const whileDeleted = await classesShown();
    // The form shows the classes left: the student moves from one to another.
    await ctx.invoke('students:update', id, { ...student, classIds: [joined] });
    const moved = await classesShown();
    await ctx.invoke('classes:restore', deleted);

    expect({ whileDeleted, moved, restored: await classesShown() }).toEqual({
      whileDeleted: [left],
      moved: [joined],
      restored: [deleted, joined],
    });
  });
});

describe('ageGroups:delete', () => {
  test('is refused while a class uses the age group, and allowed once none does', async () => {
    const ageGroupId = await addAgeGroup(ctx);
    const classId = await addClass(ctx, {
      age_group_id: ageGroupId,
      teacher_id: await addTeacher(ctx),
    });

    const refused = await ctx.invoke('ageGroups:delete', ageGroupId);

    expect(refused.success).toBe(false);
    expect(refused.message).toContain('1 من الفصول تستعملها');
    expect(ctx.get('SELECT is_active FROM age_groups WHERE id = ?', [ageGroupId]).is_active).toBe(
      1,
    );

    // A deleted class no longer counts.
    await ctx.invoke('classes:delete', classId);
    const allowed = await ctx.invoke('ageGroups:delete', ageGroupId);

    expect(allowed.success).toBe(true);
    expect(ctx.get('SELECT is_active FROM age_groups WHERE id = ?', [ageGroupId]).is_active).toBe(
      0,
    );
  });
});
