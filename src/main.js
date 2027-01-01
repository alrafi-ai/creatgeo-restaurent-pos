const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, ClipboardItem, Menu } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { Store, UserError, inspect, localDate } = require('./store');
const { invoiceHtml, cardHtml } = require('./invoice');

const DATA_FOLDER = 'CreatGeo Restaurent Data';
const BACKUP_FOLDER = 'CreatGeo Restaurent Backup';
const DB_NAME = 'creatgeo.db';

let win = null;
let store = null;
let backupState = { ok: null, file: '', time: '', error: '' };

const fail = (m) => { throw new UserError(m); };
const need = () => store ?? fail('Choose where to keep the data first.');
const configFile = () => path.join(app.getPath('userData'), 'config.json');
const dataDir = () => path.dirname(need().file);

function readConfig() {
  try { return JSON.parse(fs.readFileSync(configFile(), 'utf8')); } catch { return {}; }
}
function writeConfig(c) {
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify(c, null, 2));
}

// ---------- drives and data location ----------
function fixedDriveLetters() {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object { $_.DeviceID }'],
    { windowsHide: true, timeout: 15000 }, (err, out) => resolve(err ? null : out.match(/[A-Z]:/g)));
  });
}

async function drives() {
  const system = (process.env.SystemDrive || 'C:').toUpperCase();
  let roots;
  if (process.env.CREATGEO_DRIVES) roots = process.env.CREATGEO_DRIVES.split(';'); // used by the tests
  else roots = ((await fixedDriveLetters()) || [system]).map((d) => `${d}\\`);
  return roots.flatMap((root) => {
    try {
      const st = fs.statfsSync(root);
      return [{ root, free: st.bavail * st.bsize, system: root.toUpperCase().startsWith(system) && root.length <= 3 }];
    } catch { return []; }
  }).sort((a, b) => a.system - b.system || b.free - a.free);
}

// After Windows is installed again the program forgets its folder, so look for it on every drive.
function findData(list) {
  const found = [];
  const backups = [];
  for (const { root } of list) {
    let names = [];
    try { names = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { /* unreadable */ }
    for (const base of [root, ...names.map((n) => path.join(root, n))]) {
      const file = path.join(base, DATA_FOLDER, DB_NAME);
      if (fs.existsSync(file)) {
        const info = inspect(file);
        if (info) found.push({ dir: path.dirname(file), ...info });
      }
      try {
        const dir = path.join(base, BACKUP_FOLDER);
        const byShop = {};
        for (const f of fs.readdirSync(dir)) {
          const m = f.match(/^creatgeo-([0-9a-f]+)-(\d{4}-\d\d-\d\d)\.db$/);
          if (m && (!byShop[m[1]] || byShop[m[1]].date < m[2])) byShop[m[1]] = { date: m[2], file: path.join(dir, f) };
        }
        for (const b of Object.values(byShop)) {
          const info = inspect(b.file);
          if (info) backups.push({ ...b, ...info });
        }
      } catch { /* no backup folder here */ }
    }
  }
  return { found, backups };
}

async function openData(dir, restoreFrom) {
  const file = path.join(dir, DB_NAME);
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (restoreFrom) {
      if (fs.existsSync(file)) fail('This folder already has data. Open that data instead.');
      fs.copyFileSync(restoreFrom, file);
    }
    store = new Store(file);
  } catch (e) {
    if (e instanceof UserError) throw e;
    fail(`This folder cannot be used: ${e.message}`);
  }
  writeConfig({ dataDir: dir });
  if (!store.settings().backupDir) {
    const sameDrive = (r) => dir.toLowerCase().startsWith(r.toLowerCase());
    const other = (await drives()).find((d) => !sameDrive(d.root) && d.free > 500e6);
    store.saveSettings({ backupDir: other ? path.join(other.root, BACKUP_FOLDER) : path.join(dir, 'Backups') });
  }
  backup();
}

function backup() {
  if (!store) return backupState;
  try {
    const file = store.backupTo(store.settings().backupDir);
    backupState = { ok: true, file, time: new Date().toLocaleString('en-GB'), error: '' };
  } catch (e) {
    backupState = { ...backupState, ok: false, error: e.message };
  }
  return backupState;
}

// ---------- printing ----------
const VIRTUAL = /pdf|xps|onenote|fax/i;

async function printers() {
  const list = await win.webContents.getPrintersAsync();
  return list.filter((p) => !VIRTUAL.test(p.name)).map((p) => ({ name: p.name, label: p.displayName || p.name }));
}

async function withPage(html, fn) {
  const w = new BrowserWindow({ show: false, width: 800, height: 900, webPreferences: { sandbox: true, javascript: true } });
  try {
    await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    return await fn(w.webContents);
  } finally {
    w.destroy();
  }
}

async function receiptSize(wc, paper) {
  const px = await wc.executeJavaScript('Math.ceil(document.body.getBoundingClientRect().height)');
  return { width: paper * 1000, height: Math.max(60000, Math.ceil((px * 25.4) / 96 + 4) * 1000) }; // microns
}

function sendToPrinter(wc, options, timeout) {
  return new Promise((resolve, reject) => {
    const timer = timeout && setTimeout(() => reject(new UserError('The printer is not responding. Check that it is on and connected.')), timeout);
    wc.print(options, (ok, reason) => {
      clearTimeout(timer);
      if (ok) resolve(true);
      else if (/cancel/i.test(reason || '')) resolve(false);
      else reject(new UserError(`Could not print (${reason || 'unknown reason'}). Check the printer.`));
    });
  });
}

async function printReceipt(order) {
  const s = need().settings();
  const list = await printers();
  let name = s.printer;
  if (name && !list.some((p) => p.name === name)) fail(`Printer "${name}" was not found. Connect it or choose another in Settings.`);
  if (!name) {
    if (list.length !== 1) fail('No receipt printer is chosen. Go to Settings and choose your POS printer.');
    name = list[0].name;
  }
  await withPage(invoiceHtml(order, s), async (wc) => sendToPrinter(wc, {
    silent: true, deviceName: name, copies: s.copies, printBackground: true,
    margins: { marginType: 'none' }, pageSize: await receiptSize(wc, s.paper),
  }, 30000));
  return name;
}

function sampleOrder() {
  const d = new Date();
  return {
    no: 'TEST PRINT', status: 'paid', created_at: `${localDate(d)} ${d.toTimeString().slice(0, 8)}`,
    customer_name: 'Customer Name', customer_phone: '01700000000', customer_address: '', note: '',
    items: [{ name: 'Pizza', label: '8 inch', qty: 1, price: 10000, type: 'parcel' }, { name: 'Burger', label: '', qty: 3, price: 10000, type: 'dine' }],
    subtotal: 40000, coupon: 0, given: 0, discount: 0, vat: 0, vat_rate: 0, total: 40000, pay_method: 'Cash', received: 50000, voucher_number: '',
  };
}

// ---------- files ----------
const pngBuffer = (dataUrl) => {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl) ?? fail('The card picture could not be made.');
  return Buffer.from(m[1], 'base64');
};
const safeName = (s) => s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'card';

async function chooseFolder(title) {
  const r = await dialog.showOpenDialog(win, { title, properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
}

// ---------- everything the screen is allowed to ask for ----------
const handlers = {
  async start() {
    const cfg = readConfig();
    if (!store && cfg.dataDir && fs.existsSync(path.join(cfg.dataDir, DB_NAME))) await openData(cfg.dataDir);
    if (store) return { ready: true };
    const list = await drives();
    return {
      ready: false, missing: cfg.dataDir || '', ...findData(list),
      drives: list.map((d) => ({ ...d, dir: path.join(d.root, DATA_FOLDER) })),
    };
  },
  async createData(dir) {
    if (fs.existsSync(path.join(dir, DB_NAME))) fail('This folder already has data. Open that data instead.');
    await openData(dir);
  },
  async openExisting(dir) {
    if (!inspect(path.join(dir, DB_NAME))) fail('No CreatGeo Restaurent data was found in this folder.');
    await openData(dir);
  },
  async browseNew() {
    const base = await chooseFolder('Choose where to keep the data');
    return base && (path.basename(base) === DATA_FOLDER ? base : path.join(base, DATA_FOLDER));
  },
  async browseExisting() {
    const base = await chooseFolder(`Choose the "${DATA_FOLDER}" folder`);
    if (!base) return null;
    return fs.existsSync(path.join(base, DB_NAME)) ? base : path.join(base, DATA_FOLDER);
  },
  async restoreNew(backupFile, dir) {
    if (!inspect(backupFile)) fail('This backup file cannot be read.');
    await openData(dir, backupFile);
  },

  settings: () => ({ ...need().settings(), dataDir: dataDir(), version: app.getVersion(), onSystemDrive: dataDir().toUpperCase().startsWith((process.env.SystemDrive || 'C:').toUpperCase()) }),
  saveSettings: (s) => { delete s.backupDir; return need().saveSettings(s); },
  printers,

  products: () => need().products(),
  saveProduct: (p) => need().saveProduct(p),
  deleteProduct: (id) => need().deleteProduct(id),
  customers: (q) => need().customers(q),
  saveCustomer: (c) => need().saveCustomer(c),
  placeOrder: (o) => need().placeOrder(o),
  order: (id) => need().order(id),
  orders: (f) => need().orders(f),
  cancelOrder: (id) => need().cancelOrder(id),
  eligibleOrders: () => need().eligibleOrders(),
  createVoucher: (v) => need().createVoucher(v),
  voucher: (id) => need().voucher(id),
  vouchers: (q) => need().vouchers(q),
  setVoucherBlocked: (id, b) => need().setVoucherBlocked(id, b),
  checkVoucher: (n, name) => need().checkVoucher(n, name),

  invoiceHtml: (id) => invoiceHtml(need().order(id), need().settings()),
  printInvoice: (id) => printReceipt(need().order(id)),
  testPrint: () => printReceipt(sampleOrder()),
  async saveInvoicePdf(id) {
    const order = need().order(id);
    const s = store.settings();
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), `${order.no}.pdf`), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (r.canceled) return null;
    const pdf = await withPage(invoiceHtml(order, s), async (wc) => {
      const size = await receiptSize(wc, s.paper);
      return wc.printToPDF({ printBackground: true, margins: { top: 0, bottom: 0, left: 0, right: 0 }, pageSize: { width: size.width / 25400, height: size.height / 25400 } });
    });
    fs.writeFileSync(r.filePath, pdf);
    return r.filePath;
  },

  async saveCard(dataUrl, name) {
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), `${safeName(name)}.png`), filters: [{ name: 'Picture', extensions: ['png'] }] });
    if (r.canceled) return null;
    fs.writeFileSync(r.filePath, pngBuffer(dataUrl));
    return r.filePath;
  },
  printCard(dataUrl) {
    pngBuffer(dataUrl);
    return withPage(cardHtml(dataUrl), (wc) => sendToPrinter(wc, { silent: false, printBackground: true }));
  },
  async whatsappCard(dataUrl, phone, text) {
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([pngBuffer(dataUrl)], { type: 'image/png' }) })]);
    const d = String(phone).replace(/\D/g, '');
    await shell.openExternal(`https://wa.me/${/^01\d{9}$/.test(d) ? `88${d}` : d}?text=${encodeURIComponent(text)}`);
  },

  backupInfo: () => ({ ...backupState, dir: need().settings().backupDir }),
  backupNow: () => { need(); return backup(); },
  async backupElsewhere() {
    const dir = await chooseFolder('Choose a folder or pen drive for the backup copy');
    return dir && need().backupTo(dir);
  },
  async changeBackupDir() {
    const base = await chooseFolder('Choose where automatic backups are kept');
    if (!base) return null;
    need().saveSettings({ backupDir: path.basename(base) === BACKUP_FOLDER ? base : path.join(base, BACKUP_FOLDER) });
    return backup();
  },
  openFolder: (which) => shell.openPath(which === 'backup' ? need().settings().backupDir : dataDir()),
  async chooseRestore() {
    const r = await dialog.showOpenDialog(win, { title: 'Choose a backup file', defaultPath: need().settings().backupDir, properties: ['openFile'], filters: [{ name: 'Backup', extensions: ['db'] }] });
    if (r.canceled) return null;
    const info = inspect(r.filePaths[0]) ?? fail('This is not a CreatGeo Restaurent backup file, or it is damaged.');
    return { file: r.filePaths[0], ...info };
  },
  restore(from) {
    if (!inspect(from)) fail('This backup file cannot be read.');
    const { file } = need();
    const { backupDir } = store.settings();
    const keep = path.join(path.dirname(file), `before-restore-${Date.now()}.db`);
    const incoming = `${file}.incoming`;
    fs.copyFileSync(from, incoming); // copy first, so a failed copy changes nothing
    store.close();
    store = null;
    try {
      fs.renameSync(file, keep);
      fs.renameSync(incoming, file);
      store = new Store(file);
      store.saveSettings({ backupDir });
    } catch (e) {
      try { store?.close(); } catch { /* not open */ }
      if (fs.existsSync(keep)) { fs.rmSync(file, { force: true }); fs.renameSync(keep, file); }
      store = new Store(file);
      fail(`Restore did not work, your data is unchanged. ${e.message}`);
    }
  },
};

ipcMain.handle('call', async (_e, name, args) => {
  try {
    if (!Object.hasOwn(handlers, name)) throw new Error(`Unknown request: ${name}`);
    return { ok: true, data: await handlers[name](...args) };
  } catch (e) {
    if (!(e instanceof UserError)) console.error(name, e);
    return { ok: false, error: e instanceof UserError ? e.message : `Something went wrong: ${e.message}` };
  }
});

// ---------- app start and stop ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    win = new BrowserWindow({
      width: 1366, height: 768, minWidth: 1024, minHeight: 640, show: false, backgroundColor: '#eef3f0',
      title: 'CreatGeo Restaurent',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.once('ready-to-show', () => { if (!process.env.CREATGEO_DRIVES) win.maximize(); win.show(); });
    win.on('closed', () => { win = null; });
    win.loadFile(path.join(__dirname, 'ui', 'index.html'));
    setInterval(backup, 60 * 60 * 1000);
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    if (!store) return;
    backup();
    store.close();
    store = null;
  });
}
