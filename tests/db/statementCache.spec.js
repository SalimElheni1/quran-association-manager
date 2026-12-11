// The query helpers (runQuery/getQuery/allQuery) keep the prepared statements of the open
// connection: a query that runs again is not compiled again. A statement belongs to its
// connection, so a reopened, restored or re-keyed database must still be read correctly.
const path = require('path');
const { useRealDb } = require('./helpers/realDb');
const { addStudent } = require('./helpers/fixtures');
const { registerStudentHandlers } = require('../../src/main/handlers/studentHandlers');
const { runBackup } = require('../../src/main/backupManager');
const { replaceDatabase } = require('../../src/main/importManager');
const db = require('../../src/db/db');

const ctx = useRealDb({ register: [registerStudentHandlers] });

const TRANSFER_KEY = 'branch-transfer-key-123';

beforeEach(async () => {
  await ctx.resetDatabase();
  ctx.quietLogs();
});

/** The SQL texts the open connection compiles while `fn` runs. */
async function compiledDuring(fn) {
  const spy = jest.spyOn(db.getDb(), 'prepare');
  try {
    await fn();
    return spy.mock.calls.map(([sql]) => sql);
  } finally {
    spy.mockRestore();
  }
}

const studentNames = () =>
  db.allQuery('SELECT name FROM students ORDER BY name').then((rows) => rows.map((r) => r.name));

describe('the prepared statements of the query helpers', () => {
  test('a query is compiled once, however often and through whichever helper it runs', async () => {
    const sql = 'SELECT COUNT(*) AS compiled_once FROM students WHERE status = ?';

    const compiled = await compiledDuring(async () => {
      await db.getQuery(sql, ['active']);
      await db.getQuery(sql, ['inactive']);
      await db.allQuery(sql, ['active']);
      await db.runQuery(sql, ['active']);
    });

    expect(compiled.filter((text) => text === sql)).toHaveLength(1);
  });

  test('a reused statement gives what a new one gives: rows, ids, changes and errors', async () => {
    const insert = 'INSERT INTO roles (name) VALUES (?)';
    const first = await db.runQuery(insert, ['دور أول']);
    const second = await db.runQuery(insert, ['دور ثان']);
    expect(second).toEqual({ id: first.id + 1, changes: 1 });

    // A failed run leaves the statement usable.
    await expect(db.runQuery(insert, ['دور أول'])).rejects.toThrow(/UNIQUE constraint failed/);
    expect(await db.runQuery(insert, ['دور ثالث'])).toEqual({ id: second.id + 1, changes: 1 });

    expect(await db.getQuery('SELECT name FROM roles WHERE id = ?', [second.id])).toEqual({
      name: 'دور ثان',
    });
    expect(await db.getQuery('SELECT name FROM roles WHERE id = ?', [-1])).toBeUndefined();
    expect(
      await db.allQuery('SELECT name FROM roles WHERE id >= ? ORDER BY id', [first.id]),
    ).toEqual([{ name: 'دور أول' }, { name: 'دور ثان' }, { name: 'دور ثالث' }]);

    // A query that cannot be compiled fails every time.
    await expect(db.getQuery('SELECT * FROM no_such_table')).rejects.toThrow(/no such table/);
    await expect(db.getQuery('SELECT * FROM no_such_table')).rejects.toThrow(/no such table/);
  });

  test('a reopened database is read with statements of its own connection', async () => {
    await addStudent(ctx, { name: 'قبل الإغلاق' });
    expect(await studentNames()).toEqual(['قبل الإغلاق']);

    await db.closeDatabase();
    await db.initializeDatabase();

    const compiled = await compiledDuring(async () => {
      expect(await studentNames()).toEqual(['قبل الإغلاق']);
    });
    expect(compiled).toContain('SELECT name FROM students ORDER BY name');
  });

  test('a restored database is read, not the one it replaced', async () => {
    ctx.setSettings({ association_transfer_key: TRANSFER_KEY });
    await addStudent(ctx, { name: 'في النسخة' });
    const backupFile = path.join(ctx.dir, 'backup.qdb');
    expect((await runBackup({ association_transfer_key: TRANSFER_KEY }, backupFile)).success).toBe(
      true,
    );
    await addStudent(ctx, { name: 'بعد النسخة' });
    expect(await studentNames()).toEqual(['بعد النسخة', 'في النسخة']);

    const result = await replaceDatabase(backupFile, 'pw', undefined, {
      association_transfer_key: TRANSFER_KEY,
    });

    expect(result).toEqual(expect.objectContaining({ success: true }));
    expect(await studentNames()).toEqual(['في النسخة']);
  });

  test('a database re-encrypted with a new key is still read by the same statements', async () => {
    await addStudent(ctx, { name: 'قبل تغيير المفتاح' });
    expect(await studentNames()).toEqual(['قبل تغيير المفتاح']);

    await db.rotateDatabaseKey();

    expect(await studentNames()).toEqual(['قبل تغيير المفتاح']);
  });

  test('keeps the statements of the most recently used queries only', async () => {
    const kept = 'SELECT COUNT(*) AS kept FROM students';
    const dropped = 'SELECT COUNT(*) AS dropped FROM students';
    const others = (from, count) =>
      Array.from({ length: count }, (_, i) => db.getQuery(`SELECT ${from + i} AS other`));

    const compiled = await compiledDuring(async () => {
      await db.getQuery(kept);
      await db.getQuery(dropped);
      await Promise.all(others(0, db.STATEMENT_CACHE_SIZE - 2));
      // Used again, so the most recently used: the next one to go is `dropped`, though it was
      // compiled after `kept`.
      await db.getQuery(kept);
      await Promise.all(others(100000, 1));
      await db.getQuery(kept);
      await db.getQuery(dropped);
    });

    expect(compiled.filter((text) => text === kept)).toHaveLength(1);
    expect(compiled.filter((text) => text === dropped)).toHaveLength(2);
  });
});
