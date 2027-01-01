// Money is always an integer number of paisa (1 taka = 100 paisa).
// Used by both the database layer and the screen so the two can never disagree.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Calc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const cut = (subtotal, d) => (!d ? 0
    : Math.min(subtotal, d.kind === 'percent' ? Math.round((subtotal * d.value) / 100) : d.value));

  // manual = discount typed by the cashier, voucher = coupon card. Together they never pass the subtotal.
  function totals(subtotal, voucher, vatRate, manual) {
    const coupon = cut(subtotal, voucher);
    const given = Math.min(subtotal - coupon, cut(subtotal, manual));
    const discount = coupon + given;
    const vat = Math.round(((subtotal - discount) * (Number(vatRate) || 0)) / 100);
    return { subtotal, coupon, given, discount, vat, total: subtotal - discount + vat };
  }

  function taka(paisa) {
    const n = paisa / 100;
    return n.toLocaleString('en-IN', {
      minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
      maximumFractionDigits: 2,
    });
  }

  function offer(v) {
    return v.kind === 'percent' ? `${v.value}% OFF` : `Tk ${taka(v.value)} OFF`;
  }

  const groupCard = (n) => String(n).replace(/(\d{4})(?=\d)/g, '$1 ');
  const showDate = (d) => d.slice(0, 10).split('-').reverse().join('/');

  return { totals, taka, offer, groupCard, showDate };
});
