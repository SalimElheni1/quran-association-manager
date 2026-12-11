// tests/db/migration065.spec.js
// Migration 065 adds the donor's ID card number to transactions (the form collected it, nothing
// stored it) and repairs the in-kind donations recorded before they stopped getting a payment
// method: the form left «نقدا» on them, so the ones over 500 were flagged for a second signature.

const { useRealDb } = require('./helpers/realDb');

const ctx = useRealDb();
const db = require('../../src/db/db');

const MIGRATION = '065-donor-cin-and-in-kind-repair.sql';
const columnsOf = (table) => ctx.all(`PRAGMA table_info(${table})`).map((c) => c.name);

const insert = (row) => {
  const values = {
    type: 'INCOME',
    description: null,
    check_number: null,
    voucher_number: null,
    requires_dual_signature: 0,
    ...row,
  };
  return ctx.run(
    `INSERT INTO transactions
       (matricule, type, category, amount, transaction_date, description, payment_method,
        check_number, voucher_number, account_id, requires_dual_signature)
     VALUES (?, ?, ?, ?, '2026-03-01', ?, ?, ?, ?, 1, ?)`,
    [
      values.matricule,
      values.type,
      values.category,
      values.amount,
      values.description,
      values.payment_method,
      values.check_number,
      values.voucher_number,
      values.requires_dual_signature,
    ],
  ).lastInsertRowid;
};

const stored = (id) =>
  ctx.get(
    'SELECT payment_method, check_number, requires_dual_signature, amount, description FROM transactions WHERE id = ?',
    [id],
  );

beforeEach(() => ctx.resetDatabase());

test('a new database has the column and records the migration', () => {
  expect(columnsOf('transactions')).toContain('donor_cin');
  expect(ctx.all('SELECT name FROM migrations').map((row) => row.name)).toContain(MIGRATION);
});

test('on upgrade, in-kind donations lose the payment method they never had and other transactions keep theirs', async () => {
  // The database as an earlier version left it.
  if (columnsOf('transactions').includes('donor_cin')) {
    ctx.run('ALTER TABLE transactions DROP COLUMN donor_cin');
  }
  ctx.run('DELETE FROM migrations WHERE name = ?', [MIGRATION]);
  const details = JSON.stringify({ item_name: 'مصاحف', quantity: 30, unit_value: 30 });
  const bigDonation = insert({
    matricule: 'I-2026-001',
    category: 'التبرعات العينية',
    amount: 900,
    description: details,
    payment_method: 'CASH',
    requires_dual_signature: 1,
  });
  const chequeDonation = insert({
    matricule: 'I-2026-002',
    category: 'التبرعات العينية',
    amount: 40,
    payment_method: 'CHECK',
    check_number: 'CH-1',
  });
  const cash = insert({
    matricule: 'I-2026-003',
    category: 'التبرعات النقدية',
    amount: 100,
    payment_method: 'CASH',
    voucher_number: 'V-1',
  });
  const cheque = insert({
    matricule: 'E-2026-001',
    type: 'EXPENSE',
    category: 'كراء وفواتير',
    amount: 800,
    payment_method: 'CHECK',
    check_number: 'CH-2',
    voucher_number: 'P-1',
    requires_dual_signature: 1,
  });

  await db.closeDatabase();
  await db.initializeDatabase();

  expect(stored(bigDonation)).toEqual({
    payment_method: null,
    check_number: null,
    requires_dual_signature: 0,
    amount: 900,
    description: details,
  });
  expect(stored(chequeDonation)).toMatchObject({
    payment_method: null,
    check_number: null,
    requires_dual_signature: 0,
    amount: 40,
  });
  expect(stored(cash)).toMatchObject({ payment_method: 'CASH', requires_dual_signature: 0 });
  expect(stored(cheque)).toMatchObject({
    payment_method: 'CHECK',
    check_number: 'CH-2',
    requires_dual_signature: 1,
  });
  expect(columnsOf('transactions')).toContain('donor_cin');
});
