/**
 * @fileoverview The financial accounts and their balances.
 */

const db = require('../../../db/db');
const { warn: logWarn } = require('../../logger');
const { roundCurrency } = require('../../utils');

const UNKNOWN_ACCOUNT_MESSAGE = 'الحساب المحدد غير موجود أو غير مفعّل.';

/**
 * Money is only booked to an account that exists (transactions.account_id has no foreign key)
 * and is in use. A transaction already on an account closed since stays editable.
 * @param {number} accountId
 * @param {object} [options]
 * @param {boolean} [options.allowInactive] - the transaction is already on this account
 */
async function assertAccountUsable(accountId, { allowInactive = false } = {}) {
  const account = await db.getQuery('SELECT is_active FROM accounts WHERE id = ?', [accountId]);
  if (!account || (!allowInactive && account.is_active !== 1)) {
    throw Object.assign(new Error(UNKNOWN_ACCOUNT_MESSAGE), { userFacing: true });
  }
}

/**
 * Updates account balance after transaction
 */
async function updateAccountBalance(accountId, transactionType, amount) {
  const adjustment = transactionType === 'INCOME' ? amount : -amount;
  await db.runQuery('UPDATE accounts SET current_balance = current_balance + ? WHERE id = ?', [
    adjustment,
    accountId,
  ]);
}

/**
 * Recomputes every account's current_balance from its initial_balance and its
 * transactions (INCOME adds, EXPENSE subtracts). Idempotent: it overwrites the
 * stored balance rather than summing on top of it, so running it repeatedly
 * always converges to the same value. Use this to repair historical drift.
 * @returns {Promise<{reconciled: boolean, accounts: Array<{id: number, name: string, previous_balance: number, new_balance: number}>}>}
 */
async function recomputeAccountBalances() {
  return db.withTransaction(async () => {
    const accounts = await db.allQuery(
      'SELECT id, name, initial_balance, current_balance FROM accounts',
    );
    // Voided transactions no longer count toward any balance.
    const transactions = await db.allQuery(
      'SELECT id, account_id, type, amount FROM transactions WHERE voided_at IS NULL',
    );

    const totals = new Map();
    for (const txn of transactions) {
      // Older imports stored some amounts as text ('600,5'): one that is not a number is left
      // out (and reported) instead of making the whole total NaN.
      const amount = Number(txn.amount);
      if (txn.amount === null || !Number.isFinite(amount)) {
        logWarn(
          `recomputeAccountBalances: transaction ${txn.id} has an amount that is not a number; it is left out of the balance of account ${txn.account_id}.`,
        );
        continue;
      }
      const sign = txn.type === 'INCOME' ? 1 : -1;
      totals.set(txn.account_id, (totals.get(txn.account_id) || 0) + sign * amount);
    }

    const results = [];
    for (const account of accounts) {
      let initialBalance = Number(account.initial_balance ?? 0);
      if (!Number.isFinite(initialBalance)) {
        logWarn(
          `recomputeAccountBalances: account ${account.id} has an initial balance that is not a number; 0 is used.`,
        );
        initialBalance = 0;
      }
      const newBalance = roundCurrency(initialBalance + (totals.get(account.id) || 0));
      await db.runQuery('UPDATE accounts SET current_balance = ? WHERE id = ?', [
        newBalance,
        account.id,
      ]);
      results.push({
        id: account.id,
        name: account.name,
        previous_balance: account.current_balance,
        new_balance: newBalance,
      });
    }

    return { reconciled: true, accounts: results };
  });
}

module.exports = {
  assertAccountUsable,
  updateAccountBalance,
  recomputeAccountBalances,
};
