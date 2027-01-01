/* global Calc, drawCard */
const { taka, totals, offer, groupCard, showDate } = Calc;
const api = new Proxy({}, {
  get: (_, name) => async (...args) => {
    const r = await window.pos.call(name, ...args);
    if (!r.ok) throw new Error(r.error);
    return r.data;
  },
});

const $ = (q, el = document) => el.querySelector(q);
const $$ = (q, el = document) => [...el.querySelectorAll(q)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const tk = (p) => `৳${taka(p)}`;
const asciiNumber = (s) => String(s).replace(/[০-৯]/g, (c) => c.charCodeAt(0) - 0x09e6).replace(/,/g, '').trim();
const toPaisa = (s) => (asciiNumber(s) === '' ? null : Math.round(Number(asciiNumber(s)) * 100));
const toNum = (s) => (asciiNumber(s) === '' ? NaN : Number(asciiNumber(s)));
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const later = (fn, ms = 180) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

const MARK = '<img class="mark" src="mark.svg" alt="">';
const ICON = {
  order: '<path d="M12 5v14M5 12h14"/><rect x="2.5" y="2.5" width="19" height="19" rx="4"/>',
  orders: '<path d="M6 2.5h12v19l-3-2-3 2-3-2-3 2zM9.5 8h5M9.5 12h5"/>',
  products: '<path d="M12 3 22 19.5a24 24 0 0 1-20 0zM10 11h.01M14 15h.01M9 16h.01"/>',
  customers: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.500 3.500-7 8-7s8 2.500 8 7"/>',
  cards: '<rect x="2" y="5" width="20" height="14" rx="2.500"/><path d="M2 10h20M6 15h5"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
};
const PAGES = [['order', 'New order'], ['orders', 'Orders'], ['products', 'Products'], ['customers', 'Customers'], ['cards', 'Coupon cards'], ['settings', 'Settings']];

const emptyOrder = () => ({ lines: [], customer: { name: '', phone: '', address: '' }, known: null, voucher: null, pay: 'Cash', disc: { kind: 'fixed', text: '' }, received: '', note: '' });
const S = { page: 'order', settings: null, products: [], category: '', search: '', type: 'dine', cart: emptyOrder(), day: today(), filter: { from: today(), to: today(), search: '' } };

// ---------- messages and windows ----------
function toast(text, bad) {
  const el = document.createElement('div');
  el.className = `toast ${bad ? 'bad' : ''}`;
  el.textContent = text;
  $('#toasts').replaceChildren(el); // only the newest, so messages never pile up over the buttons
  setTimeout(() => el.remove(), bad ? 7000 : 3500);
}
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };

let onClose = null;
let returnFocus = null;
function openWin(html, { wide, close } = {}) {
  if (!$('#modal').innerHTML) returnFocus = document.activeElement;
  onClose = close || null;
  $('#modal').innerHTML = `<div class="back"><form class="win ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" novalidate>${html}</form></div>`;
  const el = $('.win');
  el.onsubmit = (e) => e.preventDefault();
  ($('[autofocus]', el) || $('button', el))?.focus();
  return el;
}
function closeWin() {
  const f = onClose;
  onClose = null;
  $('#modal').innerHTML = '';
  if (returnFocus?.isConnected) returnFocus.focus();
  f?.();
}
function ask(title, text, yes, danger) {
  return new Promise((resolve) => {
    const el = openWin(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="foot"><button type="button" data-x autofocus>Go back</button>
      <button type="button" class="${danger ? 'danger' : 'main'}" data-yes>${esc(yes)}</button></div>`, { close: () => resolve(false) });
    $('[data-yes]', el).onclick = () => { onClose = null; closeWin(); resolve(true); };
  });
}
// Runs the work once per click and shows problems inside the window.
function onSubmit(el, fn) {
  let busy = false;
  el.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    try { await fn(Object.fromEntries(new FormData(el))); } catch (err) {
      const box = $('.err', el);
      if (box) box.textContent = err.message; else toast(err.message, true);
    }
    busy = false;
  };
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-x]')) closeWin(); });
document.addEventListener('keydown', (e) => {
  const modal = $('.win');
  if (e.key === 'Escape' && modal) closeWin();
  if (e.key === 'F9' && !modal && S.page === 'order') { e.preventDefault(); $('#place')?.click(); }
  if (e.key === 'Tab' && modal) {
    const f = $$('button, input, select', modal).filter((x) => !x.disabled && x.offsetParent);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
    else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
  }
});

// ---------- frame ----------
const go = guard(async (page) => {
  S.page = page;
  S.settings = await api.settings();
  document.title = S.settings.companyName; // also the window title
  $('#app').innerHTML = `<div class="shell"><nav aria-label="Main">${MARK}<div class="shop">${esc(S.settings.companyName)}</div>${PAGES.map(([id, name]) => `
    <button data-page="${id}" class="${id === 'settings' ? 'last' : ''}" ${id === page ? 'aria-current="page"' : ''}>
    <svg viewBox="0 0 24 24" aria-hidden="true">${ICON[id]}</svg>${name}</button>`).join('')}</nav><main></main></div>`;
  $$('nav button').forEach((b) => { b.onclick = () => go(b.dataset.page); });
  await { order: orderPage, orders: ordersPage, products: productsPage, customers: customersPage, cards: cardsPage, settings: settingsPage }[page]($('main'));
});

// Food without a picture gets a colour from its category.
const tint = (p) => `t${[...p.category].reduce((a, c) => a + c.codePointAt(0), 0) % 5}`;
const pic = (p, cls = '') => `<div class="pic ${cls} ${p.image ? '' : tint(p)}">${p.image ? `<img src="${esc(p.image)}" alt="">` : esc([...p.name][0]?.toUpperCase())}</div>`;

// ---------- new order ----------
async function orderPage(main) {
  S.products = await api.products();
  S.settings = await api.settings();
  // Prices may have been edited while this order was open.
  const prices = new Map(S.products.flatMap((p) => p.variants.map((v) => [v.id, { name: p.name, label: v.label, price: v.price }])));
  S.cart.lines = S.cart.lines.filter((l) => prices.has(l.id)).map((l) => ({ ...l, ...prices.get(l.id) }));
  const c = S.cart;
  main.innerHTML = `<div class="pos">
    <section class="menu" aria-label="Menu">
      <div class="top"><div class="chips"></div><input id="find" class="search" type="search" placeholder="Search food" aria-label="Search food" value="${esc(S.search)}"></div>
      <div class="tiles"></div>
    </section>
    <aside class="cart" aria-label="Current order">
      <div class="who">
        <input id="cPhone" placeholder="Customer phone" aria-label="Customer phone" inputmode="tel" autocomplete="off" value="${esc(c.customer.phone)}">
        <input id="cName" placeholder="Customer name" aria-label="Customer name" autocomplete="off" value="${esc(c.customer.name)}">
        <input id="cAddress" placeholder="Address" aria-label="Customer address" autocomplete="off" value="${esc(c.customer.address)}">
        <input id="note" placeholder="Table or note" aria-label="Table or note" autocomplete="off" value="${esc(c.note)}">
        <div class="suggest" hidden></div><div class="status"></div>
      </div>
      <div class="row"><span class="soft">Add as</span><div class="seg" id="type">
        <button data-v="dine">Dine in</button><button data-v="parcel">Parcel</button></div><span class="grow"></span><button class="link danger" id="clear">Clear order</button></div>
      <div class="lines"></div>
      <div class="pay"></div>
    </aside></div>`;

  $('#find').oninput = (e) => { S.search = e.target.value; drawMenu(); };
  $$('#type button').forEach((b) => { b.onclick = () => { S.type = b.dataset.v; drawType(); }; });
  const fields = { cPhone: 'phone', cName: 'name', cAddress: 'address' };
  for (const [id, key] of Object.entries(fields)) {
    $(`#${id}`).oninput = (e) => {
      c.customer[key] = e.target.value;
      if (key !== 'address') { c.known = null; drawStatus(); suggest(e.target.value, key === 'phone'); }
    };
  }
  $('#clear').onclick = async () => {
    if (S.cart.lines.length && !await ask('Clear this order?', 'All items in this order will be removed.', 'Clear order', true)) return;
    S.cart = emptyOrder();
    go('order');
  };
  $('#note').oninput = (e) => { c.note = e.target.value; };
  $('.who').addEventListener('focusout', () => setTimeout(() => {
    if (!$('.suggest')?.contains(document.activeElement)) $('.suggest')?.setAttribute('hidden', '');
  }, 150));
  drawMenu(); drawType(); drawStatus(); drawCart();
}

const suggest = later(guard(async (text, byPhone) => {
  const box = $('.suggest');
  if (!box) return;
  if (text.trim().length < 2) { box.hidden = true; return; }
  const list = (await api.customers(text)).slice(0, 5);
  if (!box.isConnected) return;
  const exact = byPhone && list.find((x) => x.phone === asciiNumber(text).replace(/\D/g, '').replace(/^88(?=01\d{9}$)/, ''));
  if (exact) { useCustomer(exact); return; }
  box.innerHTML = list.map((x, i) => `<button type="button" data-i="${i}"><span>${esc(x.name)}</span><span class="soft">${esc(x.phone)}</span></button>`).join('');
  box.hidden = !list.length;
  $$('button', box).forEach((b) => { b.onclick = () => useCustomer(list[b.dataset.i]); });
}));

function useCustomer(x) {
  const c = S.cart;
  c.known = x;
  c.customer = { name: x.name, phone: x.phone, address: x.address };
  $('#cPhone').value = x.phone;
  $('#cName').value = x.name;
  $('#cAddress').value = x.address;
  $('.suggest').hidden = true;
  drawStatus();
}
function drawStatus() {
  const k = S.cart.known;
  $('.who .status').innerHTML = k
    ? `<span class="tag ${k.regular ? 'good' : ''}">${k.regular ? 'Regular customer' : 'Saved customer'}</span> <span class="soft">${k.visits} ${k.visits === 1 ? 'order' : 'orders'}, ${tk(k.spent)} spent</span>`
    : '';
  $('.who .status').hidden = !k;
}
function drawType() { $$('#type button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === S.type)); }

function drawMenu() {
  const cats = [...new Set(S.products.map((p) => p.category))];
  if (!cats.includes(S.category)) S.category = '';
  $('.chips').innerHTML = cats.length > 1 ? ['', ...cats].map((x) => `<button data-c="${esc(x)}" aria-pressed="${x === S.category}">${esc(x || 'All')}</button>`).join('') : '';
  $$('.chips button').forEach((b) => { b.onclick = () => { S.category = b.dataset.c; drawMenu(); }; });
  const q = S.search.trim().toLowerCase();
  const list = S.products.filter((p) => (!S.category || p.category === S.category) && (!q || p.name.toLowerCase().includes(q)));
  const box = $('.tiles');
  if (!S.products.length) {
    box.style.display = 'block';
    box.innerHTML = `<div class="empty"><h2>Your menu is empty</h2><p>Add your food with sizes and prices, then you can take orders.</p>
      <button class="main" id="addFirst">Add product</button></div>`;
    $('#addFirst').onclick = () => go('products').then(() => productWin());
    return;
  }
  box.style.display = '';
  box.innerHTML = list.map((p) => `<article class="tile">${pic(p)}<h3>${esc(p.name)}</h3><div class="sizes">${p.variants.map((v) => `
    <button data-v="${v.id}" aria-label="Add ${esc(p.name)} ${esc(v.label)}"><span>${esc(v.label || 'Add')}</span><b class="num">${tk(v.price)}</b></button>`).join('')}</div></article>`).join('')
    || '<p class="soft">No food found.</p>';
  $$('.sizes button', box).forEach((b) => { b.onclick = () => addLine(Number(b.dataset.v)); });
}

function addLine(id) {
  const p = S.products.find((x) => x.variants.some((v) => v.id === id));
  const v = p.variants.find((x) => x.id === id);
  const line = S.cart.lines.find((l) => l.id === id && l.type === S.type);
  if (line) line.qty++;
  else S.cart.lines.push({ id, name: p.name, label: v.label, price: v.price, qty: 1, type: S.type });
  drawCart();
  if (!line) $('.lines').scrollTop = 1e6;
}

// The discount typed by the cashier: null when empty, and bad = true when it is not a usable number.
function typedDiscount() {
  const { kind, text } = S.cart.disc;
  if (!text.trim() || Number(asciiNumber(text)) === 0) return null;
  const value = kind === 'percent' ? toNum(text) : toPaisa(text);
  return value > 0 && (kind === 'fixed' || value <= 100) ? { kind, value } : { bad: true };
}
function cartTotals() {
  const d = typedDiscount();
  return totals(S.cart.lines.reduce((a, l) => a + l.price * l.qty, 0), S.cart.voucher, S.settings.vatRate, d?.bad ? null : d);
}

function drawCart() {
  const c = S.cart;
  const box = $('.lines');
  box.innerHTML = c.lines.map((l, i) => `<div class="line" data-i="${i}">
      <div><b>${esc(l.name)}</b>${l.label ? ` ${esc(l.label)}` : ''}</div><b class="num right">${tk(l.price * l.qty)}</b>
      <div class="seg"><button data-v="dine" aria-pressed="${l.type === 'dine'}">Dine in</button><button data-v="parcel" aria-pressed="${l.type === 'parcel'}">Parcel</button></div>
      <div class="qty"><button data-q="-1" aria-label="One less">−</button><input value="${l.qty}" inputmode="numeric" aria-label="Quantity"><button data-q="1" aria-label="One more">+</button></div>
    </div>`).join('') || '<div class="empty"><p>Click a food to add it here.</p></div>';
  $$('.line', box).forEach((el) => {
    const i = Number(el.dataset.i);
    const l = c.lines[i];
    const setQty = (n) => { if (n > 0) l.qty = Math.min(n, 9999); else c.lines.splice(i, 1); drawCart(); };
    $$('[data-q]', el).forEach((b) => { b.onclick = () => setQty(l.qty + Number(b.dataset.q)); });
    $('.qty input', el).onchange = (e) => { const n = toNum(e.target.value); setQty(Number.isInteger(n) ? n : l.qty); };
    $$('[data-v]', el).forEach((b) => {
      b.onclick = () => {
        const twin = c.lines.find((x) => x !== l && x.id === l.id && x.type === b.dataset.v);
        if (twin) { twin.qty += l.qty; c.lines.splice(i, 1); } else l.type = b.dataset.v;
        drawCart();
      };
    });
  });

  drawPay();
}

function drawPay() {
  const c = S.cart;
  $('.pay').innerHTML = `
    ${c.voucher ? `<div class="applied"><span>Coupon card, ${esc(offer(c.voucher))}</span><button class="link" id="dropCard">Remove</button></div>` : ''}
    <div class="row"><input class="grow" id="disc" inputmode="decimal" autocomplete="off" placeholder="Discount" aria-label="Discount" value="${esc(c.disc.text)}">
      <div class="seg" id="discKind"><button data-v="fixed" aria-label="Discount in taka" aria-pressed="${c.disc.kind === 'fixed'}">৳</button><button data-v="percent" aria-label="Discount in percent" aria-pressed="${c.disc.kind === 'percent'}">%</button></div>
      ${c.voucher ? '' : '<button id="useCard">Coupon card</button>'}</div>
    <div id="sums"></div>
    <div class="seg full" id="payBy">${['Cash', 'Mobile Banking', 'Card'].map((m) => `<button data-v="${m}" aria-pressed="${c.pay === m}">${m}</button>`).join('')}</div>
    ${c.pay === 'Cash' ? `<div class="row"><input class="grow" id="received" inputmode="decimal" autocomplete="off" placeholder="Cash received" aria-label="Cash received" value="${esc(c.received)}"><span id="change" class="num"></span></div>` : ''}
    <button class="main go" id="place" ${c.lines.length ? '' : 'disabled'}>Place order and print</button>`;
  drawSums();
  if ($('#received')) $('#received').oninput = (e) => { c.received = e.target.value; drawSums(); };
  $('#disc').oninput = (e) => { c.disc.text = e.target.value; drawSums(); };
  $$('#discKind button').forEach((b) => { b.onclick = () => { c.disc.kind = b.dataset.v; drawPay(); $('#disc').focus(); }; });
  $$('#payBy button').forEach((b) => { b.onclick = () => { c.pay = b.dataset.v; drawPay(); }; });
  if ($('#useCard')) $('#useCard').onclick = useCardWin;
  if ($('#dropCard')) $('#dropCard').onclick = () => { c.voucher = null; drawPay(); };
  $('#place').onclick = placeOrder;
}

// Only the numbers, so typing in the discount and cash boxes is never interrupted.
function drawSums() {
  const t = cartTotals();
  const row = (name, value) => `<div class="sum"><span>${name}</span><span class="num">${value}</span></div>`;
  $('#sums').innerHTML = `${t.discount || t.vat ? row('Subtotal', tk(t.subtotal)) : ''}
    ${typedDiscount()?.bad ? '<div class="err">Check the discount.</div>' : ''}
    ${t.given ? row('Discount', `-${tk(t.given)}`) : ''}${t.coupon ? row('Coupon card', `-${tk(t.coupon)}`) : ''}
    ${t.vat ? row(`VAT ${S.settings.vatRate}%`, tk(t.vat)) : ''}
    <div class="sum total"><span>Total</span><span class="num" id="total">${tk(t.total)}</span></div>`;
  const el = $('#change');
  if (!el) return;
  const r = toPaisa(S.cart.received);
  if (r == null) el.textContent = '';
  else if (Number.isNaN(r)) el.innerHTML = '<span class="err">Check amount</span>';
  else el.innerHTML = r >= t.total ? `Change <b>${tk(r - t.total)}</b>` : `<span class="err">${tk(t.total - r)} short</span>`;
}

function useCardWin() {
  const el = openWin(`<h2>Use coupon card</h2>
    <label class="f">Card number<input name="number" inputmode="numeric" autocomplete="off" placeholder="0000 0000 0000 0000" autofocus></label>
    <label class="f">Name on the card<input name="name" autocomplete="off" value="${esc(S.cart.customer.name)}"></label>
    <p class="err" role="alert"></p>
    <div class="foot"><button type="button" data-x>Go back</button><button class="main">Check and use</button></div>`);
  $('[name=number]', el).oninput = (e) => {
    if (e.target.selectionStart === e.target.value.length) e.target.value = groupCard(asciiNumber(e.target.value).replace(/\D/g, '').slice(0, 16));
  };
  onSubmit(el, async (f) => {
    const v = await api.checkVoucher(f.number, f.name);
    const typed = S.cart.customer.phone.trim();
    if (S.cart.known ? S.cart.known.id !== v.customer_id : typed && asciiNumber(typed).replace(/\D/g, '').slice(-10) !== v.phone.slice(-10)) {
      throw new Error('This coupon card belongs to another customer.');
    }
    S.cart.voucher = v;
    closeWin();
    const full = (await api.customers(v.customer.phone)).find((x) => x.id === v.customer_id);
    if (full) useCustomer(full);
    drawCart();
    toast(`Card is correct: ${offer(v)}`);
  });
}

let placing = false;
async function placeOrder() {
  if (placing) return;
  placing = true;
  $('#place').disabled = true;
  const c = S.cart;
  try {
    const received = c.pay === 'Cash' ? toPaisa(c.received) : null;
    if (Number.isNaN(received)) throw new Error('Check the cash received.');
    const discount = typedDiscount();
    if (discount?.bad) throw new Error('Check the discount.');
    const { name, phone, address } = c.customer;
    const order = await api.placeOrder({
      items: c.lines.map((l) => ({ variantId: l.id, qty: l.qty, type: l.type })),
      customer: name.trim() || phone.trim() || address.trim() ? c.customer : null,
      voucher: c.voucher && { number: c.voucher.number, name: c.voucher.holder_name },
      discount, payMethod: c.pay, received, note: c.note, expectedTotal: cartTotals().total,
    });
    // The order is saved now. A printer problem must never lose it.
    S.cart = emptyOrder();
    $('#toasts').replaceChildren();
    await go('order');
    doneWin(order);
  } catch (e) {
    toast(e.message, true);
    if ($('#place')) $('#place').disabled = false;
  }
  placing = false;
}

function doneWin(o) {
  const el = openWin(`<h2>Order saved, ${esc(o.no)}</h2>
    <div class="grid2"><div><span class="soft">Total</span><div class="big num">${tk(o.total)}</div></div>
    ${o.received > o.total ? `<div><span class="soft">Give back</span><div class="big num">${tk(o.received - o.total)}</div></div>` : ''}</div>
    <div class="note" id="printState">Printing invoice...</div>
    ${o.card.ok ? `<div class="row note"><span class="grow"><b>${esc(o.customer_name)}</b> can get a coupon card for this order.</span><button type="button" id="mk">Make card</button></div>` : ''}
    <div class="foot"><button type="button" id="see">See invoice</button><button type="button" id="again">Print again</button><button type="button" class="main" data-x autofocus>New order</button></div>`);
  const print = async () => {
    const st = $('#printState', el);
    st.className = 'note';
    st.textContent = 'Printing invoice...';
    try { st.textContent = `Invoice sent to ${await api.printInvoice(o.id)}.`; } catch (e) { st.className = 'note bad'; st.textContent = `Order is saved, but the invoice did not print. ${e.message}`; }
  };
  $('#again', el).onclick = print;
  $('#see', el).onclick = () => invoiceWin(o.id);
  if ($('#mk', el)) $('#mk', el).onclick = () => makeCardWin(o);
  print();
}

// ---------- orders ----------
const invoiceWin = guard(async (id, refresh) => {
  const [o, html] = await Promise.all([api.order(id), api.invoiceHtml(id)]);
  const el = openWin(`<h2>${esc(o.no)}</h2><iframe title="Invoice" sandbox></iframe>
    ${o.card.ok ? `<div class="row note"><span class="grow">This order can get a coupon card.</span><button type="button" id="mk">Make card</button></div>` : ''}
    <div class="foot">${o.status === 'paid' ? '<button type="button" class="danger" id="void">Cancel order</button>' : ''}
    <button type="button" id="pdf">Save PDF</button><button type="button" id="print">Print</button><button type="button" class="main" data-x autofocus>Close</button></div>`);
  $('iframe', el).srcdoc = html.replace('</head>', '<style>body{margin:0 auto!important}</style></head>');
  $('#print', el).onclick = guard(async () => toast(`Invoice sent to ${await api.printInvoice(id)}.`));
  $('#pdf', el).onclick = guard(async () => { const f = await api.saveInvoicePdf(id); if (f) toast(`Saved: ${f}`); });
  if ($('#mk', el)) $('#mk', el).onclick = () => makeCardWin(o);
  if ($('#void', el)) {
    $('#void', el).onclick = guard(async () => {
      const text = `${o.no} will be taken out of the sales total.${o.card.voucherId ? ' The coupon card made from it will stop working.' : ''} This cannot be undone.`;
      if (!await ask('Cancel this order?', text, 'Cancel order', true)) return;
      await api.cancelOrder(id);
      toast(`${o.no} cancelled.`);
      if (S.page === 'orders') drawOrders();
      refresh?.();
    });
  }
});

async function ordersPage(main) {
  // When the software stays open past midnight, "today" moves on with it.
  if (S.day !== today()) {
    if (S.filter.from === S.day) S.filter.from = today();
    if (S.filter.to === S.day) S.filter.to = today();
    S.day = today();
  }
  main.innerHTML = `<div class="page"><header><h1>Orders</h1>
    <input type="search" class="search" id="q" placeholder="Invoice, name or phone" aria-label="Search orders" value="${esc(S.filter.search)}">
    <input type="date" style="width:160px" id="from" aria-label="From date" value="${S.filter.from}"><input type="date" style="width:160px" id="to" aria-label="To date" value="${S.filter.to}"></header>
    <div id="body"></div></div>`;
  for (const [id, k] of [['q', 'search'], ['from', 'from'], ['to', 'to']]) {
    $(`#${id}`).oninput = later((e) => { if (k !== 'search' && !e.target.value) return; S.filter[k] = e.target.value; drawOrders(); });
  }
  await drawOrders();
}
async function drawOrders() {
  const { rows, summary: s } = await api.orders(S.filter);
  const body = $('#body');
  if (!body) return;
  body.innerHTML = `<div class="facts num"><div><span class="soft">Sales</span><b>${tk(s.sales)}</b></div><div><span class="soft">Orders</span><b>${s.count}</b></div>
    <div><span class="soft">Dine in items</span><b>${s.dine}</b></div><div><span class="soft">Parcel items</span><b>${s.parcel}</b></div><div><span class="soft">Discount</span><b>${tk(s.discount)}</b></div></div>
    ${rows.length ? `<div class="list"><table><thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th class="right">Items</th><th>Paid by</th><th class="right">Total</th><th></th></tr></thead><tbody>
    ${rows.map((o) => `<tr><td>${o.no}</td><td class="num">${showDate(o.created_at)} ${o.created_at.slice(11, 16)}</td><td>${esc(o.customer_name) || '<span class="soft">Walk-in</span>'} <span class="soft">${esc(o.customer_phone)}</span></td>
      <td class="right num">${o.item_count}</td><td>${esc(o.pay_method)}</td><td class="right num ${o.status === 'paid' ? '' : 'gone'}">${tk(o.total)}</td>
      <td class="right">${o.status === 'paid' ? '' : '<span class="tag bad">Cancelled</span> '}<button class="link" data-id="${o.id}">Open</button></td></tr>`).join('')}</tbody></table></div>`
    : '<div class="empty"><h2>No orders here</h2><p>Change the dates or the search to see other orders.</p></div>'}`;
  $$('[data-id]', body).forEach((b) => { b.onclick = () => invoiceWin(Number(b.dataset.id)); });
}

// ---------- products ----------
async function productsPage(main) {
  S.products = await api.products();
  main.innerHTML = `<div class="page"><header><h1>Products</h1><button class="main" id="add">Add product</button></header>
    ${S.products.length ? `<div class="list"><table><thead><tr><th></th><th>Name</th><th>Category</th><th>Sizes and prices</th><th></th></tr></thead><tbody>
    ${S.products.map((p) => `<tr><td>${pic(p, 'thumb')}</td><td><b>${esc(p.name)}</b></td><td>${esc(p.category)}</td>
      <td class="num">${p.variants.map((v) => `${v.label ? `${esc(v.label)} ` : ''}<b>${tk(v.price)}</b>`).join(', ')}</td>
      <td class="right"><button class="link" data-e="${p.id}">Edit</button><button class="link danger" data-d="${p.id}">Delete</button></td></tr>`).join('')}</tbody></table></div>`
    : '<div class="empty"><h2>No products yet</h2><p>A pizza can have many sizes, like 8 inch and 12 inch, each with its own price.</p></div>'}</div>`;
  const get = (id) => S.products.find((p) => p.id === Number(id));
  $('#add').onclick = () => productWin();
  $$('[data-e]').forEach((b) => { b.onclick = () => productWin(get(b.dataset.e)); });
  $$('[data-d]').forEach((b) => {
    b.onclick = guard(async () => {
      const p = get(b.dataset.d);
      if (!await ask(`Delete ${p.name}?`, 'It will leave the menu. Old invoices will not change.', 'Delete', true)) return;
      await api.deleteProduct(p.id);
      go('products');
    });
  });
}

function productWin(p) {
  let image = p?.image || null;
  const sizeRow = (v = {}) => `<div class="sizeRow" data-id="${v.id || ''}"><input placeholder="Size, like 8 inch" aria-label="Size" value="${esc(v.label)}">
    <input placeholder="Price" aria-label="Price in taka" inputmode="decimal" value="${v.price ? v.price / 100 : ''}"><button type="button" class="danger" aria-label="Remove size">×</button></div>`;
  const el = openWin(`<h2>${p ? 'Edit product' : 'Add product'}</h2>
    <div class="grid2"><label class="f">Name<input name="name" autofocus value="${esc(p?.name)}" placeholder="Pizza"></label>
    <label class="f">Category<input name="category" list="cats" value="${esc(p?.category)}" placeholder="Fast food"></label>
    <datalist id="cats">${[...new Set(S.products.map((x) => x.category))].map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div>
    <div><h3>Sizes and prices</h3><p class="soft" style="margin-bottom:8px">Leave the size empty if there is only one.</p><div id="sizes">${(p?.variants || [{}]).map(sizeRow).join('')}</div>
    <button type="button" class="link" id="more">Add another size</button></div>
    <div class="row"><div id="prev"></div><button type="button" id="pick">Choose picture</button><button type="button" class="link danger" id="noPic">Remove picture</button><input type="file" accept="image/*" hidden></div>
    <p class="err" role="alert"></p>
    <div class="foot"><button type="button" data-x>Go back</button><button class="main">Save product</button></div>`);
  const showPic = () => { $('#prev', el).innerHTML = image ? `<div class="pic thumb"><img src="${esc(image)}" alt=""></div>` : ''; $('#noPic', el).hidden = !image; };
  showPic();
  $('#sizes', el).onclick = (e) => { if (e.target.closest('button') && $$('.sizeRow', el).length > 1) e.target.closest('.sizeRow').remove(); };
  $('#more', el).onclick = () => { $('#sizes', el).insertAdjacentHTML('beforeend', sizeRow()); $$('.sizeRow', el).at(-1).querySelector('input').focus(); };
  const file = $('[type=file]', el);
  $('#pick', el).onclick = () => file.click();
  $('#noPic', el).onclick = () => { image = null; showPic(); };
  file.onchange = guard(async () => { if (file.files[0]) { image = await shrink(file.files[0]); showPic(); } });
  onSubmit(el, async (f) => {
    const variants = $$('.sizeRow', el).map((r) => {
      const [label, price] = $$('input', r).map((i) => i.value);
      return { id: Number(r.dataset.id) || null, label, price: toPaisa(price) };
    });
    await api.saveProduct({ id: p?.id, name: f.name, category: f.category, image, variants });
    closeWin();
    toast('Product saved.');
    go('products');
  });
}

async function shrink(file) {
  const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch { throw new Error('This file is not a picture.'); }
  const c = document.createElement('canvas');
  c.width = 480; c.height = 240;
  const k = Math.max(c.width / img.width, c.height / img.height);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, (c.width - img.width * k) / 2, (c.height - img.height * k) / 2, img.width * k, img.height * k);
  return c.toDataURL('image/jpeg', 0.82);
}

// ---------- customers ----------
async function customersPage(main) {
  main.innerHTML = `<div class="page"><header><h1>Customers</h1><input type="search" class="search" id="q" placeholder="Name or phone" aria-label="Search customers"><button class="main" id="add">Add customer</button></header><div id="body"></div></div>`;
  $('#q').oninput = later(() => drawCustomers());
  $('#add').onclick = () => customerWin();
  await drawCustomers();
}
async function drawCustomers() {
  const list = await api.customers($('#q').value);
  const body = $('#body');
  if (!body) return;
  body.innerHTML = list.length ? `<div class="list"><table><thead><tr><th>Name</th><th>Phone</th><th>Address</th><th class="right">Orders</th><th class="right">Spent</th><th>Last order</th><th></th></tr></thead><tbody>
    ${list.map((c) => `<tr><td><b>${esc(c.name)}</b> ${c.regular ? '<span class="tag good">Regular</span>' : ''}</td><td class="num sel">${esc(c.phone)}</td><td>${esc(c.address)}</td><td class="right num">${c.visits}</td>
      <td class="right num">${tk(c.spent)}</td><td class="num">${c.last_order ? showDate(c.last_order) : ''}</td><td class="right"><button class="link" data-o="${esc(c.phone)}">Orders</button><button class="link" data-e="${c.id}">Edit</button></td></tr>`).join('')}</tbody></table></div>`
    : '<div class="empty"><h2>No customers found</h2><p>Customers are saved when you write their name and phone on an order.</p></div>';
  $$('[data-e]', body).forEach((b) => { b.onclick = () => customerWin(list.find((c) => c.id === Number(b.dataset.e))); });
  $$('[data-o]', body).forEach((b) => { b.onclick = () => { S.filter = { from: '2000-01-01', to: today(), search: b.dataset.o }; go('orders'); }; });
}
function customerWin(c) {
  const el = openWin(`<h2>${c ? 'Edit customer' : 'Add customer'}</h2>
    <label class="f">Name<input name="name" autofocus value="${esc(c?.name)}"></label><label class="f">Phone<input name="phone" inputmode="tel" value="${esc(c?.phone)}"></label>
    <label class="f">Address<input name="address" value="${esc(c?.address)}"></label><p class="err" role="alert"></p>
    <div class="foot"><button type="button" data-x>Go back</button><button class="main">Save customer</button></div>`);
  onSubmit(el, async (f) => { await api.saveCustomer({ id: c?.id, ...f }); closeWin(); toast('Customer saved.'); drawCustomers(); });
}

// ---------- coupon cards ----------
const STATE = { active: ['good', 'Active'], expired: ['warn', 'Expired'], used: ['warn', 'Used up'], blocked: ['bad', 'Blocked'] };
async function cardsPage(main) {
  S.settings = await api.settings();
  const ready = await api.eligibleOrders();
  main.innerHTML = `<div class="page"><header><h1>Coupon cards</h1><input type="search" class="search" id="q" placeholder="Card number, name or phone" aria-label="Search cards"></header>
    <p class="soft" style="margin:-8px 0 16px">A card can be made only from one order of ${tk(S.settings.cardMinOrder)} or more${S.settings.cardMinVisits > 1 ? `, by a customer with at least ${S.settings.cardMinVisits} orders` : ''}.</p>
    ${ready.length ? `<h2 style="margin-bottom:10px">Ready for a card</h2><div class="offers">${ready.slice(0, 8).map((o) => `<div class="row"><span class="grow"><b>${esc(o.customer_name)}</b> ${esc(o.customer_phone)}</span><span class="soft">${o.no}, ${showDate(o.created_at)}</span><b class="num">${tk(o.total)}</b><button data-m="${o.id}">Make card</button></div>`).join('')}
      ${ready.length > 8 ? `<span class="soft">${ready.length - 8} more. Open the order on the Orders page to make its card.</span>` : ''}</div>` : ''}
    <div id="body"></div></div>`;
  $$('[data-m]').forEach((b) => { b.onclick = () => makeCardWin(ready.find((o) => o.id === Number(b.dataset.m))); });
  $('#q').oninput = later(() => drawCards());
  await drawCards();
}
async function drawCards() {
  const list = await api.vouchers($('#q').value);
  const body = $('#body');
  if (!body) return;
  body.innerHTML = list.length ? `<div class="list"><table><thead><tr><th>Card number</th><th>Name</th><th>Offer</th><th>Valid until</th><th class="right">Used</th><th>State</th><th></th></tr></thead><tbody>
    ${list.map((v) => `<tr><td class="num sel">${groupCard(v.number)}</td><td>${esc(v.holder_name)}</td><td>${esc(offer(v))}</td><td class="num">${showDate(v.valid_to)}</td><td class="right num">${v.uses}${v.max_uses ? ` of ${v.max_uses}` : ''}</td>
      <td><span class="tag ${STATE[v.state][0]}">${STATE[v.state][1]}</span></td><td class="right"><button class="link" data-id="${v.id}">Open</button></td></tr>`).join('')}</tbody></table></div>`
    : '<div class="empty"><h2>No cards found</h2><p>After an order is big enough, you can make its card here.</p></div>';
  $$('[data-id]', body).forEach((b) => { b.onclick = () => cardWin(Number(b.dataset.id)); });
}

const makeCardWin = guard(async (o) => {
  const s = S.settings = await api.settings();
  const el = openWin(`<h2>Make coupon card</h2><p><b>${esc(o.customer_name)}</b>, ${esc(o.customer_phone)}. Order ${esc(o.no)}, ${tk(o.total)}.</p>
    <div class="grid2"><label class="f">Discount type<select name="kind"><option value="percent">Percent (%)</option><option value="fixed">Fixed taka</option></select></label>
    <label class="f">Discount<input name="value" inputmode="decimal" autofocus value="${s.cardKind === 'fixed' ? s.cardValue / 100 : s.cardValue}"></label>
    <label class="f">Valid for how many days<input name="days" inputmode="numeric" value="${s.cardDays}"></label>
    <label class="f">How many times can it be used<input name="maxUses" inputmode="numeric" placeholder="No limit"></label></div>
    <p class="err" role="alert"></p><div class="foot"><button type="button" data-x>Go back</button><button class="main">Make card</button></div>`);
  $('[name=kind]', el).value = s.cardKind;
  onSubmit(el, async (f) => {
    const v = await api.createVoucher({
      orderId: o.id, kind: f.kind, value: f.kind === 'fixed' ? toPaisa(f.value) : toNum(f.value), days: toNum(f.days), maxUses: f.maxUses.trim() ? toNum(f.maxUses) : 0,
    });
    if (S.page === 'cards') await go('cards');
    await cardWin(v.id);
  });
});

const cardWin = guard(async (id) => {
  const [v, s] = await Promise.all([api.voucher(id), api.settings()]);
  const el = openWin(`<div class="row"><h2 class="grow">Coupon card</h2><span class="tag ${STATE[v.state][0]}">${STATE[v.state][1]}</span></div><canvas role="img" aria-label="Coupon card ${groupCard(v.number)}"></canvas>
    <p class="soft">For WhatsApp, the card picture is copied first. In the chat press Ctrl+V, then send. WhatsApp needs internet.</p>
    <div class="foot"><button type="button" class="link ${v.status === 'active' ? 'danger' : ''}" id="block">${v.status === 'active' ? 'Block card' : 'Unblock card'}</button><span style="flex:1"></span>
    <button type="button" id="wa">Send on WhatsApp</button><button type="button" id="print">Print</button><button type="button" class="main" id="save" autofocus>Download</button><button type="button" data-x>Close</button></div>`, { wide: true });
  const canvas = $('canvas', el);
  drawCard(canvas, v, s);
  const png = () => canvas.toDataURL('image/png');
  $('#save', el).onclick = guard(async () => { const f = await api.saveCard(png(), `${v.holder_name} ${v.number.slice(-4)}`); if (f) toast(`Saved: ${f}`); });
  $('#print', el).onclick = guard(async () => { if (await api.printCard(png())) toast('Card sent to the printer.'); });
  $('#wa', el).onclick = guard(async () => {
    await api.whatsappCard(png(), v.phone, `${s.companyName}\nCoupon card for ${v.holder_name}\n${offer(v)}, valid until ${showDate(v.valid_to)}\nCard number: ${groupCard(v.number)}`);
    toast('Card copied. Press Ctrl+V in the WhatsApp chat.');
  });
  $('#block', el).onclick = guard(async () => {
    const block = v.status === 'active';
    if (block && !await ask('Block this card?', 'The customer cannot use it until you unblock it.', 'Block card', true)) return;
    await api.setVoucherBlocked(id, block);
    if (S.page === 'cards') drawCards();
    cardWin(id);
  });
});

// ---------- settings ----------
async function settingsPage(main) {
  const s = S.settings = await api.settings();
  const [printers, b] = await Promise.all([api.printers(), api.backupInfo()]);
  const gone = s.printer && !printers.some((p) => p.name === s.printer);
  const num = (name, label, value, hint = '') => `<label class="f">${label}<input name="${name}" inputmode="decimal" value="${value}">${hint ? `<small>${hint}</small>` : ''}</label>`;
  main.innerHTML = `<div class="page" style="max-width:860px"><header><h1>Settings</h1></header><div class="stack">
    <form class="box stack" id="form" novalidate>
      <h2>Restaurant</h2><div class="grid2">
        <label class="f">Company name<input name="companyName" value="${esc(s.companyName)}"></label><label class="f">Phone number<input name="companyPhone" value="${esc(s.companyPhone)}"></label>
        <label class="f span">Address<input name="companyAddress" value="${esc(s.companyAddress)}"></label><label class="f span">Message at the bottom of the invoice<input name="invoiceFooter" value="${esc(s.invoiceFooter)}"></label>
        ${num('vatRate', 'VAT (%)', s.vatRate, 'Write 0 if you do not take VAT.')}</div>
      <h2>Invoice printer</h2><div class="grid2">
        <label class="f span">POS printer<select name="printer"><option value="">${printers.length ? 'Not chosen' : 'No printer found on this computer'}</option>${gone ? `<option value="${esc(s.printer)}">${esc(s.printer)} (not connected)</option>` : ''}${printers.map((p) => `<option value="${esc(p.name)}">${esc(p.label)}</option>`).join('')}</select></label>
        <label class="f">Paper size<select name="paper"><option value="80">80 mm</option><option value="58">58 mm</option></select></label>${num('copies', 'Copies of each invoice', s.copies)}</div>
      <h2>Coupon card rules</h2><div class="grid2">
        ${num('cardMinOrder', 'Smallest order for a card (taka)', s.cardMinOrder / 100, 'Cannot be below 5,000.')}${num('cardMinVisits', 'Orders needed before a card', s.cardMinVisits, 'Write 1 to give a card on the first big order.')}
        <label class="f">Usual discount type<select name="cardKind"><option value="percent">Percent (%)</option><option value="fixed">Fixed taka</option></select></label>${num('cardValue', 'Usual discount', s.cardKind === 'fixed' ? s.cardValue / 100 : s.cardValue)}
        ${num('cardDays', 'Usual validity (days)', s.cardDays)}${num('regularVisits', 'Orders to be called a regular customer', s.regularVisits)}</div>
      <div class="row"><p class="err grow" role="alert"></p><button type="button" id="test">Test print</button><button class="main">Save settings</button></div>
    </form>
    <section class="box stack"><h2>Data and backup</h2>
      ${s.onSystemDrive ? '<div class="note bad">Your data is on the Windows drive. Installing Windows again can erase it. Keep backups on another drive.</div>' : ''}
      <div class="row"><div class="grow"><b>Data folder</b><br><span class="sel">${esc(s.dataDir)}</span></div><button id="openData">Open folder</button></div>
      <div class="row"><div class="grow"><b>Automatic backup folder</b><br><span class="sel">${esc(b.dir)}</span><br>${b.ok ? `<small>Last backup: ${esc(b.time)}</small>` : `<span class="err">Backup did not work. ${esc(b.error)}</span>`}</div><button id="bDir">Change</button><button id="bOpen">Open folder</button></div>
      <p class="soft">After a new Windows: install this software again. It finds the data folder by itself. A hard disk can also break, so sometimes copy a backup to a pen drive.</p>
      <div class="row wrap"><button id="bNow">Back up now</button><button id="bUsb">Copy backup to pen drive</button><button id="bBack" class="danger">Restore a backup</button></div></section>
    <small>Version ${esc(s.version)}</small></div></div>`;
  const form = $('#form');
  form.paper.value = s.paper;
  form.cardKind.value = s.cardKind;
  form.printer.value = s.printer;
  const save = async () => {
    $('.err', form).textContent = '';
    const f = Object.fromEntries(new FormData(form));
    await api.saveSettings({
      ...f, paper: Number(f.paper), vatRate: toNum(f.vatRate), copies: toNum(f.copies), cardMinOrder: toPaisa(f.cardMinOrder), cardMinVisits: toNum(f.cardMinVisits),
      cardValue: f.cardKind === 'fixed' ? toPaisa(f.cardValue) : toNum(f.cardValue), cardDays: toNum(f.cardDays), regularVisits: toNum(f.regularVisits),
    });
  };
  onSubmit(form, async () => { await save(); toast('Settings saved.'); go('settings'); });
  $('#test').onclick = guard(async () => { await save(); toast(`Test sent to ${await api.testPrint()}.`); });
  $('#openData').onclick = () => api.openFolder('data');
  $('#bOpen').onclick = () => api.openFolder('backup');
  const done = (r) => { if (!r) return; if (r.ok) toast('Backup saved.'); else toast(`Backup did not work. ${r.error}`, true); go('settings'); };
  $('#bNow').onclick = guard(async () => done(await api.backupNow()));
  $('#bDir').onclick = guard(async () => done(await api.changeBackupDir()));
  $('#bUsb').onclick = guard(async () => { const f = await api.backupElsewhere(); if (f) toast(`Saved: ${f}`); });
  $('#bBack').onclick = guard(async () => {
    const r = await api.chooseRestore();
    if (!r) return;
    const text = `This backup has ${r.orders} orders and ${r.customers} customers${r.lastOrder ? `, up to ${showDate(r.lastOrder)}` : ''}. It will replace what you have now. A copy of your present data is kept in the data folder.`;
    if (!await ask('Restore this backup?', text, 'Restore backup', true)) return;
    await api.restore(r.file);
    S.cart = emptyOrder();
    toast('Backup restored.');
    go('settings');
  });
}

// ---------- first start ----------
function setupPage(st) {
  const gb = (n) => `${(n / 1e9).toFixed(0)} GB free`;
  const sum = (x) => `${x.orders} orders, ${x.customers} customers${x.lastOrder ? `, last order ${showDate(x.lastOrder)}` : ''}`;
  const old = [...st.found.map((x) => ({ ...x, kind: 'data', title: x.company, where: x.dir })), ...st.backups.map((x) => ({ ...x, kind: 'backup', title: `${x.company}, backup of ${showDate(x.date)}`, where: x.file }))];
  const good = st.drives.filter((d) => d.free > 1e9);
  $('#app').innerHTML = `<div class="setup"><div class="box stack">${MARK}<h1>${old.length ? 'We found your old data' : 'Where should we keep your data?'}</h1>
    ${st.missing && !st.found.length ? `<div class="note bad">The data folder was not found: ${esc(st.missing)}. If it is on a drive that is not connected, connect it and open the software again.</div>` : ''}
    ${old.length ? `<div class="scroll">${old.map((x, i) => `<label class="choice"><input type="radio" name="old" value="${i}" ${i ? '' : 'checked'}><span><b>${esc(x.title)}</b><br>${esc(sum(x))}<br><small>${esc(x.where)}</small></span></label>`).join('')}</div>
      <button class="main go" id="useOld">Use this data</button><h2>Or start new</h2>` : '<p>Orders, customers and cards are kept here. Choose a drive that is not the Windows drive, so the data stays when Windows is installed again.</p>'}
    <div class="scroll">${good.map((d, i) => `<label class="choice"><input type="radio" name="drive" value="${esc(d.dir)}" ${i ? '' : 'checked'}><span><b>${esc(d.root)}</b> ${i || d.system ? '' : '<span class="tag good">Good choice</span>'}${d.system ? '<span class="tag warn">Windows drive, not safe</span>' : ''}</span><small>${gb(d.free)}</small></label>`).join('')}</div>
    <p class="err" role="alert"></p>
    <div class="row wrap"><button class="link" id="browse">Choose another folder</button><button class="link" id="have">I already have a data folder</button><span class="grow"></span><button class="${old.length ? '' : 'main'}" id="create">${old.length ? 'Start with empty data' : 'Start'}</button></div></div></div>`;
  const run = (fn) => async () => {
    try { if (await fn() !== false) await go('order'); } catch (e) { $('.setup .err').textContent = e.message; }
  };
  const chosen = () => $('[name=drive]:checked')?.value ?? (() => { throw new Error('Choose a drive or folder first.'); })();
  $('#create').onclick = run(() => api.createData(chosen()));
  $('#browse').onclick = run(async () => { const d = await api.browseNew(); return d ? api.createData(d) : false; });
  $('#have').onclick = run(async () => { const d = await api.browseExisting(); return d ? api.openExisting(d) : false; });
  if (old.length) {
    $('#useOld').onclick = run(() => {
      const x = old[$('[name=old]:checked').value];
      return x.kind === 'data' ? api.openExisting(x.dir) : api.restoreNew(x.file, chosen());
    });
  }
}

(async () => {
  try {
    const st = await api.start();
    if (st.ready) go('order'); else setupPage(st);
  } catch (e) {
    $('#app').innerHTML = `<div class="setup"><div class="box stack"><h1>The software could not open your data</h1><p>${esc(e.message)}</p><p>Your files were not changed. Close the software and open it again.</p></div></div>`;
  }
})();
