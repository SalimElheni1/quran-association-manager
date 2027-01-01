const {
  ERRORS,
  PUBLIC_CHANNELS,
  PASSWORD_CHANGE_CHANNELS,
  CHANNEL_ROLES,
  ROLES,
  installIpcGuard,
  holdProtectedChannelsUntil,
  getPolicy,
  isAllowedSender,
} = require('../src/main/ipcSecurity');
const sessionManager = require('../src/main/sessionManager');
const { validateChannelArgs, hasArgSchema } = require('../src/main/ipcValidation');
const logger = require('../src/main/logger');

// The guard's argument check is driven by these mocks here; the real schemas are tested with
// the real Joi in tests/ipcValidation.spec.js.
jest.mock('../src/main/ipcValidation', () => ({
  validateChannelArgs: jest.fn(() => null),
  hasArgSchema: jest.fn(() => true),
}));

jest.mock('../src/main/logger', () => ({
  log: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  initializeLogFile: jest.fn(),
  getLogFilePath: jest.fn(),
  clearLogFile: jest.fn(),
}));

const path = require('path');
const { pathToFileURL } = require('url');

const DEV_URL = 'http://localhost:3000';
// The page index.js loads with mainWindow.loadFile().
const PROD_URL = pathToFileURL(path.resolve(__dirname, '../dist/renderer/index.html')).href;
const FOREIGN_URL = 'https://evil.example.com';

function createFakeIpcMain() {
  const handlers = new Map();
  const ons = new Map();
  const fake = {
    handle: (channel, fn) => handlers.set(channel, fn),
    on: (channel, fn) => ons.set(channel, fn),
    handlers,
    ons,
  };
  return fake;
}

function makeEvent(senderId, url = DEV_URL) {
  return { sender: { id: senderId, getURL: () => url } };
}

function makeGuard() {
  const ipcMain = createFakeIpcMain();
  installIpcGuard(ipcMain);
  return ipcMain;
}

describe('ipcSecurity', () => {
  beforeEach(() => {
    sessionManager.revokeAllSessions();
    validateChannelArgs.mockReset().mockReturnValue(null);
    hasArgSchema.mockReset().mockReturnValue(true);
    logger.warn.mockClear();
  });

  afterEach(() => {
    sessionManager.revokeAllSessions();
  });

  describe('isAllowedSender', () => {
    it('accepts the dev server URL and the packaged renderer file', () => {
      expect(isAllowedSender({ getURL: () => DEV_URL })).toBe(true);
      expect(isAllowedSender({ getURL: () => PROD_URL })).toBe(true);
    });

    it('accepts the packaged page with a route in its hash', () => {
      expect(isAllowedSender({ getURL: () => `${PROD_URL}#/students` })).toBe(true);
    });

    it('rejects another file that only looks like the renderer page', () => {
      expect(isAllowedSender({ getURL: () => 'file:///tmp/evil/dist/renderer/index.html' })).toBe(
        false,
      );
      expect(isAllowedSender({ getURL: () => `${PROD_URL}.evil.html` })).toBe(false);
      expect(isAllowedSender({ getURL: () => 'file:///tmp/x.html?dist/renderer/index.html' })).toBe(
        false,
      );
    });

    it('rejects foreign URLs, empty URLs, and malformed senders', () => {
      expect(isAllowedSender({ getURL: () => FOREIGN_URL })).toBe(false);
      expect(isAllowedSender({ getURL: () => '' })).toBe(false);
      expect(isAllowedSender({ getURL: () => 'http://localhost:3001' })).toBe(false);
      expect(isAllowedSender({ getURL: () => 'http://localhost:3000.evil.com' })).toBe(false);
      expect(isAllowedSender({})).toBe(false);
      expect(isAllowedSender(null)).toBe(false);
    });
  });

  describe('getPolicy', () => {
    it('marks public channels as public', () => {
      for (const channel of PUBLIC_CHANNELS) {
        expect(getPolicy(channel)).toEqual({ public: true, roles: null, unknown: false });
      }
    });

    it('resolves roles for protected channels', () => {
      expect(getPolicy('students:get').roles).toEqual(ROLES.SESSION);
      expect(getPolicy('users:add').roles).toEqual(ROLES.SUPERADMIN);
      expect(getPolicy('users:get').roles).toEqual(ROLES.FINANCE);
    });

    it('flags unknown channels for warning', () => {
      expect(getPolicy('some:future-channel').unknown).toBe(true);
    });
  });

  describe('matrix sanity', () => {
    it('has no channel in both public and role sets', () => {
      for (const channel of PUBLIC_CHANNELS) {
        expect(CHANNEL_ROLES).not.toHaveProperty(channel);
      }
    });

    it('only references known role names', () => {
      const knownRoles = new Set([
        'Superadmin',
        'Administrator',
        'FinanceManager',
        'SessionSupervisor',
      ]);
      for (const roles of Object.values(CHANNEL_ROLES)) {
        for (const role of roles) {
          expect(knownRoles.has(role)).toBe(true);
        }
      }
    });
  });

  describe('handle guard', () => {
    it('allows public channels without a session', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn().mockResolvedValue({ ok: true });
      ipcMain.handle('settings:getLogo', handler);

      const result = await ipcMain.handlers.get('settings:getLogo')(makeEvent(1));

      expect(result).toEqual({ ok: true });
      expect(handler).toHaveBeenCalled();
    });

    it('rejects protected channels when there is no session', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn();
      ipcMain.handle('students:get', handler);

      await expect(ipcMain.handlers.get('students:get')(makeEvent(1))).rejects.toThrow(
        ERRORS.AUTH_REQUIRED,
      );
      expect(handler).not.toHaveBeenCalled();
    });

    it('sends the window back to the login page once its session has ended', async () => {
      const ipcMain = makeGuard();
      ipcMain.handle('students:get', jest.fn().mockResolvedValue([]));
      const sentBy = async () => {
        const event = makeEvent(1);
        event.sender.send = jest.fn();
        await ipcMain.handlers
          .get('students:get')(event)
          .catch(() => {});
        return event.sender.send.mock.calls;
      };
      const user = { id: 10, username: 'admin', roles: ['Superadmin'] };

      sessionManager.createSession({ id: 1 }, user, null);
      expect(await sentBy()).toEqual([]);
      sessionManager.createSession({ id: 1 }, user, Date.now() - 1000);
      expect(await sentBy()).toEqual([['force-logout']]);
    });

    it('rejects protected channels from foreign sender URLs', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn();
      ipcMain.handle('students:get', handler);

      await expect(ipcMain.handlers.get('students:get')(makeEvent(1, FOREIGN_URL))).rejects.toThrow(
        ERRORS.SENDER_REJECTED,
      );
      expect(handler).not.toHaveBeenCalled();
    });

    it('rejects protected channels after the session is revoked (logout)', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn();
      ipcMain.handle('students:get', handler);

      sessionManager.createSession(
        { id: 1 },
        { id: 10, username: 'admin', roles: ['Superadmin'] },
        null,
      );
      sessionManager.revokeSession(1);

      await expect(ipcMain.handlers.get('students:get')(makeEvent(1))).rejects.toThrow(
        ERRORS.AUTH_REQUIRED,
      );
      expect(handler).not.toHaveBeenCalled();
    });

    it('rejects protected channels when the session is expired', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn();
      ipcMain.handle('students:get', handler);

      sessionManager.createSession(
        { id: 1 },
        { id: 10, username: 'admin', roles: ['Superadmin'] },
        Date.now() - 1000,
      );

      await expect(ipcMain.handlers.get('students:get')(makeEvent(1))).rejects.toThrow(
        ERRORS.AUTH_REQUIRED,
      );
      expect(handler).not.toHaveBeenCalled();
    });

    it('denies access when the session role is not allowed', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn();
      ipcMain.handle('users:add', handler);

      sessionManager.createSession(
        { id: 1 },
        { id: 10, username: 'finance', roles: ['FinanceManager'] },
        null,
      );

      await expect(ipcMain.handlers.get('users:add')(makeEvent(1))).rejects.toThrow(
        ERRORS.FORBIDDEN,
      );
      expect(handler).not.toHaveBeenCalled();
    });

    it('allows access when the session role is allowed', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn().mockResolvedValue([1, 2, 3]);
      ipcMain.handle('students:get', handler);
      const event = makeEvent(1);

      sessionManager.createSession(
        { id: 1 },
        { id: 10, username: 'supervisor', roles: ['SessionSupervisor'] },
        null,
      );

      const result = await ipcMain.handlers.get('students:get')(event, { status: 'active' });

      expect(result).toEqual([1, 2, 3]);
      expect(handler).toHaveBeenCalledWith(event, { status: 'active' });
    });
  });

  // index.js opens the window before the fee catch-up and the schedulers start; protected
  // channels wait for them so no screen reads charges while they are being added.
  describe('start-up maintenance', () => {
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    const loggedIn = () =>
      sessionManager.createSession(
        { id: 1 },
        { id: 10, username: 'admin', roles: ['Superadmin'] },
        null,
      );

    afterEach(() => holdProtectedChannelsUntil(Promise.resolve()));

    it('holds protected channels until it has finished', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn().mockResolvedValue('charges');
      ipcMain.handle('student-fees:getAll', handler);
      loggedIn();
      let finish;
      holdProtectedChannelsUntil(new Promise((resolve) => (finish = resolve)));

      const call = ipcMain.handlers.get('student-fees:getAll')(makeEvent(1));
      await flush();
      expect(handler).not.toHaveBeenCalled();

      finish();
      await expect(call).resolves.toBe('charges');
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('lets the login screen through while it runs', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn().mockResolvedValue({ needsSetup: false });
      ipcMain.handle('get-initial-credentials', handler);
      holdProtectedChannelsUntil(new Promise(() => {}));

      await expect(ipcMain.handlers.get('get-initial-credentials')(makeEvent(1))).resolves.toEqual({
        needsSetup: false,
      });
    });

    it('releases protected channels when it fails', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn().mockResolvedValue([]);
      ipcMain.handle('students:get', handler);
      loggedIn();
      const failed = Promise.reject(new Error('catch-up failed'));
      failed.catch(() => {}); // index.js logs it; here it only must not hold the channels
      holdProtectedChannelsUntil(failed);

      await expect(ipcMain.handlers.get('students:get')(makeEvent(1))).resolves.toEqual([]);
    });
  });

  describe('matrix enforcement (every classified channel)', () => {
    const allRoles = Object.values(ROLES).flat();
    const uniqueRoles = [...new Set(allRoles)];

    for (const [channel, allowedRoles] of Object.entries(CHANNEL_ROLES)) {
      it(`enforces ${allowedRoles.join('/')} for ${channel}`, async () => {
        const ipcMain = makeGuard();
        const handler = jest.fn().mockResolvedValue('ok');
        ipcMain.handle(channel, handler);
        const wrapped = ipcMain.handlers.get(channel);

        for (const role of allowedRoles) {
          sessionManager.revokeAllSessions();
          sessionManager.createSession({ id: 1 }, { id: 10, username: role, roles: [role] }, null);
          await expect(wrapped(makeEvent(1), 'a')).resolves.toBe('ok');
        }

        handler.mockClear();
        for (const role of uniqueRoles.filter((r) => !allowedRoles.includes(r))) {
          sessionManager.revokeAllSessions();
          sessionManager.createSession({ id: 1 }, { id: 10, username: role, roles: [role] }, null);
          await expect(wrapped(makeEvent(1), 'a')).rejects.toThrow(ERRORS.FORBIDDEN);
          expect(handler).not.toHaveBeenCalled();
          handler.mockClear();
        }

        sessionManager.revokeAllSessions();
        await expect(wrapped(makeEvent(1), 'a')).rejects.toThrow(ERRORS.AUTH_REQUIRED);
      });
    }
  });

  describe('argument validation (SEC-011)', () => {
    const PROBLEM = 'argument 1: "value" must be a number';

    it('passes valid arguments through to the handler', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn().mockResolvedValue('ok');
      ipcMain.handle('students:getById', handler);
      sessionManager.createSession(
        { id: 1 },
        { id: 10, username: 'a', roles: ['Superadmin'] },
        null,
      );

      await expect(ipcMain.handlers.get('students:getById')(makeEvent(1), 7)).resolves.toBe('ok');
      expect(validateChannelArgs).toHaveBeenCalledWith('students:getById', [7]);
      expect(handler).toHaveBeenCalledWith(expect.anything(), 7);
    });

    it('rejects invalid arguments before the handler, logging the reason but not the values', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn();
      ipcMain.handle('students:getById', handler);
      sessionManager.createSession(
        { id: 1 },
        { id: 10, username: 'a', roles: ['Superadmin'] },
        null,
      );
      validateChannelArgs.mockReturnValue(PROBLEM);

      await expect(
        ipcMain.handlers.get('students:getById')(makeEvent(1), 'CIN 12345678'),
      ).rejects.toThrow(ERRORS.INVALID_INPUT);
      expect(ERRORS.INVALID_INPUT).toBe('بيانات غير صالحة.');
      expect(handler).not.toHaveBeenCalled();
      const logged = logger.warn.mock.calls.map(([message]) => message).join('\n');
      expect(logged).toContain('students:getById');
      expect(logged).toContain(PROBLEM);
      expect(logged).not.toContain('CIN 12345678');
    });

    it('checks authorization before the arguments', async () => {
      const ipcMain = makeGuard();
      ipcMain.handle('students:getById', jest.fn());
      validateChannelArgs.mockReturnValue(PROBLEM);

      await expect(ipcMain.handlers.get('students:getById')(makeEvent(1), 'x')).rejects.toThrow(
        ERRORS.AUTH_REQUIRED,
      );
    });

    it('validates public channels too', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn();
      ipcMain.handle('auth:login', handler);
      validateChannelArgs.mockReturnValue(PROBLEM);

      await expect(ipcMain.handlers.get('auth:login')(makeEvent(1), null)).rejects.toThrow(
        ERRORS.INVALID_INPUT,
      );
      expect(handler).not.toHaveBeenCalled();
    });

    it('silently drops an `on` message with invalid arguments', () => {
      const ipcMain = makeGuard();
      const handler = jest.fn();
      ipcMain.on('logout', handler);
      sessionManager.createSession(
        { id: 1 },
        { id: 10, username: 'admin', roles: ['Superadmin'] },
        null,
      );
      validateChannelArgs.mockReturnValue(PROBLEM);

      expect(ipcMain.ons.get('logout')(makeEvent(1), { not: 'expected' })).toBeUndefined();
      expect(handler).not.toHaveBeenCalled();
    });

    it('reports a channel registered without an argument schema', () => {
      hasArgSchema.mockReturnValue(false);
      const ipcMain = makeGuard();
      ipcMain.handle('brand-new:channel', jest.fn());

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('"brand-new:channel" has no argument schema'),
      );
    });
  });

  describe('a session that must change its legacy password first', () => {
    const legacyLogin = (senderId) =>
      sessionManager.createSession(
        { id: senderId },
        { id: 10, username: 'legacy', roles: ['Superadmin'] },
        null,
        { mustChangePassword: true },
      );

    it('can only change the password, read the profile and log out', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn().mockResolvedValue({ success: true });
      ['students:get', 'users:add', 'auth:updatePassword', 'auth:getProfile'].forEach((c) =>
        ipcMain.handle(c, handler),
      );
      const logout = jest.fn();
      ipcMain.on('logout', logout);
      legacyLogin(1);

      await expect(ipcMain.handlers.get('students:get')(makeEvent(1))).rejects.toThrow(
        ERRORS.PASSWORD_CHANGE_REQUIRED,
      );
      await expect(ipcMain.handlers.get('users:add')(makeEvent(1), {})).rejects.toThrow(
        ERRORS.PASSWORD_CHANGE_REQUIRED,
      );
      expect(handler).not.toHaveBeenCalled();

      await ipcMain.handlers.get('auth:getProfile')(makeEvent(1));
      await ipcMain.handlers.get('auth:updatePassword')(makeEvent(1), { passwordData: {} });
      ipcMain.ons.get('logout')(makeEvent(1));
      expect(handler).toHaveBeenCalledTimes(2);
      expect(logout).toHaveBeenCalled();
    });

    it('gets its roles back once the password is changed', async () => {
      const ipcMain = makeGuard();
      const handler = jest.fn().mockResolvedValue([]);
      ipcMain.handle('students:get', handler);
      legacyLogin(1);

      sessionManager.clearMustChangePassword(1);

      await ipcMain.handlers.get('students:get')(makeEvent(1));
      expect(handler).toHaveBeenCalled();
    });

    it('keeps the allowed list to what the change screen needs', () => {
      expect([...PASSWORD_CHANGE_CHANNELS].sort()).toEqual([
        'auth:getProfile',
        'auth:updatePassword',
        'logout',
      ]);
    });
  });

  describe('errors from the database', () => {
    const loggedIn = () =>
      sessionManager.createSession(
        { id: 1 },
        { id: 10, username: 'a', roles: ['Superadmin'] },
        null,
      );

    it('reach the window as an Arabic message; the SQL error only goes to the log', async () => {
      const ipcMain = makeGuard();
      const sqlError = Object.assign(
        new Error("CHECK constraint failed: status IN ('present', 'absent', 'late')"),
        { code: 'SQLITE_CONSTRAINT_CHECK' },
      );
      ipcMain.handle('attendance:save', jest.fn().mockRejectedValue(sqlError));
      loggedIn();

      const failure = ipcMain.handlers.get('attendance:save')(makeEvent(1), {
        classId: 1,
        date: '2026-10-01',
        records: {},
      });

      await expect(failure).rejects.toThrow(ERRORS.DATABASE);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('attendance:save'),
        sqlError,
      );
    });

    it('are recognised by their text when a handler re-threw them without the code', async () => {
      const ipcMain = makeGuard();
      ipcMain.handle(
        'inventory:add',
        jest
          .fn()
          .mockRejectedValue(new Error('NOT NULL constraint failed: inventory_items.category')),
      );
      loggedIn();

      await expect(ipcMain.handlers.get('inventory:add')(makeEvent(1), {})).rejects.toThrow(
        ERRORS.DATABASE,
      );
    });

    it('leave the messages handlers write themselves as they are', async () => {
      const ipcMain = makeGuard();
      ipcMain.handle(
        'students:delete',
        jest.fn().mockRejectedValue(new Error('لا يمكن حذف هذا الطالب.')),
      );
      loggedIn();

      await expect(ipcMain.handlers.get('students:delete')(makeEvent(1), 3)).rejects.toThrow(
        'لا يمكن حذف هذا الطالب.',
      );
    });
  });

  describe('messages that are not in Arabic', () => {
    const UNEXPECTED = 'حدث خطأ غير متوقع. التفاصيل في سجل البرنامج.';
    const run = (handler) => {
      const ipcMain = makeGuard();
      ipcMain.handle('students:delete', handler);
      sessionManager.createSession(
        { id: 1 },
        { id: 10, username: 'a', roles: ['Superadmin'] },
        null,
      );
      return ipcMain.handlers.get('students:delete')(makeEvent(1), 3);
    };

    it('are replaced and logged when thrown', async () => {
      const error = new Error('Something broke');
      await expect(run(jest.fn().mockRejectedValue(error))).rejects.toThrow(UNEXPECTED);
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('students:delete'), error);
    });

    it('are replaced in a failed result, the rest of it kept', async () => {
      const handler = jest.fn().mockResolvedValue({ success: false, message: 'Oops', code: 7 });
      await expect(run(handler)).resolves.toEqual({
        success: false,
        message: UNEXPECTED,
        code: 7,
      });
    });

    it('are not looked for in a successful result', async () => {
      const result = { success: true, message: 'OK' };
      await expect(run(jest.fn().mockResolvedValue(result))).resolves.toBe(result);
    });
  });

  describe('on guard', () => {
    it('allows public event channels without a session', () => {
      // No event channel is public today; one added later goes through the same path.
      PUBLIC_CHANNELS.add('test:public-event');
      try {
        const ipcMain = makeGuard();
        const handler = jest.fn();
        ipcMain.on('test:public-event', handler);
        const event = makeEvent(1);

        ipcMain.ons.get('test:public-event')(event, 'Hello');

        expect(handler).toHaveBeenCalledWith(event, 'Hello');
      } finally {
        PUBLIC_CHANNELS.delete('test:public-event');
      }
    });

    it('has no toast relay channels any more (nothing listened to them)', () => {
      expect(PUBLIC_CHANNELS.has('ui:show-error-toast')).toBe(false);
      expect(PUBLIC_CHANNELS.has('ui:show-success-toast')).toBe(false);
    });

    it('drops logout when there is no session', () => {
      const ipcMain = makeGuard();
      const handler = jest.fn();
      ipcMain.on('logout', handler);

      ipcMain.ons.get('logout')(makeEvent(1));

      expect(handler).not.toHaveBeenCalled();
    });

    it('forwards logout when a session exists', () => {
      const ipcMain = makeGuard();
      const handler = jest.fn();
      ipcMain.on('logout', handler);

      sessionManager.createSession(
        { id: 1 },
        { id: 10, username: 'admin', roles: ['Superadmin'] },
        null,
      );

      ipcMain.ons.get('logout')(makeEvent(1));

      expect(handler).toHaveBeenCalled();
    });

    it('drops logout from foreign senders', () => {
      const ipcMain = makeGuard();
      const handler = jest.fn();
      ipcMain.on('logout', handler);

      sessionManager.createSession(
        { id: 1 },
        { id: 10, username: 'admin', roles: ['Superadmin'] },
        null,
      );

      ipcMain.ons.get('logout')(makeEvent(1, FOREIGN_URL));

      expect(handler).not.toHaveBeenCalled();
    });
  });
});
