// Drives the real program like a cashier would. Uses throwaway folders, never your real data.
// node tests/ui.js [path to exe]   (pictures go to CREATGEO_SHOTS when it is set)
const { _electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const exe = process.argv[2];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'creatgeo-ui-'));
const shots = process.env.CREATGEO_SHOTS;
const d1 = path.join(tmp, 'drive1');
const d2 = path.join(tmp, 'drive2');
fs.mkdirSync(d1); fs.mkdirSync(d2);

let app, page;
const errors = [];
async function launch(profile) {
  app = await _electron.launch({
    executablePath: exe || require('electron'),
    args: [...(exe ? [] : [root]), `--user-data-dir=${path.join(tmp, profile)}`],
    env: { ...process.env, CREATGEO_DRIVES: `${d1};${d2}` },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await app.evaluate(({ shell, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1366, 728);
    global.opened = [];
    shell.openExternal = async (u) => { global.opened.push(u); };
    shell.openPath = async (u) => { global.opened.push(u); return ''; };
  });
}
const shot = async (n) => { if (shots) { await page.waitForTimeout(200); await page.screenshot({ path: path.join(shots, `${n}.png`) }); } };
const saveTo = (f) => app.evaluate(({ dialog }, x) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: x }); }, f);
const openFrom = (f) => app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [x] }); }, f);
const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const nav = (name) => btn(name, page.locator('nav')).click();
const toast = (t) => page.locator('.toast', { hasText: t }).first().waitFor();
const win = () => page.locator('.win');
const total = () => page.locator('#total').innerText();
const add = (label) => page.getByRole('button', { name: label, exact: true }).click();
const close = () => page.keyboard.press('Escape');

async function product(name, cat, sizes, image) {
  await btn('Add product').click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Category').fill(cat);
  for (let i = 0; i < sizes.length; i++) {
    if (i) await btn('Add another size').click();
    await page.getByLabel('Size', { exact: true }).nth(i).fill(sizes[i][0]);
    await page.getByLabel('Price in taka').nth(i).fill(String(sizes[i][1]));
  }
  if (image) { await page.locator('input[type=file]').setInputFiles(image); await page.locator('#prev img').waitFor(); }
  await btn('Save product').click();
  await toast('Product saved.');
  await page.locator('.list td', { hasText: name }).first().waitFor();
}

(async () => {
  // first start
  await launch('p1');
  await page.getByText('Where should we keep your data?').waitFor();
  await shot('01-setup');
  await btn('Start').click();
  await page.getByText('Your menu is empty').waitFor();
  await btn('Add product').click();
  await win().waitFor();
  await close();

  // products, with a picture
  const png = path.join(tmp, 'pizza.png');
  fs.copyFileSync(path.join(root, 'build', 'icon.png'), png);
  await product('Chicken Pizza', 'Pizza', [['8 inch', 450], ['12 inch', '৮৫০']], png);
  await product('Burger', 'Burger', [['', 200]]);
  await product('বিরিয়ানি', 'Rice', [['Half', 180], ['Full', 320]]);
  await product('Cold Coffee', 'Drinks', [['', 120.5]]);
  await btn('Add product').click();
  await btn('Save product').click();
  await page.getByText('Please write the product name.').waitFor();
  await close();
  await page.locator('tr', { hasText: 'Cold Coffee' }).getByText('Edit').click();
  await page.getByLabel('Price in taka').fill('120');
  await btn('Save product').click();
  await page.locator('tr', { hasText: 'Cold Coffee' }).getByText('৳120', { exact: true }).waitFor();
  await shot('02-products');

  // settings
  await nav('Settings');
  await page.getByLabel('Phone number').fill('01700-123456');
  await page.getByLabel('Address').fill('Mirpur 10, Dhaka');
  await page.getByLabel('Smallest order').fill('4000');
  await btn('Save settings').click();
  await page.getByText('cannot be below 5,000 taka').waitFor();
  await page.getByLabel('Smallest order').fill('5000');
  await btn('Save settings').click();
  await toast('Settings saved.');
  await shot('03-settings');

  // the order from the request: 8 inch parcel, 12 inch dine in, 3 burgers
  await nav('New order');
  await btn('Parcel', page.locator('#type')).click();
  await add('Add Chicken Pizza 8 inch');
  await btn('Dine in', page.locator('#type')).click();
  await add('Add Chicken Pizza 12 inch');
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Add Burger' }).click();
  assert.equal(await total(), '৳1,900');
  await page.getByLabel('Customer phone').fill('01711223344');
  await page.getByLabel('Customer name').fill('Abdur Rahim');
  await page.getByLabel('Customer address').fill('Dhanmondi');
  await page.getByLabel('Table or note').fill('Table 4');
  await page.getByLabel('Discount', { exact: true }).pressSequentially('10');
  assert.equal(await total(), '৳1,890');
  await btn('Discount in percent').click();
  assert.equal(await total(), '৳1,710');
  await page.getByLabel('Cash received').pressSequentially('1000');
  await page.getByText('৳710 short').waitFor();
  await btn('Place order and print').click();
  await toast('less than the total');
  await page.getByLabel('Cash received').fill('2000');
  await page.locator('#change', { hasText: '৳290' }).waitFor();
  await shot('04-order');
  await page.keyboard.press('F9');
  await page.getByText('Order saved, INV-000001').waitFor();
  await page.locator('#printState.bad').waitFor(); // this computer has no receipt printer
  await shot('05-done');
  await btn('See invoice').click();
  const inv = page.frameLocator('iframe');
  await inv.getByText('PARCEL').waitFor();
  const text = await inv.locator('body').innerText();
  for (const t of ['CreatGeo Restaurent', 'Mirpur 10', 'Abdur Rahim', 'DINE IN', 'Chicken Pizza (8 inch)', 'Discount 10%', 'Tk 1,710', 'Change', 'Table 4']) assert.ok(text.includes(t), t);
  assert.equal(await inv.locator('img').count(), 0);
  await shot('06-invoice');
  const pdf = path.join(tmp, 'inv.pdf');
  await saveTo(pdf);
  await btn('Save PDF').click();
  await toast('Saved:');
  assert.equal(fs.readFileSync(pdf).subarray(0, 4).toString(), '%PDF');
  if (shots) fs.copyFileSync(pdf, path.join(shots, 'invoice.pdf'));
  await close();

  // big order makes a card
  await page.getByLabel('Customer phone').pressSequentially('01711223344');
  await page.getByText('1 order, ৳1,710 spent').waitFor();
  assert.equal(await page.getByLabel('Customer name').inputValue(), 'Abdur Rahim');
  await add('Add Chicken Pizza 12 inch');
  await page.getByLabel('Quantity').fill('6');
  await page.getByLabel('Quantity').press('Enter');
  assert.equal(await total(), '৳5,100');
  await btn('Mobile Banking').click();
  await btn('Place order and print').click();
  await btn('Make card').click();
  await btn('Make card', win()).click();
  await page.locator('.win canvas').waitFor();
  await shot('07-card');
  const cardPng = path.join(tmp, 'card.png');
  await saveTo(cardPng);
  await btn('Download').click();
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('card.png')));
  assert.ok(fs.statSync(cardPng).size > 20000);
  if (shots) fs.copyFileSync(cardPng, path.join(shots, 'card.png'));
  await app.evaluate(async ({ clipboard }) => { global.before = {};
    for (const i of await clipboard.read()) for (const k of i.types) if (['text/plain', 'text/html', 'image/png'].includes(k)) global.before[k] = await i.getType(k); });
  await btn('Send on WhatsApp').click();
  await toast('Card copied');
  const url = (await app.evaluate(() => global.opened)).at(-1);
  assert.match(url, /^https:\/\/wa\.me\/8801711223344\?text=/);
  assert.ok(await app.evaluate(({ clipboard }) => clipboard.has('image/png')));
  // give back what was copied on this computer before the test
  await app.evaluate(async ({ clipboard, ClipboardItem }) => { if (Object.keys(global.before).length) await clipboard.write([new ClipboardItem(global.before)]); else clipboard.clear(); });
  await close();
  const number = await page.evaluate(async () => (await window.pos.call('vouchers', '')).data[0].number);

  // use the card
  await page.getByRole('button', { name: 'Add Burger' }).click();
  await btn('Coupon card', page.locator('.pay')).click();
  await page.getByLabel('Card number').pressSequentially(number);
  await page.getByLabel('Name on the card').fill('Karim');
  await btn('Check and use').click();
  await page.getByText('Card number and name do not match.').waitFor();
  await shot('08-wrong-card');
  await page.getByLabel('Name on the card').fill('abdur rahim');
  await btn('Check and use').click();
  await toast('Card is correct');
  assert.equal(await total(), '৳180');
  assert.equal(await page.getByLabel('Customer phone').inputValue(), '01711223344');
  await shot('09-card-used');
  await btn('Remove').click();
  assert.equal(await total(), '৳200');
  await btn('Coupon card', page.locator('.pay')).click();
  await page.getByLabel('Card number').fill(number);
  await btn('Check and use').click();
  await toast('Card is correct');
  await btn('Card', page.locator('#payBy')).click();
  await btn('Place order and print').click();
  await page.getByText('Order saved, INV-000003').waitFor();
  await close();

  // cart buttons
  await page.getByRole('button', { name: 'Add Burger' }).click();
  await btn('One more').click();
  assert.equal(await total(), '৳400');
  await btn('One less').click();
  await btn('Parcel', page.locator('.line')).click();
  await page.getByRole('button', { name: 'Add Burger' }).click();
  assert.equal(await page.locator('.line').count(), 2);
  await btn('Parcel', page.locator('.line').nth(1)).click();
  assert.equal(await page.locator('.line').count(), 1, 'same item and type joins into one line');
  await nav('Orders'); await nav('New order');
  assert.equal(await total(), '৳400', 'an open order is kept when changing page');
  await btn('Clear order').click();
  await btn('Clear order', win()).click();
  await page.getByText('Click a food to add it here.').waitFor();
  await btn('Rice').click();
  assert.equal(await page.locator('.tile').count(), 1);
  await btn('All').click();
  await page.getByLabel('Search food').fill('pizza');
  assert.equal(await page.locator('.tile').count(), 1);
  await page.getByLabel('Search food').fill('');

  // orders page and cancelling
  await nav('Orders');
  await page.locator('.facts', { hasText: '৳6,990' }).waitFor();
  await shot('10-orders');
  await page.locator('tr', { hasText: 'INV-000003' }).getByText('Open').click();
  await btn('Cancel order').click();
  await btn('Cancel order', win()).click();
  await page.locator('tr', { hasText: 'INV-000003' }).getByText('Cancelled').waitFor();
  await page.locator('.facts', { hasText: '৳6,810' }).waitFor();
  await page.getByLabel('Search orders').fill('000001');
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);

  // customers
  await nav('Customers');
  await btn('Add customer').click();
  await page.getByLabel('Name', { exact: true }).fill('Karim');
  await page.getByLabel('Phone').fill('01711223344');
  await btn('Save customer').click();
  await page.getByText('already saved for Abdur Rahim').waitFor();
  await page.getByLabel('Phone').fill('01811223344');
  await btn('Save customer').click();
  await page.locator('td', { hasText: 'Karim' }).waitFor();
  await shot('11-customers');
  await page.locator('tr', { hasText: 'Abdur Rahim' }).getByText('Orders').click();
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 3);

  // cards page
  await nav('Coupon cards');
  await page.getByLabel('Search cards').fill(number.slice(0, 8));
  await page.locator('tbody tr', { hasText: 'Abdur Rahim' }).waitFor();
  await shot('12-cards');
  await btn('Open').click();
  await btn('Block card').click();
  await btn('Block card', win()).click();
  await btn('Unblock card').waitFor();
  await btn('Unblock card').click();
  await btn('Block card').waitFor();
  await close();

  // delete a product
  await nav('Products');
  await page.locator('tr', { hasText: 'Cold Coffee' }).getByText('Delete').click();
  await btn('Delete', win()).click();
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 3);

  // backup, then restore it over newer data
  await nav('Settings');
  await btn('Back up now').click();
  await toast('Backup saved.');
  const bdir = path.join(d2, 'CreatGeo Restaurent Backup');
  const bdir1 = fs.existsSync(bdir) ? bdir : path.join(d1, 'CreatGeo Restaurent Backup');
  const bfile = path.join(bdir1, fs.readdirSync(bdir1).find((f) => f.endsWith('.db')));
  const keep = path.join(tmp, 'usb');
  fs.mkdirSync(keep);
  await openFrom(keep);
  await btn('Copy backup to pen drive').click();
  await toast('Saved:');
  const usb = path.join(keep, path.basename(bfile));
  await page.evaluate(() => window.pos.call('saveCustomer', { name: 'After Backup', phone: '01999999999' }));
  await openFrom(usb);
  await btn('Restore a backup').click();
  await page.getByText('2 customers').waitFor();
  await btn('Restore backup').click();
  await toast('Backup restored.');
  const count = async () => page.evaluate(async () => (await window.pos.call('customers', '')).data.length);
  assert.equal(await count(), 2);
  await btn('Test print').click();
  await toast('No receipt printer is chosen');
  for (const b of await page.getByRole('button', { name: 'Open folder' }).all()) await b.click();

  // a shop that buys the software changes its own name, number and address everywhere
  await page.getByLabel('Company name').fill('Dhaka Grill & Cafe');
  await page.getByLabel('Phone number').fill('01555-000111');
  await page.getByLabel('Address').fill('Banani, Dhaka');
  await btn('Save settings').click();
  await page.locator('nav .shop', { hasText: 'Dhaka Grill & Cafe' }).waitFor();
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle()), 'Dhaka Grill & Cafe');
  const newInv = await page.evaluate(async () => (await window.pos.call('invoiceHtml', 1)).data);
  for (const x of ['Dhaka Grill', '01555-000111', 'Banani']) assert.ok(newInv.includes(x), x);
  assert.ok(!newInv.includes('CreatGeo') && !newInv.includes('Mirpur'));
  await nav('Coupon cards');
  await btn('Open').click();
  await page.locator('.win canvas').waitFor();
  await shot('15-new-name-card');
  await close();

  // small screen must not hide the order button
  await nav('New order');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 640));
  await page.waitForFunction(() => window.innerHeight === 640);
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Add Burger' }).click();
  await shot('13-small');
  const box = await page.locator('#place').boundingBox();
  assert.ok(box.y + box.height <= 641, `order button is cut off at ${box.y + box.height}`);
  await app.close();

  // same computer again: opens straight away
  await launch('p1');
  await page.locator('.tiles').waitFor();
  await app.close();

  // Windows installed again: the program remembers nothing but finds the data
  await launch('p2');
  await page.getByText('We found your old data').waitFor();
  await shot('14-found');
  await btn('Use this data').click();
  await page.locator('.tile').first().waitFor();
  assert.equal(await count(), 2);
  await app.close();

  // data folder gone: start from the backup
  for (const d of [d1, d2]) fs.rmSync(path.join(d, 'CreatGeo Restaurent Data'), { recursive: true, force: true });
  await launch('p3');
  await page.getByText('backup of').first().waitFor();
  await btn('Use this data').click();
  await page.locator('.tile').first().waitFor();
  assert.equal(await count(), 2);
  await app.close();

  assert.deepEqual(errors, []);
  console.log('ALL UI CHECKS PASSED');
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
})().catch(async (e) => {
  console.error(e.stack, '\npage errors:', errors);
  await shot('failed').catch(() => {});
  await app?.close().catch(() => {});
  process.exit(1);
});
