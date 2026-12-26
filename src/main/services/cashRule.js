/**
 * @fileoverview The legal limit on cash (Tunisian law 2011-88 art. 37), for every kind of income
 * and expense: transactions, fee payments and imports.
 */

/**
 * Validates 500 TND cash limit rule
 */
function validate500TndRule(amount, paymentMethod) {
  if (amount > 500 && paymentMethod === 'CASH') {
    throw Object.assign(
      new Error('المبالغ التي تتجاوز 500 دينار يجب أن تكون عبر شيك أو تحويل بنكي'),
      { userFacing: true },
    );
  }
}

module.exports = {
  validate500TndRule,
};
