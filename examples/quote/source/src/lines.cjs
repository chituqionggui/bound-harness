'use strict';

function subtotal(items) {
  return items.reduce((total, item) => total + item.qty * item.cents, 0);
}

module.exports = { subtotal };
