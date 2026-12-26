/**
 * @fileoverview There is always an active Superadmin: the user screens and the Excel import both
 * refuse to remove the last one.
 */

const db = require('../../db/db');

const LAST_SUPERADMIN_MESSAGE =
  'لا يمكن حذف آخر مدير نظام نشط أو تعطيله أو سحب صلاحيته. أضف مدير نظام آخر أولاً.';

/**
 * True when `userId` is a Superadmin and no other active Superadmin exists. Losing the last
 * one would leave nobody to manage users, and the login screen would offer first-run setup
 * (create a Superadmin) to whoever is at the computer.
 * @param {number} userId
 * @returns {Promise<boolean>}
 */
async function isLastActiveSuperadmin(userId) {
  const target = await db.getQuery(
    `SELECT 1 AS yes FROM user_roles ur JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = ? AND r.name = 'Superadmin'`,
    [userId],
  );
  if (!target) return false;
  const others = await db.getQuery(
    `SELECT COUNT(*) AS count FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     WHERE r.name = 'Superadmin' AND u.id != ? AND (u.status IS NULL OR u.status = 'active')
       AND u.deleted_at IS NULL`,
    [userId],
  );
  return !others || others.count === 0;
}

module.exports = {
  LAST_SUPERADMIN_MESSAGE,
  isLastActiveSuperadmin,
};
