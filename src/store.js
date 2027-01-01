// All saved data and all business rules live here. No Electron code, so it can be tested alone.
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { totals, groupCard } = require('./shared/calc');

// A coupon card can never be made from an order below this (5000 taka). Settings may raise it, not lower it.
const CARD_FLOOR = 500000;

const PAY_METHODS = ['Cash', 'Mobile Banking', 'Card'];

const DEFAULTS = {
  companyName: 'CreatGeo Restaurent',
  companyPhone: '',
  companyAddress: '',
  invoiceFooter: 'Thank you. Please come again!',
  vatRate: 0,
  printer: '',
  paper: 80,
  copies: 1,
  cardMinOrder: CARD_FLOOR,
  cardMinVisits: 1,
  regularVisits: 5,
  cardKind: 'percent',
  cardValue: 10,
  cardDays: 365,
  backupDir: '',
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category TEXT NOT NULL,
  image TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL REFERENCES products(id),
  label TEXT NOT NULL, price INTEGER NOT NULL CHECK (price > 0),
  sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER REFERENCES customers(id),
  customer_name TEXT NOT NULL DEFAULT '', customer_phone TEXT NOT NULL DEFAULT '',
  customer_address TEXT NOT NULL DEFAULT '',
  subtotal INTEGER NOT NULL, coupon INTEGER NOT NULL DEFAULT 0, given INTEGER NOT NULL DEFAULT 0,
  given_percent REAL, discount INTEGER NOT NULL, vat_rate REAL NOT NULL, vat INTEGER NOT NULL,
  total INTEGER NOT NULL, pay_method TEXT NOT NULL, received INTEGER NOT NULL,
  voucher_id INTEGER REFERENCES vouchers(id), note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'paid', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id),
  variant_id INTEGER NOT NULL REFERENCES variants(id), name TEXT NOT NULL, label TEXT NOT NULL,
  price INTEGER NOT NULL, qty INTEGER NOT NULL CHECK (qty > 0), type TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS vouchers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id), holder_name TEXT NOT NULL,
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  kind TEXT NOT NULL, value REAL NOT NULL, max_uses INTEGER NOT NULL DEFAULT 0,
  valid_from TEXT NOT NULL, valid_to TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS orders_date ON orders(created_at);
CREATE INDEX IF NOT EXISTS orders_customer ON orders(customer_id);
CREATE INDEX IF NOT EXISTS items_order ON order_items(order_id);
`;

// Messages in this class are written for the cashier and are shown on screen as they are.
class UserError extends Error {}
const fail = (msg) => { throw new UserError(msg); };

const pad = (n) => String(n).padStart(2, '0');
function localDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function localTime(d = new Date()) {
  return `${localDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function addDays(days) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return localDate(d);
}

const clean = (s) => String(s ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
const sameName = (a, b) => clean(a).toLocaleLowerCase() === clean(b).toLocaleLowerCase();
const digits = (s) => String(s ?? '')
  .replace(/[০-৯]/g, (c) => c.charCodeAt(0) - 0x09e6)
  .replace(/\D/g, '');
function normalPhone(s) {
  const d = digits(s);
  return /^8801\d{9}$/.test(d) ? d.slice(2) : d;
}

function luhnDigit(body) {
  let sum = 0;
  [...body].reverse().forEach((c, i) => {
    let n = Number(c);
    if (i % 2 === 0) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  });
  return String((10 - (sum % 10)) % 10);
}
// Starts with 9 so it can never be mistaken for a real bank card number.
function newCardNumber() {
  let body = '9';
  while (body.length < 15) body += crypto.randomInt(10);
  return body + luhnDigit(body);
}

class Store {
  constructor(file) {
    this.file = file;
    this.db = new DatabaseSync(file);
    // One plain file, fully flushed on each save: survives a power cut and is safe to copy.
    this.db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
    if (!this.one("SELECT 1 FROM settings WHERE key = 'dbId'")) {
      this.run("INSERT INTO settings VALUES ('dbId', ?)", JSON.stringify(crypto.randomBytes(3).toString('hex')));
    }
  }

  close() { this.db.close(); }
  one(sql, ...p) { return this.db.prepare(sql).get(...p); }
  all(sql, ...p) { return this.db.prepare(sql).all(...p); }
  run(sql, ...p) { return this.db.prepare(sql).run(...p); }
  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw e;
    }
  }

  // ---------- settings ----------
  settings() {
    const out = { ...DEFAULTS };
    for (const r of this.all('SELECT key, value FROM settings')) out[r.key] = JSON.parse(r.value);
    return out;
  }

  saveSettings(input) {
    const s = {};
    for (const k of Object.keys(DEFAULTS)) if (k in input) s[k] = input[k];
    for (const k of ['companyName', 'companyPhone', 'companyAddress', 'invoiceFooter']) {
      if (k in s) s[k] = clean(s[k]);
    }
    const whole = (k, min, max, label) => {
      if (k in s && !(Number.isInteger(s[k]) && s[k] >= min && s[k] <= max)) {
        fail(`${label} must be a whole number from ${min} to ${max}.`);
      }
    };
    if ('companyName' in s && !s.companyName) fail('Please write the company name.');
    if ('vatRate' in s && !(Number.isFinite(s.vatRate) && s.vatRate >= 0 && s.vatRate <= 100)) fail('VAT must be from 0 to 100.');
    if ('paper' in s && ![58, 80].includes(s.paper)) fail('Paper size must be 58 or 80 mm.');
    if ('cardMinOrder' in s && !(Number.isInteger(s.cardMinOrder) && s.cardMinOrder >= CARD_FLOOR)) {
      fail('The minimum order for a coupon card cannot be below 5,000 taka.');
    }
    whole('copies', 1, 5, 'Invoice copies');
    whole('cardMinVisits', 1, 1000, 'Minimum orders');
    whole('regularVisits', 1, 1000, 'Regular customer orders');
    whole('cardDays', 1, 3650, 'Card validity days');
    if ('cardKind' in s || 'cardValue' in s) {
      const now = this.settings();
      this.checkOffer(s.cardKind ?? now.cardKind, s.cardValue ?? now.cardValue);
    }
    this.tx(() => {
      for (const [k, v] of Object.entries(s)) {
        this.run('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v));
      }
    });
    return this.settings();
  }

  // ---------- products ----------
  products() {
    const variants = this.all('SELECT id, product_id, label, price FROM variants WHERE active = 1 ORDER BY sort, id');
    return this.all('SELECT id, name, category, image FROM products WHERE active = 1 ORDER BY category COLLATE NOCASE, name COLLATE NOCASE')
      .map((p) => ({ ...p, variants: variants.filter((v) => v.product_id === p.id) }));
  }

  saveProduct(input) {
    const name = clean(input.name);
    const category = clean(input.category) || 'Other';
    if (!name) fail('Please write the product name.');
    const rows = (input.variants || []).map((v) => ({ id: v.id || null, label: clean(v.label), price: v.price }));
    if (!rows.length) fail('Add at least one price.');
    if (rows.some((v) => !Number.isInteger(v.price) || v.price <= 0)) fail('Every size needs a price above 0.');
    if (rows.length > 1 && rows.some((v) => !v.label)) fail('When there is more than one price, each one needs a size name.');
    if (new Set(rows.map((v) => v.label.toLowerCase())).size !== rows.length) fail('Two sizes have the same name.');
    const image = input.image || null;
    if (image && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image)) fail('This picture cannot be used.');

    return this.tx(() => {
      let id = input.id;
      if (id) {
        this.run('UPDATE products SET name = ?, category = ?, image = ? WHERE id = ?', name, category, image, id);
      } else {
        id = Number(this.run('INSERT INTO products (name, category, image) VALUES (?, ?, ?)', name, category, image).lastInsertRowid);
      }
      this.run('UPDATE variants SET active = 0 WHERE product_id = ?', id);
      rows.forEach((v, i) => {
        if (v.id) {
          this.run('UPDATE variants SET label = ?, price = ?, sort = ?, active = 1 WHERE id = ? AND product_id = ?', v.label, v.price, i, v.id, id);
        } else {
          this.run('INSERT INTO variants (product_id, label, price, sort) VALUES (?, ?, ?, ?)', id, v.label, v.price, i);
        }
      });
      return id;
    });
  }

  // Hidden, not erased, so old invoices stay correct.
  deleteProduct(id) { this.run('UPDATE products SET active = 0 WHERE id = ?', id); }

  // ---------- customers ----------
  customers(search = '') {
    const q = `%${clean(search).replace(/[\\%_]/g, '\\$&')}%`;
    const d = digits(search);
    const { regularVisits } = this.settings();
    return this.all(`
      SELECT c.*, COUNT(o.id) AS visits, COALESCE(SUM(o.total), 0) AS spent,
             COALESCE(MAX(o.total), 0) AS biggest, MAX(o.created_at) AS last_order
      FROM customers c LEFT JOIN orders o ON o.customer_id = c.id AND o.status = 'paid'
      WHERE c.name LIKE ? ESCAPE '\\' OR (? <> '' AND c.phone LIKE ?)
      GROUP BY c.id ORDER BY last_order DESC, c.id DESC LIMIT 500`, q, d, `%${d}%`)
      .map((c) => ({ ...c, regular: c.visits >= regularVisits }));
  }

  checkCustomer(input) {
    const c = { name: clean(input.name), phone: normalPhone(input.phone), address: clean(input.address) };
    if (!c.name) fail('Please write the customer name.');
    if (!/^\d{6,15}$/.test(c.phone)) fail('Please write a correct phone number.');
    return c;
  }

  saveCustomer(input) {
    const c = this.checkCustomer(input);
    const other = this.one('SELECT id, name FROM customers WHERE phone = ?', c.phone);
    if (other && other.id !== input.id) fail(`This phone number is already saved for ${other.name}.`);
    if (input.id) {
      this.run('UPDATE customers SET name = ?, phone = ?, address = ? WHERE id = ?', c.name, c.phone, c.address, input.id);
      return input.id;
    }
    return Number(this.run('INSERT INTO customers (name, phone, address, created_at) VALUES (?, ?, ?, ?)',
      c.name, c.phone, c.address, localTime()).lastInsertRowid);
  }

  // Finds the customer typed on the order screen, or saves a new one.
  orderCustomer(input) {
    const c = this.checkCustomer(input);
    const old = this.one('SELECT * FROM customers WHERE phone = ?', c.phone);
    if (!old) return this.one('SELECT * FROM customers WHERE id = ?', this.saveCustomer(c));
    if (!sameName(old.name, c.name)) {
      fail(`This phone number is already saved for ${old.name}. Use that name, or change it on the Customers page.`);
    }
    if (c.address && c.address !== old.address) {
      this.run('UPDATE customers SET address = ? WHERE id = ?', c.address, old.id);
      old.address = c.address;
    }
    return old;
  }

  // ---------- orders ----------
  placeOrder(input) {
    if (!input.items?.length) fail('Add at least one item to the order.');
    const s = this.settings();
    return this.tx(() => {
      const items = input.items.map((it) => {
        const v = this.one(`SELECT v.id, v.label, v.price, p.name FROM variants v JOIN products p ON p.id = v.product_id
                            WHERE v.id = ? AND v.active = 1 AND p.active = 1`, it.variantId);
        if (!v) fail('An item in this order is no longer on the menu. Remove it and try again.');
        if (!Number.isInteger(it.qty) || it.qty < 1 || it.qty > 9999) fail(`Check the quantity of ${v.name}.`);
        if (!['dine', 'parcel'].includes(it.type)) fail('Choose dine in or parcel for each item.');
        return { ...v, qty: it.qty, type: it.type };
      });

      let customer = input.customer ? this.orderCustomer(input.customer) : null;
      let voucher = null;
      if (input.voucher) {
        voucher = this.checkVoucher(input.voucher.number, input.voucher.name);
        if (customer && customer.id !== voucher.customer_id) fail('This coupon card belongs to another customer.');
        customer ??= this.one('SELECT * FROM customers WHERE id = ?', voucher.customer_id);
      }

      if (input.discount) this.checkOffer(input.discount.kind, input.discount.value);
      const t = totals(items.reduce((a, i) => a + i.price * i.qty, 0), voucher, s.vatRate, input.discount);
      if (input.expectedTotal !== t.total) fail('A price changed while you were taking this order. Check the total and try again.');
      const payMethod = input.payMethod ?? 'Cash';
      if (!PAY_METHODS.includes(payMethod)) fail('Choose how the customer paid.');
      const received = payMethod === 'Cash' && input.received != null ? input.received : t.total;
      if (!Number.isInteger(received) || received < t.total) fail('The cash received is less than the total.');

      const id = Number(this.run(`
        INSERT INTO orders (customer_id, customer_name, customer_phone, customer_address, subtotal, coupon, given, given_percent, discount,
          vat_rate, vat, total, pay_method, received, voucher_id, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      customer?.id ?? null, customer?.name ?? '', customer?.phone ?? '', customer?.address ?? '',
      t.subtotal, t.coupon, t.given, input.discount?.kind === 'percent' ? input.discount.value : null, t.discount, s.vatRate, t.vat, t.total, payMethod, received, voucher?.id ?? null,
      clean(input.note), localTime()).lastInsertRowid);
      for (const i of items) {
        this.run('INSERT INTO order_items (order_id, variant_id, name, label, price, qty, type) VALUES (?, ?, ?, ?, ?, ?, ?)',
          id, i.id, i.name, i.label, i.price, i.qty, i.type);
      }
      return this.order(id);
    });
  }

  order(id) {
    const o = this.one('SELECT * FROM orders WHERE id = ?', id);
    if (!o) fail('Order not found.');
    o.no = `INV-${String(o.id).padStart(6, '0')}`;
    o.items = this.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', id);
    o.voucher_number = o.voucher_id ? this.one('SELECT number FROM vouchers WHERE id = ?', o.voucher_id).number : '';
    o.card = this.cardStatus(o);
    return o;
  }

  orders({ from, to, search = '' }) {
    const q = clean(search);
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const no = Number(q.replace(/^inv-?/i, '')) || 0;
    const where = `o.created_at >= ? AND o.created_at <= ? AND (? = '' OR o.customer_name LIKE ? ESCAPE '\\' OR o.customer_phone LIKE ? ESCAPE '\\' OR o.id = ?)`;
    const p = [`${from} 00:00:00`, `${to} 23:59:59`, q, like, like, no];
    return {
      rows: this.all(`SELECT o.*, (SELECT SUM(qty) FROM order_items WHERE order_id = o.id) AS item_count
                      FROM orders o WHERE ${where} ORDER BY o.id DESC LIMIT 1000`, ...p)
        .map((o) => ({ ...o, no: `INV-${String(o.id).padStart(6, '0')}` })),
      summary: {
        ...this.one(`SELECT COUNT(*) AS count, COALESCE(SUM(total), 0) AS sales, COALESCE(SUM(discount), 0) AS discount
                     FROM orders o WHERE ${where} AND o.status = 'paid'`, ...p),
        ...this.one(`SELECT COALESCE(SUM(CASE WHEN i.type = 'dine' THEN i.qty END), 0) AS dine,
                            COALESCE(SUM(CASE WHEN i.type = 'parcel' THEN i.qty END), 0) AS parcel
                     FROM order_items i JOIN orders o ON o.id = i.order_id WHERE ${where} AND o.status = 'paid'`, ...p),
      },
    };
  }

  // A cancelled order stays in the records, leaves the sales total, and its coupon card stops working.
  cancelOrder(id) {
    this.tx(() => {
      this.run("UPDATE orders SET status = 'cancelled' WHERE id = ?", id);
      this.run("UPDATE vouchers SET status = 'cancelled' WHERE order_id = ?", id);
    });
    return this.order(id);
  }

  // ---------- coupon cards ----------
  cardStatus(o) {
    const s = this.settings();
    const min = Math.max(CARD_FLOOR, s.cardMinOrder);
    const made = this.one('SELECT id FROM vouchers WHERE order_id = ?', o.id);
    if (made) return { ok: false, voucherId: made.id, reason: 'A card was already made from this order.' };
    if (o.status !== 'paid') return { ok: false, reason: 'This order was cancelled.' };
    if (o.total < min) return { ok: false, reason: `Order is below Tk ${(min / 100).toLocaleString('en-IN')}.` };
    if (!o.customer_id) return { ok: false, reason: 'The order has no customer name and phone.' };
    const visits = this.one("SELECT COUNT(*) AS n FROM orders WHERE customer_id = ? AND status = 'paid'", o.customer_id).n;
    if (visits < s.cardMinVisits) return { ok: false, reason: `Customer needs ${s.cardMinVisits} orders, has ${visits}.` };
    return { ok: true };
  }

  eligibleOrders() {
    return this.all(`SELECT o.* FROM orders o LEFT JOIN vouchers v ON v.order_id = o.id
                     WHERE o.status = 'paid' AND o.total >= ? AND o.customer_id IS NOT NULL AND v.id IS NULL
                     ORDER BY o.id DESC`, CARD_FLOOR)
      .filter((o) => this.cardStatus(o).ok)
      .map((o) => ({ ...o, no: `INV-${String(o.id).padStart(6, '0')}` }));
  }

  checkOffer(kind, value) {
    if (!['percent', 'fixed'].includes(kind)) fail('Choose the discount type.');
    if (kind === 'percent' && !(value > 0 && value <= 100)) fail('Discount must be from 1 to 100 percent.');
    if (kind === 'fixed' && !(Number.isInteger(value) && value > 0)) fail('Discount must be above 0 taka.');
  }

  createVoucher({ orderId, kind, value, days, maxUses }) {
    this.checkOffer(kind, value);
    if (!Number.isInteger(days) || days < 1 || days > 3650) fail('Validity must be from 1 to 3650 days.');
    if (!Number.isInteger(maxUses) || maxUses < 0) fail('Check how many times the card can be used.');
    return this.tx(() => {
      const o = this.order(orderId);
      if (!o.card.ok) fail(o.card.reason);
      const holder = this.one('SELECT name FROM customers WHERE id = ?', o.customer_id).name;
      let number;
      do number = newCardNumber(); while (this.one('SELECT 1 FROM vouchers WHERE number = ?', number));
      const id = this.run(`INSERT INTO vouchers (number, customer_id, holder_name, order_id, kind, value, max_uses, valid_from, valid_to, created_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      number, o.customer_id, holder, orderId, kind, value, maxUses, localDate(), addDays(days), localTime()).lastInsertRowid;
      return this.voucher(Number(id));
    });
  }

  voucherRows(where, ...p) {
    return this.all(`SELECT v.*, c.phone, (SELECT COUNT(*) FROM orders o WHERE o.voucher_id = v.id AND o.status = 'paid') AS uses
                     FROM vouchers v JOIN customers c ON c.id = v.customer_id ${where} ORDER BY v.id DESC`, ...p)
      .map((v) => ({
        ...v,
        state: v.status !== 'active' ? 'blocked'
          : v.valid_to < localDate() ? 'expired'
            : v.max_uses && v.uses >= v.max_uses ? 'used' : 'active',
      }));
  }

  voucher(id) { return this.voucherRows('WHERE v.id = ?', id)[0] ?? fail('Card not found.'); }

  vouchers(search = '') {
    const like = `%${clean(search).replace(/[\\%_]/g, '\\$&')}%`;
    const d = digits(search);
    return this.voucherRows("WHERE v.holder_name LIKE ? ESCAPE '\\' OR (? <> '' AND (v.number LIKE ? OR c.phone LIKE ?))", like, d, `%${d}%`, `%${d}%`);
  }

  setVoucherBlocked(id, blocked) {
    const v = this.voucher(id);
    if (!blocked && this.order(v.order_id).status !== 'paid') fail('The order for this card was cancelled, so the card cannot be turned on.');
    this.run('UPDATE vouchers SET status = ? WHERE id = ?', blocked ? 'cancelled' : 'active', id);
    return this.voucher(id);
  }

  // The number and the name must both match the card.
  checkVoucher(number, name) {
    const n = digits(number);
    const v = n && this.voucherRows('WHERE v.number = ?', n)[0];
    if (!v || !sameName(v.holder_name, name)) fail('Card number and name do not match.');
    if (v.state === 'blocked') fail('This card is blocked.');
    if (v.state === 'expired') fail(`This card expired on ${v.valid_to.split('-').reverse().join('/')}.`);
    if (v.state === 'used') fail('This card has been used the maximum number of times.');
    const c = this.one('SELECT name, phone, address FROM customers WHERE id = ?', v.customer_id);
    return { ...v, grouped: groupCard(v.number), customer: c };
  }

  // ---------- backup ----------
  backupTo(dir) {
    fs.mkdirSync(dir, { recursive: true });
    const prefix = `creatgeo-${this.settings().dbId}-`;
    const file = path.join(dir, `${prefix}${localDate()}.db`);
    const tmp = `${file}.tmp`;
    fs.rmSync(tmp, { force: true });
    this.db.prepare('VACUUM INTO ?').run(tmp);
    fs.renameSync(tmp, file);
    const old = fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith('.db')).sort().slice(0, -30);
    for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
    return file;
  }
}

// Confirms a file is a healthy database from this software, and says what is inside.
function inspect(file) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') return null;
    const n = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    const name = db.prepare("SELECT value FROM settings WHERE key = 'companyName'").get();
    return {
      company: name ? JSON.parse(name.value) : DEFAULTS.companyName,
      orders: n('orders'), customers: n('customers'), products: n('products'), cards: n('vouchers'),
      lastOrder: db.prepare('SELECT MAX(created_at) AS t FROM orders').get().t,
    };
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch { /* not open */ }
  }
}

module.exports = { Store, UserError, inspect, localDate, CARD_FLOOR };
