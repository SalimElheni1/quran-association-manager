/**
 * The names 14 migrations had in releases 1.0.1-beta to 1.1.0, before they were renumbered
 * (011 became 012, and so on). A database first installed with one of those releases holds them
 * next to the present ones, which ran at the update: they say nothing about its schema, so a
 * backup leaves them out, and one that lists them is not from a newer version.
 *
 * Release 1.2.8 also shipped five migrations that no later release has. The columns they added
 * that are still used are added by later migrations (051, 056, 057, 065); the others are dropped
 * when the rows are restored.
 */
const RENUMBERED_MIGRATIONS = new Set([
  '011-create-inventory-tables.sql',
  '012-add-age-threshold-setting.sql',
  '013-add-onboarding-columns.sql',
  '014-add-matricule-to-groups.sql',
  '015-multi-role-migration.sql',
  '016-create-receipt-management.sql',
  '017-create-unified-financial-tables.sql',
  '018-create-in-kind-categories.sql',
  '019-update-income-categories.sql',
  '020-update-expense-categories.sql',
  '021-fix-transaction-dates.sql',
  '022-add-receipt-type-column.sql',
  '023-fix-voucher-number-unique-constraint.sql',
  '024-add-transaction-matricule.sql',
  // 1.2.8 only
  '031-add-fee-month-to-charges.sql',
  '050-add-custom-fee-to-students.sql',
  '051-populate-quran-data.sql',
  '052-add-missing-transaction-fields.sql',
  '053-add-fees-to-age-groups.sql',
]);

module.exports = { RENUMBERED_MIGRATIONS };
