const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const BACKEND_DIR = path.join(ROOT, 'backend');
const FRONTEND_DIR = path.join(ROOT, 'frontend');
const BACKEND_URL = 'http://localhost:5001';
const FRONTEND_URL = 'http://127.0.0.1:5174';
const E2E_API_KEY = 'e2e-test-api-key';
const E2E_MONGO_URI = 'mongodb://localhost:27017/su_takip_db_e2e';
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/opt/google/chrome/chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].filter(Boolean);
const CHROME_PATH = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate));
const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'yigit-su-panel-e2e-'));
const E2E_BACKUP_DIR = path.join(TEMP_DIR, 'backups');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const api = async (urlPath, options = {}) => {
  const response = await fetch(`${BACKEND_URL}${urlPath}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': E2E_API_KEY,
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new Error(`API ${options.method || 'GET'} ${urlPath} failed (${response.status}): ${text}`);
  }
  return body;
};

const waitForUrl = async (url, label, timeoutMs = 20000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Server is still starting.
    }
    await sleep(250);
  }
  throw new Error(`${label} did not become ready at ${url}`);
};

const resetDatabase = () => {
  const result = spawnSync(process.execPath, ['scripts/reset-e2e-db.js'], {
    cwd: BACKEND_DIR,
    env: { ...process.env, MONGO_URI: E2E_MONGO_URI },
    encoding: 'utf8'
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.status !== 0) {
    throw new Error('E2E database reset failed.');
  }
};

const startProcess = (label, command, args, options) => {
  const child = spawn(command, args, {
    ...options,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  let output = '';
  const collect = (chunk) => {
    output += chunk.toString();
    if (output.length > 20000) output = output.slice(-20000);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  child.getOutput = () => output;
  child.label = label;
  return child;
};

const stopProcess = async (child) => {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill();
  });
};

const waitForText = async (page, text, timeout = 10000) => {
  await page.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout });
};

const waitForToast = async (page, role, text, timeout = 10000) => {
  const toast = page.getByRole(role).filter({ hasText: text }).first();
  await toast.waitFor({ state: 'visible', timeout });
};

const closeToastIfVisible = async (page) => {
  const toast = page.locator('[role="status"], [role="alert"]').first();
  if (await toast.count()) {
    await toast.waitFor({ state: 'hidden', timeout: 6000 }).catch(() => {});
  }
};

const seedData = async () => {
  const product = await api('/api/products', {
    method: 'POST',
    body: JSON.stringify({
      name: 'E2E Su',
      category: 'Su',
      stock: 10,
      unitPrice: 10,
      salePrice: 20
    })
  });
  const customer = await api('/api/customers', {
    method: 'POST',
    body: JSON.stringify({
      name: 'E2E Musteri',
      phone: '5550000000',
      address: 'E2E Adres',
      note: ''
    })
  });
  return { product, customer };
};

const getProduct = async (productId) => {
  const products = await api('/api/products');
  return products.find((product) => product._id === productId);
};

const runTests = async (page, seed) => {
  const results = [];
  const test = async (name, fn) => {
    const started = Date.now();
    try {
      await fn();
      results.push({ name, ok: true });
      console.log(`PASS ${name} (${Date.now() - started}ms)`);
    } catch (error) {
      results.push({ name, ok: false, error });
      console.error(`FAIL ${name}: ${error.message}`);
      await page.screenshot({ path: path.join(TEMP_DIR, `failed-${results.length}.png`), fullPage: true }).catch(() => {});
    }
  };

  await test('all main pages load without runtime errors', async () => {
    const pages = [
      ['/orders', 'Sipariş Yönetimi'],
      ['/customers', 'Müşteriler'],
      ['/products', 'Ürün Yönetimi'],
      ['/debts', 'Borç Takip Listesi'],
      ['/finance', 'Finansal Durum'],
      ['/reports', 'Raporlar']
    ];
    for (const [route, heading] of pages) {
      await page.goto(`${FRONTEND_URL}${route}`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { name: heading, exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });
    }
    await closeToastIfVisible(page);
  });

  await test('browser and server use Europe/Istanbul timezone and server date', async () => {
    const serverTime = await api('/api/system/time');
    assert.equal(serverTime.timezoneOffsetMinutes, -180);
    const browserOffset = await page.evaluate(() => new Date().getTimezoneOffset());
    assert.equal(browserOffset, -180);

    await page.goto(`${FRONTEND_URL}/orders`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Sipariş Gir/ }).click();
    const modal = page.locator('div.fixed.inset-0').filter({ hasText: 'Müşteri Ara' }).first();
    await modal.waitFor({ state: 'visible' });
    const dateInput = modal.locator('input[type="date"]').first();
    assert.equal(await dateInput.inputValue(), serverTime.date);
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden', timeout: 10000 });
  });

  await test('customer form rejects whitespace-only name and phone', async () => {
    await page.goto(`${FRONTEND_URL}/customers`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Müşteri Ekle/ }).click();
    await page.getByPlaceholder('Ad Soyad').fill('   ');
    await page.getByPlaceholder('Telefon').fill('   ');
    await page.getByRole('button', { name: 'Kaydet' }).click();
    await waitForToast(page, 'alert', 'Lütfen ad ve telefon alanını doldurunuz');
    await closeToastIfVisible(page);
  });

  await test('product form accepts decimal unit and sale prices', async () => {
    await page.goto(`${FRONTEND_URL}/products`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Yeni Ürün Ekle/ }).click();
    const form = page.locator('form').filter({ hasText: 'Ürün Adı' }).first();
    const inputs = form.locator('input');
    await inputs.nth(0).fill('E2E Ondalik Urun');
    await inputs.nth(1).fill('5');
    await inputs.nth(2).fill('12.50');
    await inputs.nth(3).fill('15.75');
    const [priceRequest] = await Promise.all([
      page.waitForRequest((request) => request.url().endsWith('/api/products') && request.method() === 'POST', { timeout: 10000 }),
      form.getByRole('button', { name: 'Kaydet' }).click()
    ]);
    const payload = priceRequest.postDataJSON();
    assert.equal(payload.unitPrice, 12.5);
    assert.equal(payload.salePrice, 15.75);
    await waitForToast(page, 'status', 'Ürün ekleme başarılı');
    await waitForText(page, 'E2E Ondalik Urun');
    await waitForText(page, '15.75');
    await closeToastIfVisible(page);
  });

  await test('finance expense modal has category-first order, new categories, editable date, optional note', async () => {
    const serverTime = await api('/api/system/time');
    await page.goto(`${FRONTEND_URL}/finance`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Gider Ekle/ }).click();
    const modal = page.locator('div.fixed.inset-0').filter({ hasText: 'Yeni Gider Ekle' }).first();
    await modal.waitFor({ state: 'visible' });

    const options = await modal.locator('select option').allTextContents();
    assert.ok(options.includes('Benzin'), 'Benzin kategorisi yok');
    assert.ok(options.includes('Muhasebe'), 'Muhasebe kategorisi yok');

    const controlOrder = await modal.locator('select, input').evaluateAll((elements) =>
      elements.map((element) => `${element.tagName.toLowerCase()}:${element.getAttribute('type') || ''}`)
    );
    assert.deepEqual(controlOrder.slice(0, 3), ['select:', 'input:number', 'input:text']);
    const dateInput = modal.locator('input[type="date"]');
    assert.equal(await dateInput.count(), 1, 'Yeni gider modalında tarih alanı olmalı');
    assert.equal(await dateInput.inputValue(), serverTime.date);
    assert.equal(await dateInput.getAttribute('max'), serverTime.date);

    await modal.getByRole('button', { name: 'Kaydet' }).click();
    await waitForToast(page, 'alert', 'Lütfen geçerli gider bilgileri giriniz');
    await closeToastIfVisible(page);

    await modal.locator('select').selectOption('Muhasebe');
    await modal.locator('input[type="number"]').fill('125.50');
    await dateInput.fill('2999-01-01');
    await modal.getByRole('button', { name: 'Kaydet' }).click();
    await waitForToast(page, 'alert', 'Gelecek bir tarih seçilemez');
    await closeToastIfVisible(page);
    await dateInput.fill(serverTime.date);
    const [expenseRequest] = await Promise.all([
      page.waitForRequest((request) => request.url().endsWith('/api/expenses') && request.method() === 'POST', { timeout: 10000 }),
      modal.getByRole('button', { name: 'Kaydet' }).click()
    ]);
    assert.equal(expenseRequest.postDataJSON().date, serverTime.date);
    await waitForToast(page, 'status', 'Gider ekleme başarılı');
    await modal.waitFor({ state: 'hidden', timeout: 10000 });
    await page.locator('span').filter({ hasText: /^Muhasebe$/ }).first().waitFor({ state: 'visible', timeout: 10000 });
    await closeToastIfVisible(page);

    await page.getByRole('button', { name: /Gider Ekle/ }).click();
    const modal2 = page.locator('div.fixed.inset-0').filter({ hasText: 'Yeni Gider Ekle' }).first();
    await modal2.locator('select').selectOption('Benzin');
    await modal2.locator('input[type="number"]').fill('50');
    await modal2.locator('input[type="text"]').fill('Benzin fişi');
    await modal2.getByRole('button', { name: 'Kaydet' }).click();
    await waitForToast(page, 'status', 'Gider ekleme başarılı');
    await modal2.waitFor({ state: 'hidden', timeout: 10000 });
    await page.locator('span').filter({ hasText: /^Benzin fişi$/ }).first().waitFor({ state: 'visible', timeout: 10000 });
    await closeToastIfVisible(page);
  });

  await test('order modal allows editable date with future cap, delivery decreases stock, debt payment is prefilled and editable', async () => {
    const serverTime = await api('/api/system/time');
    await page.goto(`${FRONTEND_URL}/orders`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Sipariş Gir/ }).click();
    const modal = page.locator('div.fixed.inset-0').filter({ hasText: 'Müşteri Ara' }).first();
    await modal.waitFor({ state: 'visible' });
    const dateInput = modal.locator('input[type="date"]').first();
    assert.equal(await dateInput.isDisabled(), false, 'Sipariş tarihi düzenlenebilir olmalı');
    assert.equal(await dateInput.inputValue(), serverTime.date);
    assert.equal(await dateInput.getAttribute('max'), serverTime.date);

    await modal.getByPlaceholder('Müşteri adı yazın...').fill('E2E Musteri');
    await modal.getByText('E2E Musteri', { exact: true }).first().click();
    await modal.locator('select').first().selectOption({ label: 'E2E Su' });
    await modal.getByPlaceholder('Adet').fill('2');
    await modal.getByPlaceholder('Fiyat').waitFor({ state: 'visible' });
    await sleep(100);
    assert.equal(await modal.getByPlaceholder('Fiyat').inputValue(), '20');
    await modal.getByRole('button', { name: /SEPETE EKLE/ }).click();
    await waitForText(modal, 'Sepetim');
    await waitForText(modal, '40');
    const [orderRequest] = await Promise.all([
      page.waitForRequest((request) => request.url().endsWith('/api/orders') && request.method() === 'POST', { timeout: 10000 }),
      modal.getByRole('button', { name: /SEPETİ ONAYLA/ }).click()
    ]);
    assert.equal(orderRequest.postDataJSON().date, serverTime.date);
    await waitForToast(page, 'status', 'Sipariş girme başarılı');
    await modal.waitFor({ state: 'hidden', timeout: 10000 });
    await waitForText(page, 'E2E Musteri');
    await closeToastIfVisible(page);

    const beforeDelivery = await getProduct(seed.product._id);
    assert.equal(beforeDelivery.stock, 10, 'Teslimattan önce stok düşmemeli');

    const orderRow = page.locator('tr').filter({ hasText: 'E2E Musteri' }).first();
    await orderRow.getByRole('button', { name: /Teslim Et/ }).click();
    const paymentModal = page.locator('div.fixed.inset-0').filter({ hasText: 'Ödeme Yöntemi Seçiniz' }).first();
    await paymentModal.waitFor({ state: 'visible' });
    await paymentModal.getByRole('button', { name: /Borç/ }).click();
    await waitForToast(page, 'status', 'Cariler sekmesine yönlendiriliyor');
    await page.waitForURL('**/debts', { timeout: 10000 });

    const afterDelivery = await getProduct(seed.product._id);
    assert.equal(afterDelivery.stock, 8, 'Teslimatta stok 2 azalmalı');

    const debtRow = page.locator('tr').filter({ hasText: 'E2E Musteri' }).first();
    await debtRow.waitFor({ state: 'visible', timeout: 10000 });
    assert.match(await debtRow.innerText(), /40/);
    await debtRow.getByRole('button', { name: /Tahsilat/ }).click();
    const payModal = page.locator('div.fixed.inset-0').filter({ hasText: 'Tahsilat Girişi' }).first();
    await payModal.waitFor({ state: 'visible' });
    const amountInput = payModal.locator('input[type="number"]').first();
    assert.equal(await amountInput.inputValue(), '40', 'Tahsilat tutarı toplam borçla dolu gelmeli');
    await amountInput.fill('10');
    assert.equal(await amountInput.inputValue(), '10');
    await payModal.getByRole('button', { name: 'ONAYLA' }).click();
    await waitForToast(page, 'status', 'Tahsilat girişi başarılı');
    await closeToastIfVisible(page);
    await page.waitForFunction(() => {
      const row = [...document.querySelectorAll('tr')].find((tr) => tr.textContent.includes('E2E Musteri'));
      return row && /30/.test(row.textContent);
    }, null, { timeout: 10000 });
  });

  await test('write-off cancels orders, restores stock, refunds collections and adds only refund expense', async () => {
    const serverTime = await api('/api/system/time');
    await page.goto(`${FRONTEND_URL}/debts`, { waitUntil: 'domcontentloaded' });
    const debtRow = page.locator('tr').filter({ hasText: 'E2E Musteri' }).first();
    await debtRow.waitFor({ state: 'visible', timeout: 10000 });
    await debtRow.getByRole('button', { name: 'Kapat' }).click();
    const confirm = page.getByRole('dialog').filter({ hasText: 'borcunu kapatmak istediğinize' });
    await confirm.waitFor({ state: 'visible' });
    const confirmText = await confirm.innerText();
    assert.match(confirmText, /stoğa iade edilecek/);
    assert.match(confirmText, /tahsilatlar iade olarak işaretlenecek/);
    await confirm.getByRole('button', { name: 'Evet, Kapat' }).click();
    await waitForToast(page, 'status', 'borcu kapatıldı');
    await closeToastIfVisible(page);

    await page.waitForFunction(() => {
      const row = [...document.querySelectorAll('tr')].find((tr) => tr.textContent.includes('E2E Musteri'));
      return !row;
    }, null, { timeout: 10000 });

    const stock = await getProduct(seed.product._id);
    assert.equal(stock.stock, 10, 'Write-off teslimatta düşen 2 stoğu iade etmeli');

    const ordersPayload = await api(`/api/orders?startDate=${serverTime.date}&endDate=${serverTime.date}&page=1&limit=50`);
    const orders = Array.isArray(ordersPayload) ? ordersPayload : ordersPayload.data;
    assert.equal(orders.some((order) => order.customerName === 'E2E Musteri'), false, 'İptal edilen sipariş aktif listede olmamalı');

    const expenses = await api(`/api/expenses?startDate=${serverTime.date}&endDate=${serverTime.date}`);
    const refundExpenses = expenses.filter((expense) => expense.category === 'İade');
    assert.equal(refundExpenses.length, 1, 'Yalnızca tek iade gideri oluşmalı');
    assert.equal(refundExpenses[0].amount, 10, 'İade gideri yalnızca tahsil edilen 10 TL olmalı');
    assert.match(refundExpenses[0].title, /E2E Musteri - Tahsilat İadesi/);

    const payments = await api(`/api/payments?startDate=${serverTime.date}&endDate=${serverTime.date}`);
    const refundedPayment = payments.find((payment) => payment.amount === 10);
    assert.ok(refundedPayment, 'Tahsilat kaydı geçmişte kalmalı');
    assert.equal(refundedPayment.refunded, true);
    assert.equal(refundedPayment.writtenOff, false);
    assert.equal(String(refundedPayment.refundExpenseId), String(refundExpenses[0]._id));

    const debtors = await api('/api/debts');
    const debtList = Array.isArray(debtors) ? debtors : (debtors.data || []);
    assert.equal(debtList.some((debtor) => debtor.name === 'E2E Musteri'), false);
  });

  await test('Excel export downloads a valid xlsx file', async () => {
    await page.goto(`${FRONTEND_URL}/products`, { waitUntil: 'domcontentloaded' });
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      page.getByRole('button', { name: /Excel İndir/ }).click()
    ]);
    const suggested = download.suggestedFilename();
    assert.match(suggested, /^urunler_\d{4}-\d{2}-\d{2}\.xlsx$/);
    const filePath = path.join(TEMP_DIR, suggested);
    await download.saveAs(filePath);
    const buffer = fs.readFileSync(filePath);
    assert.ok(buffer.length > 1000, 'Excel dosyası çok küçük');
    assert.equal(buffer.subarray(0, 2).toString('utf8'), 'PK');
    await closeToastIfVisible(page);
  });

  return results;
};

const main = async () => {
  let backend;
  let vite;
  let browser;
  let exitCode = 0;

  try {
    if (!CHROME_PATH) {
      throw new Error(`Chrome bulunamadı. Kontrol edilen yollar: ${CHROME_CANDIDATES.join(', ')}`);
    }
    fs.mkdirSync(E2E_BACKUP_DIR, { recursive: true });
    resetDatabase();

    backend = startProcess('backend', process.execPath, ['server.js'], {
      cwd: BACKEND_DIR,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        MONGO_URI: E2E_MONGO_URI,
        PORT: '5001',
        TZ: 'Europe/Istanbul',
        API_KEY: E2E_API_KEY,
        BACKUP_ON_START: 'false',
        BACKUP_DIR: E2E_BACKUP_DIR,
        CORS_ORIGIN: `${FRONTEND_URL},http://localhost:5174`
      }
    });

    vite = startProcess('vite', process.execPath, [path.join(FRONTEND_DIR, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', '5174', '--strictPort', '--host', '127.0.0.1'], {
      cwd: FRONTEND_DIR,
      env: {
        ...process.env,
        VITE_API_URL: BACKEND_URL,
        VITE_API_KEY: E2E_API_KEY
      }
    });

    try {
      await waitForUrl(`${BACKEND_URL}/api/health`, 'E2E backend');
      await waitForUrl(FRONTEND_URL, 'E2E Vite');
    } catch (error) {
      throw new Error(`${error.message}\nBackend output:\n${backend.getOutput()}\nVite output:\n${vite.getOutput()}`);
    }

    const seed = await seedData();

    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: process.platform === 'linux' ? ['--no-sandbox'] : []
    });
    const context = await browser.newContext({
      acceptDownloads: true,
      timezoneId: 'Europe/Istanbul'
    });
    const page = await context.newPage();
    const browserErrors = [];
    page.on('pageerror', (error) => browserErrors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') browserErrors.push(`console: ${message.text()}`);
    });

    const results = await runTests(page, seed);
    if (browserErrors.length > 0) {
      throw new Error(`Browser errors detected:\n${browserErrors.join('\n')}`);
    }
    const failed = results.filter((result) => !result.ok);
    if (failed.length > 0) {
      throw new Error(`${failed.length} E2E test(s) failed. Screenshots: ${TEMP_DIR}`);
    }
    console.log(`\nAll ${results.length} E2E tests passed.`);
  } catch (error) {
    exitCode = 1;
    console.error(`\nE2E ERROR: ${error.message}`);
    if (backend?.getOutput()) console.error(`\nBackend output:\n${backend.getOutput()}`);
    if (vite?.getOutput()) console.error(`\nVite output:\n${vite.getOutput()}`);
    console.error(`Artifacts: ${TEMP_DIR}`);
  } finally {
    await browser?.close().catch(() => {});
    await stopProcess(vite);
    await stopProcess(backend);
    if (exitCode === 0) {
      fs.rmSync(TEMP_DIR, { recursive: true, force: true });
    }
    process.exit(exitCode);
  }
};

main();
