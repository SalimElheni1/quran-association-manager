const { ipcMain } = require('electron');
const bcrypt = require('bcryptjs');
const Store = require('electron-store');
const db = require('../src/db/db');
const sessionManager = require('../src/main/sessionManager');
const { registerAuthHandlers } = require('../src/main/handlers/authHandlers');

jest.mock('bcryptjs');
jest.mock('electron-store');
jest.mock('../src/db/db');
jest.mock('../src/main/logger');
jest.mock('../src/main/settingsManager', () => ({
  refreshSettings: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../src/main/handlers/settingsHandlers', () => ({
  internalGetSettingsHandler: jest.fn().mockResolvedValue({ settings: {} }),
}));

jest.mock('../src/main/validationSchemas', () => {
  const mockSchema = {
    validateAsync: jest.fn(),
    keys: jest.fn().mockReturnThis(),
    with: jest.fn().mockReturnThis(),
  };
  return {
    userUpdateValidationSchema: mockSchema,
    passwordUpdateValidationSchema: mockSchema,
  };
});

describe('Auth Handlers - Comprehensive', () => {
  let handlers = {};
  const mockStore = { get: jest.fn(), set: jest.fn(), delete: jest.fn() };
  const SENDER_ID = 42;
  const sessionEvent = { sender: { id: SENDER_ID } };
  const {
    userUpdateValidationSchema,
    passwordUpdateValidationSchema,
  } = require('../src/main/validationSchemas');

  beforeAll(() => {});

  beforeEach(() => {
    jest.clearAllMocks();
    handlers = {};
    sessionManager.revokeAllSessions();
    ipcMain.handle.mockImplementation((channel, handler) => {
      handlers[channel] = handler;
    });
    Store.mockImplementation(() => mockStore);
    userUpdateValidationSchema.validateAsync.mockImplementation((data) => Promise.resolve(data));
    passwordUpdateValidationSchema.validateAsync.mockImplementation((data) =>
      Promise.resolve(data),
    );
    registerAuthHandlers();
  });

  afterAll(() => {
    sessionManager.revokeAllSessions();
  });

  describe('auth:login', () => {
    it('should login successfully with valid credentials', async () => {
      const mockUser = { id: 1, username: 'admin', password: 'hashed', need_guide: 1 };
      const mockRoles = [{ name: 'Superadmin' }];

      db.isDbOpen.mockReturnValue(true);
      db.getQuery.mockResolvedValue(mockUser);
      db.allQuery.mockResolvedValue(mockRoles);
      bcrypt.compare.mockResolvedValue(true);

      const result = await handlers['auth:login'](null, { username: 'admin', password: 'pass123' });

      expect(result.success).toBe(true);
      // Nothing for the window to keep: the session lives in the main process.
      expect(result).not.toHaveProperty('token');
      expect(result.user.username).toBe('admin');
      expect(result.user.roles).toEqual(['Superadmin']);
      expect(result.user.need_guide).toBe(true);
    });

    it('a login with the legacy default password gets a session that can only change it', async () => {
      db.isDbOpen.mockReturnValue(true);
      db.getQuery.mockResolvedValue({ id: 1, username: 'old', password: 'hash' });
      db.allQuery.mockResolvedValue([{ name: 'Superadmin' }]);
      bcrypt.compare.mockResolvedValue(true); // the typed password, and the '123456' check

      const result = await handlers['auth:login'](sessionEvent, {
        username: 'old',
        password: '123456',
      });

      expect(result.mustChangePassword).toBe(true);
      expect(sessionManager.getSession(SENDER_ID).mustChangePassword).toBe(true);
    });

    it('any other login gets a full session', async () => {
      db.isDbOpen.mockReturnValue(true);
      db.getQuery.mockResolvedValue({ id: 1, username: 'admin', password: 'hash' });
      db.allQuery.mockResolvedValue([{ name: 'Superadmin' }]);
      bcrypt.compare.mockImplementation(async (password) => password !== '123456');

      const result = await handlers['auth:login'](sessionEvent, {
        username: 'admin',
        password: 'Zitouna#2026',
      });

      expect(result.mustChangePassword).toBe(false);
      expect(sessionManager.getSession(SENDER_ID).mustChangePassword).toBe(false);
    });

    it('a session lasts 8 hours', async () => {
      jest.useFakeTimers({ now: new Date('2026-10-30T08:00:00Z') });
      try {
        db.isDbOpen.mockReturnValue(true);
        db.getQuery.mockResolvedValue({ id: 1, username: 'admin', password: 'hash' });
        db.allQuery.mockResolvedValue([{ name: 'Superadmin' }]);
        bcrypt.compare.mockImplementation(async (password) => password !== '123456');

        await handlers['auth:login'](sessionEvent, { username: 'admin', password: 'Zitouna#2026' });

        expect(sessionManager.getSession(SENDER_ID).expiresAt).toBe(
          Date.parse('2026-10-30T16:00:00Z'),
        );
        jest.setSystemTime(new Date('2026-10-30T16:00:00Z'));
        expect(sessionManager.getSession(SENDER_ID)).toBeNull();
      } finally {
        jest.useRealTimers();
      }
    });

    it('should initialize database if not open', async () => {
      db.isDbOpen.mockReturnValue(false);
      db.initializeDatabase.mockResolvedValue(undefined);
      db.getQuery.mockResolvedValue({ id: 1, username: 'user', password: 'hash' });
      db.allQuery.mockResolvedValue([]);
      bcrypt.compare.mockResolvedValue(true);

      await handlers['auth:login'](null, { username: 'user', password: 'pass' });

      expect(db.initializeDatabase).toHaveBeenCalled();
    });

    it('should return error for non-existent user', async () => {
      db.isDbOpen.mockReturnValue(true);
      db.getQuery.mockResolvedValue(null);

      const result = await handlers['auth:login'](null, {
        username: 'nonexistent',
        password: 'pass',
      });

      expect(result.success).toBe(false);
      expect(result.message).toBe('اسم المستخدم أو كلمة المرور غير صحيحة');
    });

    it('should return error for incorrect password', async () => {
      db.isDbOpen.mockReturnValue(true);
      db.getQuery.mockResolvedValue({ id: 1, username: 'user', password: 'hash' });
      bcrypt.compare.mockResolvedValue(false);

      const result = await handlers['auth:login'](null, { username: 'user', password: 'wrong' });

      expect(result.success).toBe(false);
      expect(result.message).toBe('اسم المستخدم أو كلمة المرور غير صحيحة');
    });

    it('should refuse an inactive account even with the right password', async () => {
      db.isDbOpen.mockReturnValue(true);
      db.getQuery.mockResolvedValue({
        id: 2,
        username: 'former',
        password: 'hash',
        status: 'inactive',
      });
      bcrypt.compare.mockResolvedValue(true);

      const result = await handlers['auth:login'](sessionEvent, {
        username: 'former',
        password: 'pass',
      });

      expect(result.success).toBe(false);
      expect(result.message).toBe('هذا الحساب غير نشط. يرجى التواصل مع مدير النظام.');
      expect(sessionManager.getSession(SENDER_ID)).toBeNull();
    });

    it('should cache logo path on successful login', async () => {
      const { internalGetSettingsHandler } = require('../src/main/handlers/settingsHandlers');
      internalGetSettingsHandler.mockResolvedValue({
        settings: { regional_local_logo_path: '/path/to/logo.png' },
      });

      db.isDbOpen.mockReturnValue(true);
      db.getQuery.mockResolvedValue({ id: 1, username: 'user', password: 'hash' });
      db.allQuery.mockResolvedValue([]);
      bcrypt.compare.mockResolvedValue(true);

      await handlers['auth:login'](null, { username: 'user', password: 'pass' });

      expect(mockStore.set).toHaveBeenCalledWith('cached_logo_path', '/path/to/logo.png');
    });

    it('should delete cached logo if no logo path in settings', async () => {
      const { internalGetSettingsHandler } = require('../src/main/handlers/settingsHandlers');
      internalGetSettingsHandler.mockResolvedValue({ settings: {} });

      db.isDbOpen.mockReturnValue(true);
      db.getQuery.mockResolvedValue({ id: 1, username: 'user', password: 'hash' });
      db.allQuery.mockResolvedValue([]);
      bcrypt.compare.mockResolvedValue(true);

      await handlers['auth:login'](null, { username: 'user', password: 'pass' });

      expect(mockStore.delete).toHaveBeenCalledWith('cached_logo_path');
    });

    it('should handle database errors gracefully', async () => {
      db.isDbOpen.mockReturnValue(true);
      db.getQuery.mockRejectedValue(new Error('Database error'));

      const result = await handlers['auth:login'](null, { username: 'user', password: 'pass' });

      expect(result.success).toBe(false);
      expect(result.message).toBe('حدث خطأ غير متوقع. التفاصيل في سجل البرنامج.');
    });

    it('keeps the database open when a login fails with an error', async () => {
      db.isDbOpen.mockReturnValue(true);
      db.getQuery.mockRejectedValue(new Error('Connection failed'));

      const result = await handlers['auth:login'](null, { username: 'user', password: 'pass' });

      expect(result.success).toBe(false);
      expect(db.closeDatabase).not.toHaveBeenCalled();
    });
  });

  describe('auth:getProfile', () => {
    it('should get user profile successfully', async () => {
      const mockUser = {
        id: 1,
        username: 'user',
        first_name: 'John',
        need_guide: 1,
        current_step: 2,
      };
      const mockRoles = [{ name: 'Administrator' }];

      sessionManager.createSession(
        { id: SENDER_ID },
        { id: 1, username: 'user', roles: ['Administrator'] },
        null,
      );
      db.getQuery.mockResolvedValue(mockUser);
      db.allQuery.mockResolvedValue(mockRoles);

      const result = await handlers['auth:getProfile'](sessionEvent);

      expect(result.success).toBe(true);
      expect(result.profile.username).toBe('user');
      expect(result.profile.roles).toEqual(['Administrator']);
      expect(result.profile.need_guide).toBe(true);
      expect(result.profile.current_step).toBe(2);
    });

    it('should normalize need_guide to boolean', async () => {
      sessionManager.createSession({ id: SENDER_ID }, { id: 1, username: 'user', roles: [] }, null);
      db.getQuery.mockResolvedValue({ id: 1, username: 'user', need_guide: 0, current_step: 0 });
      db.allQuery.mockResolvedValue([]);

      const result = await handlers['auth:getProfile'](sessionEvent);

      expect(result.profile.need_guide).toBe(false);
    });

    it('should normalize current_step to number', async () => {
      sessionManager.createSession({ id: SENDER_ID }, { id: 1, username: 'user', roles: [] }, null);
      db.getQuery.mockResolvedValue({ id: 1, username: 'user', current_step: '3' });
      db.allQuery.mockResolvedValue([]);

      const result = await handlers['auth:getProfile'](sessionEvent);

      expect(result.profile.current_step).toBe(3);
    });

    it('should return error when there is no session', async () => {
      const result = await handlers['auth:getProfile'](sessionEvent);

      expect(result.success).toBe(false);
      expect(result.message).toContain('مطلوب تسجيل الدخول');
    });

    it('should return error when user not found', async () => {
      sessionManager.createSession(
        { id: SENDER_ID },
        { id: 999, username: 'user', roles: [] },
        null,
      );
      db.getQuery.mockResolvedValue(null);

      const result = await handlers['auth:getProfile'](sessionEvent);

      expect(result.success).toBe(false);
      expect(result.message).toBe('الحساب غير موجود.');
    });
  });

  describe('auth:updateProfile', () => {
    beforeEach(() => {
      sessionManager.createSession({ id: SENDER_ID }, { id: 1, username: 'user', roles: [] }, null);
    });

    it('should update profile successfully', async () => {
      db.getQuery.mockResolvedValue(null);
      db.runQuery.mockResolvedValue({ changes: 1 });

      const result = await handlers['auth:updateProfile'](sessionEvent, {
        profileData: { first_name: 'John', last_name: 'Doe' },
      });

      expect(result.success).toBe(true);
      expect(result.message).toBe('تم تحديث الملف الشخصي بنجاح.');
    });

    it('should only write editable profile columns, never raw keys or a plain password', async () => {
      db.getQuery.mockResolvedValue(null);
      db.runQuery.mockResolvedValue({ changes: 1 });

      const result = await handlers['auth:updateProfile'](sessionEvent, {
        profileData: {
          first_name: 'John',
          status: 'active',
          branch_id: 3,
          password: 'plaintext99',
          'first_name = 1, password': 'x',
        },
      });

      expect(result.success).toBe(true);
      expect(db.runQuery).toHaveBeenCalledTimes(1);
      expect(db.runQuery).toHaveBeenCalledWith('UPDATE users SET first_name = ? WHERE id = ?', [
        'John',
        1,
      ]);
    });

    it('should store date fields as strings, since SQLite cannot bind Date objects', async () => {
      db.getQuery.mockResolvedValue(null);
      db.runQuery.mockResolvedValue({ changes: 1 });
      // The real schema converts ISO date strings into Date objects.
      userUpdateValidationSchema.validateAsync.mockResolvedValue({
        date_of_birth: new Date('1990-05-01'),
        email: '',
      });

      const result = await handlers['auth:updateProfile'](sessionEvent, { profileData: {} });

      expect(result.success).toBe(true);
      expect(db.runQuery).toHaveBeenCalledWith(
        'UPDATE users SET date_of_birth = ?, email = ? WHERE id = ?',
        ['1990-05-01T00:00:00.000Z', null, 1],
      );
    });

    it('should check username uniqueness', async () => {
      db.getQuery.mockResolvedValue({ id: 2 });

      const result = await handlers['auth:updateProfile'](sessionEvent, {
        profileData: { username: 'existing' },
      });

      expect(result.success).toBe(false);
      expect(result.message).toContain('اسم المستخدم هذا موجود مسبقاً');
    });

    it('should allow updating to same username', async () => {
      db.getQuery.mockResolvedValueOnce({ id: 1 });
      db.runQuery.mockResolvedValue({ changes: 1 });

      const result = await handlers['auth:updateProfile'](sessionEvent, {
        profileData: { username: 'sameuser' },
      });

      expect(result.success).toBe(true);
    });

    it('should return message when no fields to update', async () => {
      userUpdateValidationSchema.validateAsync.mockResolvedValue({});

      const result = await handlers['auth:updateProfile'](sessionEvent, {
        profileData: {},
      });

      expect(result.success).toBe(true);
      expect(result.message).toBe('لم يتم تحديث أي بيانات.');
    });

    it('should handle validation errors', async () => {
      const validationError = new Error('Validation failed');
      validationError.isJoi = true;
      validationError.details = [{ message: 'Invalid field' }];
      userUpdateValidationSchema.validateAsync.mockRejectedValue(validationError);

      const result = await handlers['auth:updateProfile'](sessionEvent, {
        profileData: { invalid: 'data' },
      });

      expect(result.success).toBe(false);
      expect(result.message).toContain('بيانات غير صالحة');
    });

    it('should return error when there is no session', async () => {
      sessionManager.revokeAllSessions();

      const result = await handlers['auth:updateProfile'](sessionEvent, {
        profileData: { first_name: 'John' },
      });

      expect(result.success).toBe(false);
      expect(result.message).toContain('مطلوب تسجيل الدخول');
    });
  });

  describe('auth:updatePassword', () => {
    beforeEach(() => {
      sessionManager.createSession({ id: SENDER_ID }, { id: 1, username: 'user', roles: [] }, null);
    });

    it('should return error when user not found', async () => {
      db.getQuery.mockResolvedValue(null);

      const result = await handlers['auth:updatePassword'](sessionEvent, {
        passwordData: { current_password: 'old', new_password: 'new' },
      });

      expect(result.success).toBe(false);
      expect(result.message).toBe('الحساب غير موجود.');
    });

    it('a successful change gives a password-change-only session its roles back', async () => {
      sessionManager.createSession(
        { id: SENDER_ID },
        { id: 1, username: 'user', roles: ['Superadmin'] },
        null,
        { mustChangePassword: true },
      );
      db.getQuery.mockResolvedValue({ username: 'user', password: 'hash' });
      bcrypt.compare.mockResolvedValue(true);
      bcrypt.hash.mockResolvedValue('new-hash');
      db.runQuery.mockResolvedValue({ changes: 1 });

      const result = await handlers['auth:updatePassword'](sessionEvent, {
        passwordData: {
          current_password: '123456',
          new_password: 'Zitouna#2026',
          confirm_new_password: 'Zitouna#2026',
        },
      });

      expect(result.success).toBe(true);
      expect(sessionManager.getSession(SENDER_ID).mustChangePassword).toBe(false);
    });

    it('a refused change keeps the session limited', async () => {
      sessionManager.createSession(
        { id: SENDER_ID },
        { id: 1, username: 'user', roles: ['Superadmin'] },
        null,
        { mustChangePassword: true },
      );
      db.getQuery.mockResolvedValue({ username: 'user', password: 'hash' });
      bcrypt.compare.mockResolvedValue(false);

      const result = await handlers['auth:updatePassword'](sessionEvent, {
        passwordData: { current_password: 'wrong', new_password: 'Zitouna#2026' },
      });

      expect(result.success).toBe(false);
      expect(sessionManager.getSession(SENDER_ID).mustChangePassword).toBe(true);
    });

    it('should handle validation errors', async () => {
      const validationError = new Error('Validation failed');
      validationError.isJoi = true;
      validationError.details = [{ message: 'Password too short' }];
      passwordUpdateValidationSchema.validateAsync.mockRejectedValue(validationError);

      const result = await handlers['auth:updatePassword'](sessionEvent, {
        passwordData: { current_password: 'old', new_password: '123' },
      });

      expect(result.success).toBe(false);
      expect(result.message).toContain('بيانات غير صالحة');
    });

    it('rejects a common new password', async () => {
      passwordUpdateValidationSchema.validateAsync.mockImplementation(async (data) => data);
      db.getQuery.mockResolvedValue({ username: 'mourad', password: 'hash' });
      bcrypt.compare.mockResolvedValue(true);

      const result = await handlers['auth:updatePassword'](sessionEvent, {
        passwordData: { current_password: 'old', new_password: 'password123' },
      });

      expect(result).toEqual(
        expect.objectContaining({
          success: false,
          message: 'كلمة المرور شائعة جداً، اختر كلمة مرور أخرى.',
        }),
      );
      expect(bcrypt.hash).not.toHaveBeenCalled();
      expect(db.runQuery).not.toHaveBeenCalled();
    });

    it('should handle database errors', async () => {
      db.getQuery.mockResolvedValue({ username: 'mourad', password: 'hash' });
      bcrypt.compare.mockResolvedValue(true);
      bcrypt.hash.mockResolvedValue('newhash');
      db.runQuery.mockRejectedValue(new Error('DB error'));

      const result = await handlers['auth:updatePassword'](sessionEvent, {
        passwordData: { current_password: 'old', new_password: 'Zitouna#Fes2026' },
      });

      expect(result.success).toBe(false);
      expect(result.message).toBe('حدث خطأ غير متوقع. التفاصيل في سجل البرنامج.');
    });
  });
});
