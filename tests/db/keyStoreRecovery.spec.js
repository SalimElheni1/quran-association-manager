// The key store against real files and the real electron-store (not the in-memory mock).
//
// December 2026, Windows 10 VM: after a hard reset, db-secure-config.json came back with its
// size but no content (NUL bytes). electron-store threw "Unexpected token ... is not valid JSON"
// on every launch and the database key was lost. These tests rebuild that file and check that
// the key comes back from its backup copy, and that without a backup the app stops with a clear
// message and leaves every file as it was.
const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('electron-store', () => jest.requireActual('../../node_modules/electron-store'));

const KEY = 'ab'.repeat(32);

describe('key store recovery (real electron-store, real files)', () => {
  let dir;
  let keyManager;

  const storeFile = () => path.join(dir, 'db-secure-config.json');
  const backupFile = () => path.join(dir, 'db-secure-config.backup.json');
  const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
  const corruptCopies = () => fs.readdirSync(dir).filter((f) => f.includes('.corrupt-'));

  // A fresh app launch: new module state (key store cache, salt store), same folder.
  const launch = () => {
    jest.resetModules();
    require('electron').__setUserDataDir(dir);
    keyManager = require('../../src/main/keyManager');
    return keyManager;
  };

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qbm-key-store-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  it('keeps a backup copy of the key from the first launch', () => {
    const key = launch().getDbKey();

    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(readJson(backupFile())).toEqual(readJson(storeFile()));
  });

  it('gives an install made before the backup existed its backup copy on the next launch', () => {
    const key = launch().getDbKey();
    fs.unlinkSync(backupFile());

    expect(launch().getDbKey()).toBe(key);
    expect(readJson(backupFile())).toEqual(readJson(storeFile()));
  });

  it.each([
    ['NUL bytes (the Windows VM case)', Buffer.alloc(342)],
    ['an empty file', Buffer.alloc(0)],
    ['spaces', Buffer.from(' '.repeat(120))],
    ['truncated JSON', Buffer.from('{\n\t"db-encryption-key": "enc:v1:dGVz')],
  ])('restores the key from the backup when the key file holds %s', (_label, bytes) => {
    const key = launch().getDbKey();
    fs.writeFileSync(storeFile(), bytes);

    expect(launch().getDbKey()).toBe(key);
    // The damaged file is kept aside, and the live file is readable again.
    expect(corruptCopies()).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, corruptCopies()[0]))).toEqual(bytes);
    expect(readJson(storeFile())).toEqual(readJson(backupFile()));
    // And the next launch opens it normally.
    expect(launch().getDbKey()).toBe(key);
    expect(corruptCopies()).toHaveLength(1);
  });

  it('restores the key when its file was emptied to {} or deleted', () => {
    const key = launch().getDbKey();
    fs.writeFileSync(storeFile(), '{}');
    expect(launch().getDbKey()).toBe(key);

    fs.unlinkSync(storeFile());
    expect(launch().getDbKey()).toBe(key);
  });

  it('stops with a clear message and touches nothing when the key file and backup are both damaged', () => {
    launch().getDbKey();
    fs.writeFileSync(storeFile(), Buffer.alloc(342));
    fs.writeFileSync(backupFile(), Buffer.alloc(100));

    const km = launch();
    let thrown;
    try {
      km.getDbKey();
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(km.KeyStoreDamagedError);
    expect(thrown.code).toBe('KEY_STORE_DAMAGED');
    expect(thrown.message).toContain(dir);
    expect(thrown.message).toContain('quran_assoc_manager.sqlite');
    // No new key was generated over the damaged file, and nothing was moved.
    expect(fs.readFileSync(storeFile())).toEqual(Buffer.alloc(342));
    expect(fs.readFileSync(backupFile())).toEqual(Buffer.alloc(100));
    expect(corruptCopies()).toHaveLength(0);
  });

  it('stops the same way when the key file is damaged and there was never a backup', () => {
    fs.writeFileSync(storeFile(), Buffer.alloc(342));

    const km = launch();
    expect(() => km.getDbKey()).toThrow(expect.objectContaining({ code: 'KEY_STORE_DAMAGED' }));
    expect(fs.readFileSync(storeFile())).toEqual(Buffer.alloc(342));
  });

  it('updates the backup when the key is rotated (SEC-017)', () => {
    launch().getDbKey();
    keyManager.setPendingDbKey(KEY);
    expect(readJson(backupFile())['db-encryption-key-pending']).toBeDefined();

    keyManager.promotePendingDbKey();
    expect(readJson(backupFile())['db-encryption-key-pending']).toBeUndefined();
    expect(readJson(backupFile())).toEqual(readJson(storeFile()));

    // The rotated key is what comes back from the backup after a damaged key file.
    fs.writeFileSync(storeFile(), Buffer.alloc(342));
    expect(launch().getDbKey()).toBe(KEY);
  });

  it('still migrates a key store written by a version before safeStorage', () => {
    // Written with the legacy hardcoded encryptionKey, as versions before 1.3 did.
    const Store = jest.requireActual('../../node_modules/electron-store');
    require('electron').__setUserDataDir(dir);
    const legacy = new Store({
      name: 'db-secure-config',
      encryptionKey: 'your-base64-encoded-master-key',
    });
    legacy.set('db-encryption-key', KEY);

    expect(launch().getDbKey()).toBe(KEY);
    expect(readJson(storeFile())['db-encryption-key']).toMatch(/^enc:v1:/);
    expect(readJson(backupFile())).toEqual(readJson(storeFile()));
    expect(corruptCopies()).toHaveLength(0);
  });

  // The salt store next to it can be damaged the same way. keyManager.js opened it as soon as it
  // was loaded, so the app then failed on every launch. Nothing depends on the salt's value (it
  // is only copied into backups): the damaged file is moved aside and a new salt is made.
  describe('damaged salt file (db-salt-config.json)', () => {
    const saltFile = () => path.join(dir, 'db-salt-config.json');

    it.each([
      ['NUL bytes', Buffer.alloc(60)],
      ['an empty file', Buffer.alloc(0)],
      ['truncated JSON', Buffer.from('{\n\t"db-salt": "a1b2')],
    ])(
      'starts with a new salt and the same database key when the file holds %s',
      (_label, bytes) => {
        const first = launch();
        const key = first.getDbKey();
        const salt = first.getDbSalt();
        fs.writeFileSync(saltFile(), bytes);

        const next = launch();
        expect(next.getDbKey()).toBe(key);
        const newSalt = next.getDbSalt();
        expect(newSalt).toMatch(/^[0-9a-f]{32}$/);
        expect(newSalt).not.toBe(salt);
        expect(readJson(saltFile())).toEqual({ 'db-salt': newSalt });

        // The damaged file is kept aside, byte for byte.
        expect(corruptCopies()).toHaveLength(1);
        expect(corruptCopies()[0]).toMatch(/^db-salt-config\.corrupt-.+\.json$/);
        expect(fs.readFileSync(path.join(dir, corruptCopies()[0])).equals(bytes)).toBe(true);

        // The launch after that is an ordinary one.
        expect(launch().getDbSalt()).toBe(newSalt);
        expect(corruptCopies()).toHaveLength(1);
      },
    );

    it('says so in the log, on that launch only', () => {
      const logText = () => fs.readFileSync(path.join(dir, 'app-logs.txt'), 'utf8');
      const reports = () => logText().split('db-salt-config.json was damaged').length - 1;
      launch().getDbSalt();
      expect(reports()).toBe(0);
      fs.writeFileSync(saltFile(), Buffer.alloc(60));

      launch().getDbSalt();
      expect(reports()).toBe(1);
      launch().getDbSalt();
      expect(reports()).toBe(1);
    });

    it('restores the key from its backup when both files were damaged by the same power cut', () => {
      const key = launch().getDbKey();
      launch().getDbSalt();
      fs.writeFileSync(saltFile(), Buffer.alloc(60));
      fs.writeFileSync(storeFile(), Buffer.alloc(342));

      const next = launch();
      expect(next.getDbKey()).toBe(key);
      expect(next.getDbSalt()).toMatch(/^[0-9a-f]{32}$/);
      expect(corruptCopies()).toHaveLength(2);
    });

    it('keeps a readable salt file as it is', () => {
      const salt = launch().getDbSalt();
      const before = fs.readFileSync(saltFile());

      expect(launch().getDbSalt()).toBe(salt);
      expect(fs.readFileSync(saltFile()).equals(before)).toBe(true);
      expect(corruptCopies()).toHaveLength(0);
    });
  });
});
