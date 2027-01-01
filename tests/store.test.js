const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store, inspect } = require('../src/store');

const TK = 100;
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'creatgeo-'));
  const file = path.join(dir, 'creatgeo.db');
  const s = new Store(file);
  t.after(() => { try { s.close(); } catch { /* closed by the test */ } fs.rmSync(dir, { recursive: true, force: true }); });
  s.saveProduct({ name: 'Pizza', category: 'Pizza', variants: [{ label: '8 inch', price: 450 * TK }, { label: '12 inch', price: 850 * TK }] });
  s.saveProduct({ name: 'Burger', category: 'Burger', variants: [{ label: '', price: 200 * TK }] });
  const all = s.products().flatMap((p) => p.variants);
  const v = { p8: all.find((x) => x.label === '8 inch').id, p12: all.find((x) => x.label === '12 inch').id, burger: all.find((x) => x.label === '').id };
  return { s, v, dir, file };
}
const rahim = { name: 'Abdur Rahim', phone: '01711000000', address: 'Dhaka' };
const karim = { name: 'Karim', phone: '01811000000', address: '' };
const buy = (s, v, tk, customer = rahim, extra = {}) => // tk must be a multiple of 200
  s.placeOrder({ items: [{ variantId: v.burger, qty: tk / 200, type: 'dine' }], customer, expectedTotal: tk * TK, ...extra });
const offer = { kind: 'percent', value: 10, days: 30, maxUses: 0 };

test('one order can mix parcel and dine in', (t) => {
  const { s, v } = setup(t);
  const o = s.placeOrder({
    items: [{ variantId: v.p8, qty: 1, type: 'parcel' }, { variantId: v.p8, qty: 1, type: 'dine' },
      { variantId: v.p12, qty: 1, type: 'dine' }, { variantId: v.burger, qty: 3, type: 'dine' }],
    customer: rahim, expectedTotal: 2350 * TK, received: 2500 * TK,
  });
  assert.equal(o.total, 2350 * TK);
  assert.equal(o.no, 'INV-000001');
  assert.deepEqual(o.items.map((i) => i.type), ['parcel', 'dine', 'dine', 'dine']);
  assert.equal(s.customers('01711')[0].visits, 1);
});

test('card needs an order of 5000 or more, and only one card per order', (t) => {
  const { s, v } = setup(t);
  const low = buy(s, v, 4800);
  assert.throws(() => s.createVoucher({ orderId: low.id, ...offer }), /below/);
  for (let i = 0; i < 10; i++) buy(s, v, 4800);
  assert.throws(() => s.createVoucher({ orderId: low.id, ...offer }), /below/, 'many small orders do not add up to a card');
  const ok = buy(s, v, 5000);
  const card = s.createVoucher({ orderId: ok.id, ...offer });
  assert.match(card.number, /^9\d{15}$/);
  assert.equal(card.holder_name, 'Abdur Rahim');
  assert.throws(() => s.createVoucher({ orderId: ok.id, ...offer }), /already made/);
  assert.throws(() => s.saveSettings({ cardMinOrder: 100 * TK }), /5,000/);
  const walkIn = buy(s, v, 6000, null);
  assert.throws(() => s.createVoucher({ orderId: walkIn.id, ...offer }), /no customer/);
});

test('minimum visits setting limits cards to regular customers', (t) => {
  const { s, v } = setup(t);
  s.saveSettings({ cardMinVisits: 2 });
  const o = buy(s, v, 5000);
  assert.throws(() => s.createVoucher({ orderId: o.id, ...offer }), /needs 2/);
  buy(s, v, 200);
  assert.ok(s.createVoucher({ orderId: o.id, ...offer }));
});

test('card works only with matching number, name and customer', (t) => {
  const { s, v } = setup(t);
  const card = s.createVoucher({ orderId: buy(s, v, 5000).id, ...offer });
  assert.throws(() => s.checkVoucher(card.number, 'Karim'), /do not match/);
  assert.throws(() => s.checkVoucher('9000000000000000', 'Abdur Rahim'), /do not match/);
  assert.ok(s.checkVoucher(card.number.replace(/(.{4})/g, '$1 '), '  abdur   RAHIM '));
  const voucher = { number: card.number, name: 'Abdur Rahim' };
  assert.throws(() => buy(s, v, 1000, karim, { voucher, expectedTotal: 900 * TK }), /another customer/);
  assert.equal(s.customers('Karim').length, 0, 'failed order leaves nothing behind');
  const o = buy(s, v, 1000, null, { voucher, expectedTotal: 900 * TK });
  assert.equal(o.discount, 100 * TK);
  assert.equal(o.customer_name, 'Abdur Rahim');
});

test('expired, used up and blocked cards are refused', (t) => {
  const { s, v } = setup(t);
  const one = s.createVoucher({ orderId: buy(s, v, 5000).id, ...offer, maxUses: 1 });
  const voucher = { number: one.number, name: one.holder_name };
  const used = buy(s, v, 200, rahim, { voucher, expectedTotal: 180 * TK });
  assert.throws(() => s.checkVoucher(one.number, one.holder_name), /maximum/);
  s.cancelOrder(used.id);
  assert.ok(s.checkVoucher(one.number, one.holder_name), 'cancelled order gives the use back');
  s.run("UPDATE vouchers SET valid_to = '2020-01-01'");
  assert.throws(() => s.checkVoucher(one.number, one.holder_name), /expired/);
  const src = buy(s, v, 5000);
  const two = s.createVoucher({ orderId: src.id, ...offer });
  s.cancelOrder(src.id);
  assert.throws(() => s.checkVoucher(two.number, two.holder_name), /blocked/);
  assert.throws(() => s.setVoucherBlocked(two.id, false), /cancelled/);
});

test('fixed discount never goes below zero, VAT is after discount', (t) => {
  const { s, v } = setup(t);
  const card = s.createVoucher({ orderId: buy(s, v, 5000).id, kind: 'fixed', value: 500 * TK, days: 5, maxUses: 0 });
  const voucher = { number: card.number, name: card.holder_name };
  assert.equal(buy(s, v, 200, rahim, { voucher, expectedTotal: 0 }).total, 0);
  s.saveSettings({ vatRate: 5 });
  const o = buy(s, v, 1000, rahim, { voucher, expectedTotal: 525 * TK });
  assert.equal(o.vat, 25 * TK);
});

test('cashier discount in taka or percent, alone or with a coupon card', (t) => {
  const { s, v } = setup(t);
  const a = buy(s, v, 1000, null, { discount: { kind: 'fixed', value: 150 * TK }, expectedTotal: 850 * TK, payMethod: 'Mobile Banking' });
  assert.deepEqual([a.given, a.coupon, a.total, a.pay_method], [150 * TK, 0, 850 * TK, 'Mobile Banking']);
  const b = buy(s, v, 1000, null, { discount: { kind: 'percent', value: 5 }, expectedTotal: 950 * TK, payMethod: 'Card' });
  assert.equal(b.given_percent, 5);
  const big = buy(s, v, 5000);
  const card = s.createVoucher({ orderId: big.id, ...offer });
  const voucher = { number: card.number, name: card.holder_name };
  const c = buy(s, v, 1000, rahim, { voucher, discount: { kind: 'fixed', value: 50 * TK }, expectedTotal: 850 * TK });
  assert.deepEqual([c.coupon, c.given], [100 * TK, 50 * TK]);
  assert.equal(buy(s, v, 200, null, { discount: { kind: 'fixed', value: 900 * TK }, expectedTotal: 0 }).total, 0);
  assert.throws(() => buy(s, v, 200, null, { discount: { kind: 'percent', value: 101 }, expectedTotal: 0 }), /percent/);
  assert.throws(() => buy(s, v, 200, null, { discount: { kind: 'fixed', value: -100 }, expectedTotal: 300 * TK }), /above 0/);
  assert.throws(() => buy(s, v, 200, null, { payMethod: 'IOU' }), /how the customer paid/);
  const cut = buy(s, v, 5200, rahim, { discount: { kind: 'fixed', value: 400 * TK }, expectedTotal: 4800 * TK });
  assert.throws(() => s.createVoucher({ orderId: cut.id, ...offer }), /below/, 'the paid amount counts, not the price before discount');
});

test('bad orders are refused and not saved', (t) => {
  const { s, v } = setup(t);
  assert.throws(() => s.placeOrder({ items: [] }), /at least one/);
  assert.throws(() => buy(s, v, 200, rahim, { received: 100 * TK }), /less than/);
  assert.throws(() => buy(s, v, 200, rahim, { expectedTotal: 1 }), /price changed/);
  assert.throws(() => buy(s, v, 200, { ...rahim, phone: '12' }), /phone/);
  assert.equal(s.one('SELECT COUNT(*) AS n FROM orders').n, 0);
  assert.equal(s.customers().length, 0);
  buy(s, v, 200);
  assert.throws(() => buy(s, v, 200, { ...rahim, name: 'Someone Else' }), /already saved/);
  buy(s, v, 200, { ...rahim, phone: '+880 1711-000000' });
  buy(s, v, 200, { ...rahim, phone: '০১৭১১০০০০০০' });
  assert.equal(s.customers().length, 1);
});

test('editing or deleting a product keeps old invoices correct', (t) => {
  const { s, v } = setup(t);
  const o = buy(s, v, 200);
  const burger = s.products().find((p) => p.name === 'Burger');
  s.saveProduct({ ...burger, name: 'Beef Burger', variants: [{ ...burger.variants[0], price: 300 * TK }] });
  s.deleteProduct(burger.id);
  assert.equal(s.order(o.id).items[0].name, 'Burger');
  assert.equal(s.order(o.id).items[0].price, 200 * TK);
  assert.throws(() => buy(s, v, 200), /no longer/);
});

test('sales summary leaves out cancelled orders', (t) => {
  const { s, v } = setup(t);
  buy(s, v, 400);
  s.cancelOrder(buy(s, v, 1000).id);
  const r = s.orders({ from: '2000-01-01', to: '2999-01-01' });
  assert.equal(r.rows.length, 2);
  assert.equal(r.summary.sales, 400 * TK);
  assert.equal(r.summary.dine, 2);
  assert.equal(s.orders({ from: '2000-01-01', to: '2999-01-01', search: 'INV-000001' }).rows.length, 1);
});

test('data survives reopening, and a backup holds everything', (t) => {
  const { s, v, dir, file } = setup(t);
  const card = s.createVoucher({ orderId: buy(s, v, 5000).id, ...offer });
  const copy = s.backupTo(path.join(dir, 'b'));
  s.backupTo(path.join(dir, 'b'));
  s.close();
  assert.deepEqual(fs.readdirSync(dir).sort(), ['b', 'creatgeo.db']);
  for (const f of [file, copy]) {
    const again = new Store(f);
    assert.ok(again.checkVoucher(card.number, 'Abdur Rahim'));
    again.close();
  }
  assert.equal(inspect(copy).orders, 1);
  fs.writeFileSync(path.join(dir, 'junk.db'), 'not a database');
  assert.equal(inspect(path.join(dir, 'junk.db')), null);
});
