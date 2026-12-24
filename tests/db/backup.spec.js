// Writing a backup (backupManager.runBackup) against a real encrypted database: the archive it
// writes comes back through the restore, photos included, and writing it does not hold the main
// process (every IPC call and the window wait while it is held).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');
const { useRealDb } = require('./helpers/realDb');
const { addStudent } = require('./helpers/fixtures');
const { registerStudentHandlers } = require('../../src/main/handlers/studentHandlers');
const { runBackup } = require('../../src/main/backupManager');
const { replaceDatabase } = require('../../src/main/importManager');

const ctx = useRealDb({ register: [registerStudentHandlers] });

const TRANSFER_KEY = 'branch-transfer-key-123';
const settings = { association_transfer_key: TRANSFER_KEY };

const assetsDir = () => path.join(ctx.dir, 'assets');
const studentNames = () => ctx.all('SELECT name FROM students ORDER BY name').map((r) => r.name);

/** Writes a file under userData/assets and returns its content. */
function writeAsset(relativePath, content) {
  const file = path.join(assetsDir(), relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return content;
}

/** Runs fn and measures the longest time the main process could run nothing else meanwhile. */
async function longestBlock(fn) {
  let running = true;
  let last = performance.now();
  let longestBlockMs = 0;
  const turn = () => {
    const now = performance.now();
    longestBlockMs = Math.max(longestBlockMs, now - last);
    last = now;
    if (running) setImmediate(turn);
  };
  setImmediate(turn);
  const result = await fn();
  await new Promise((resolve) => setImmediate(resolve)); // records the gap that ends with fn
  running = false;
  return { result, longestBlockMs };
}

beforeEach(async () => {
  await ctx.resetDatabase();
  ctx.setSettings(settings);
  ctx.quietLogs();
});

afterEach(() => {
  fs.rmSync(assetsDir(), { recursive: true, force: true });
});

test('a new backup comes back through the restore, with its photos', async () => {
  await addStudent(ctx, { name: 'في النسخة' });
  const photo = writeAsset('students/صورة الطالب.jpg', crypto.randomBytes(64 * 1024));
  const logo = writeAsset('logo.png', Buffer.from('logo'));
  const empty = writeAsset('notes/empty.txt', Buffer.alloc(0));
  const backupFile = path.join(ctx.dir, 'backup.qdb');

  const backup = await runBackup(settings, backupFile);
  expect(backup.success).toBe(true);
  await addStudent(ctx, { name: 'بعد النسخة' });
  fs.rmSync(assetsDir(), { recursive: true, force: true });

  const result = await replaceDatabase(backupFile, 'pw', undefined, settings);

  expect(result.success).toBe(true);
  expect(studentNames()).toEqual(['في النسخة']);
  expect(fs.readFileSync(path.join(assetsDir(), 'students/صورة الطالب.jpg'))).toEqual(photo);
  expect(fs.readFileSync(path.join(assetsDir(), 'logo.png'))).toEqual(logo);
  expect(fs.readFileSync(path.join(assetsDir(), 'notes/empty.txt'))).toEqual(empty);
});

test('the main process keeps answering while a backup is written', async () => {
  await addStudent(ctx, { name: 'طالب' });
  // Photos do not compress: 8 MB took 0.6 s to compress on the main thread.
  writeAsset('students/photo.jpg', crypto.randomBytes(8 * 1024 * 1024));

  const { result: backup, longestBlockMs } = await longestBlock(() =>
    runBackup(settings, path.join(ctx.dir, 'backup.qdb')),
  );

  expect(backup.success).toBe(true);
  expect(longestBlockMs).toBeLessThan(200);
});
