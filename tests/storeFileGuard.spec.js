// storeFileGuard against real files in a temporary folder (the main-process project maps 'fs'
// to a mock; this spec puts the real module back).
jest.mock('fs', () => jest.requireActual('node:fs'));

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  writeFileDurably,
  readJsonStoreFile,
  corruptFilePath,
  quarantineFile,
  quarantineIfCorrupt,
} = require('../src/main/storeFileGuard');

describe('storeFileGuard', () => {
  let dir;
  const file = () => path.join(dir, 'config.json');

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qbm-store-guard-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  describe('writeFileDurably', () => {
    it('writes a new file and replaces an existing one, leaving no temporary file', () => {
      writeFileDurably(file(), '{"a":1}');
      writeFileDurably(file(), '{"a":2}');

      expect(fs.readFileSync(file(), 'utf8')).toBe('{"a":2}');
      expect(fs.readdirSync(dir)).toEqual(['config.json']);
    });

    it('flushes the data to disk before it replaces the file', () => {
      const order = [];
      const realFsync = fs.fsyncSync;
      const realRename = fs.renameSync;
      jest.spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
        order.push('fsync');
        return realFsync(fd);
      });
      jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        order.push('rename');
        return realRename(from, to);
      });

      writeFileDurably(file(), '{}');

      expect(order.indexOf('fsync')).toBeGreaterThanOrEqual(0);
      expect(order.indexOf('fsync')).toBeLessThan(order.indexOf('rename'));
    });

    it('keeps the old file whole and removes the temporary file when the write fails', () => {
      fs.writeFileSync(file(), '{"old":true}');
      jest.spyOn(fs, 'fsyncSync').mockImplementation(() => {
        throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
      });

      expect(() => writeFileDurably(file(), '{"new":true}')).toThrow('disk full');
      expect(fs.readFileSync(file(), 'utf8')).toBe('{"old":true}');
      expect(fs.readdirSync(dir)).toEqual(['config.json']);
    });

    it('retries a rename that Windows reports as locked', () => {
      const realRename = fs.renameSync;
      let calls = 0;
      jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        calls += 1;
        if (calls === 1) throw Object.assign(new Error('locked'), { code: 'EPERM' });
        return realRename(from, to);
      });

      writeFileDurably(file(), '{"ok":true}');

      expect(calls).toBe(2);
      expect(fs.readFileSync(file(), 'utf8')).toBe('{"ok":true}');
    });
  });

  describe('readJsonStoreFile', () => {
    it('reports a missing file', () => {
      expect(readJsonStoreFile(file())).toEqual({ state: 'missing' });
    });

    it('returns the object of a readable file', () => {
      fs.writeFileSync(file(), '{"a":1}');
      expect(readJsonStoreFile(file())).toEqual({ state: 'ok', data: { a: 1 } });
    });

    it.each([
      ['NUL bytes', Buffer.alloc(64)],
      ['an empty file', Buffer.alloc(0)],
      ['spaces', Buffer.from('          ')],
      ['truncated JSON', Buffer.from('{"a":')],
      ['a JSON array', Buffer.from('[1,2]')],
      ['JSON null', Buffer.from('null')],
    ])('reports %s as corrupt', (_label, bytes) => {
      fs.writeFileSync(file(), bytes);
      expect(readJsonStoreFile(file())).toEqual({ state: 'corrupt', size: bytes.length });
    });
  });

  describe('quarantineFile', () => {
    it('moves the file to a dated .corrupt name with its bytes intact', () => {
      fs.writeFileSync(file(), Buffer.alloc(10));
      const now = new Date('2026-12-12T16:03:52.658Z');

      const moved = quarantineFile(file(), now);

      expect(moved).toBe(path.join(dir, 'config.corrupt-2026-12-12T16-03-52-658Z.json'));
      expect(moved).toBe(corruptFilePath(file(), now));
      expect(fs.existsSync(file())).toBe(false);
      expect(fs.readFileSync(moved)).toEqual(Buffer.alloc(10));
    });

    it('returns null when the file can be neither moved nor copied', () => {
      expect(quarantineFile(file())).toBeNull();
    });
  });

  describe('quarantineIfCorrupt', () => {
    it('leaves a readable or missing file alone', () => {
      expect(quarantineIfCorrupt(file())).toBeNull();
      fs.writeFileSync(file(), '{"a":1}');
      expect(quarantineIfCorrupt(file())).toBeNull();
      expect(fs.readFileSync(file(), 'utf8')).toBe('{"a":1}');
    });

    it('moves an unreadable file aside so the store starts empty', () => {
      fs.writeFileSync(file(), Buffer.alloc(32));

      const moved = quarantineIfCorrupt(file());

      expect(moved).toMatch(/config\.corrupt-.*\.json$/);
      expect(fs.existsSync(file())).toBe(false);
      expect(fs.existsSync(moved)).toBe(true);
    });
  });
});
