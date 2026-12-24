// users:add / users:update against a real database, with the real validation: the roles a
// Superadmin gives an account are checked like every other field.
const { useRealDb } = require('./helpers/realDb');
const { registerAuthHandlers } = require('../../src/main/handlers/authHandlers');
const { registerUserHandlers } = require('../../src/main/handlers/userHandlers');

const ctx = useRealDb({
  register: [registerUserHandlers, () => registerAuthHandlers(async () => {})],
});

const rolesOf = (userId) =>
  ctx
    .all(
      `SELECT r.name FROM roles r JOIN user_roles ur ON ur.role_id = r.id
       WHERE ur.user_id = ? ORDER BY r.name`,
      [userId],
    )
    .map((r) => r.name);

let userId;

beforeEach(async () => {
  await ctx.resetDatabase();
  const created = await ctx.invoke('users:add', {
    username: 'samira',
    password: 'Zitouna#2026',
    first_name: 'Samira',
    last_name: 'Bouzid',
    national_id: '08123456',
    phone_number: '22123456',
    employment_type: 'volunteer',
    status: 'active',
    roles: ['SessionSupervisor'],
  });
  userId = created.id;
});

const update = (userData) =>
  ctx.invoke('users:update', {
    id: userId,
    userData: {
      username: 'samira',
      national_id: '08123456',
      first_name: 'Samira',
      last_name: 'Bouzid',
      phone_number: '22123456',
      status: 'active',
      ...userData,
    },
  });

describe('users:update: roles', () => {
  test('changes the roles to the ones given', async () => {
    await update({ roles: ['FinanceManager', 'SessionSupervisor'] });

    expect(rolesOf(userId)).toEqual(['FinanceManager', 'SessionSupervisor']);
  });

  test('refuses an empty role list: an account always keeps a role', async () => {
    const message = await ctx.rejectionMessage(update({ roles: [] }));

    expect(message).toContain('بيانات غير صالحة');
    expect(rolesOf(userId)).toEqual(['SessionSupervisor']);
  });

  test('refuses a role that does not exist instead of ignoring it', async () => {
    const message = await ctx.rejectionMessage(update({ roles: ['Owner'] }));

    expect(message).toContain('بيانات غير صالحة');
    expect(rolesOf(userId)).toEqual(['SessionSupervisor']);
  });

  test('leaves the roles alone when none are sent', async () => {
    await update({ first_name: 'Samira' });

    expect(rolesOf(userId)).toEqual(['SessionSupervisor']);
  });
});

// The first-run setup takes letters, digits and «_».
describe('a user name with «_»', () => {
  test('is accepted by the users screen', async () => {
    await update({ username: 'samira_b' });

    expect(ctx.get('SELECT username FROM users WHERE id = ?', [userId])).toEqual({
      username: 'samira_b',
    });
  });

  test('does not stop the first Superadmin from saving their profile', async () => {
    ctx.run("UPDATE users SET username = 'admin_1' WHERE id = ?", [ctx.user.id]);
    const { profile } = await ctx.invoke('auth:getProfile');
    const names = { first_name: 'منى', last_name: 'التونسي' };
    const numbers = { national_id: '12345678', phone_number: '22123456' };

    const result = await ctx.invoke('auth:updateProfile', {
      profileData: { ...profile, ...names, ...numbers },
    });

    expect(result).toMatchObject({ success: true });
    expect(ctx.get('SELECT * FROM users WHERE id = ?', [ctx.user.id])).toMatchObject({
      username: 'admin_1',
      ...names,
      ...numbers,
    });
  });
});
