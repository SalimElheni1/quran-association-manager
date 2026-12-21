// The salt store (db-salt-config.json) against real files and the real electron-store.
//
// A power cut can leave it empty or full of NUL bytes, like the key store
// (keyStoreRecovery.spec.js). keyManager.js opened it as soon as it was loaded, so the app then
// failed on every launch. Nothing depends on the salt's value (it is only copied into backups):
// the damaged file is moved aside and a new salt is made.
const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('electron-store', () => jest.requireActual('../../node_modules/electron-store'));

describe('salt store recovery (real electron-store, real files)', () => {
  let dir;

  const saltFile = () => path.join(dir, 'db-salt-config.json');
  const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
  const corruptCopies = () => fs.readdirSync(dir).filter((f) => f.includes('.corrupt-'));

  // A fresh app launch: new module state, same folder.
  const launch = () => {
    jest.resetModules();
    require('electron').__setUserDataDir(dir);
    return require('../../src/main/keyManager');
  };

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qbm-salt-store-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  it.each([
    ['NUL bytes', Buffer.alloc(60)],
    ['an empty file', Buffer.alloc(0)],
    ['truncated JSON', Buffer.from('{\n\t"db-salt": "a1b2')],
  ])('starts with a new salt and the same database key when the file holds %s', (_label, bytes) => {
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
  });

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
    fs.writeFileSync(path.join(dir, 'db-secure-config.json'), Buffer.alloc(342));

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
