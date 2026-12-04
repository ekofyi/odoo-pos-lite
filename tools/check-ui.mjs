// Local UI/extension check in a separate temporary profile; no Odoo requests.
import {chromium} from '/Users/eko/proxy-research/projects/pateway/account-bot/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const extension = path.resolve('extension');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-lite-ui-'));
const context = await chromium.launchPersistentContext(profile, {
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  executablePath: '/Users/eko/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
});
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  const page = await context.newPage();
  await page.setViewportSize({width: 320, height: 240});
  const errors = []; page.on('pageerror', error => errors.push(String(error)));
  await page.goto(`chrome-extension://${id}/popup.html`);
  const toggle = page.getByRole('switch', {name: 'Mode ringan'});
  await toggle.waitFor();
  await page.waitForFunction(() => !document.getElementById('enabled').disabled);
  assert.equal(await toggle.isChecked(), true);
  const manifest = JSON.parse(fs.readFileSync(path.join(extension, 'manifest.json')));
  assert.equal(await page.locator('#version').textContent(), 'v' + manifest.version);
  assert.equal(await page.getByRole('heading', {name: 'Odoo POS Lite'}).count(), 1);
  assert.equal(await page.locator('.brand-logo').evaluate(img => img.complete && img.naturalWidth > 0), true);
  assert.equal(await page.locator('#message').isVisible(), false);
  assert.equal(await page.getByRole('link', {name: '@eco.xb'}).getAttribute('href'), 'https://www.instagram.com/eco.xb/');
  fs.mkdirSync('artifacts/raw', {recursive: true});
  await page.screenshot({path: 'artifacts/raw/popup-modern.png', fullPage: true});
  await toggle.uncheck();
  await page.waitForFunction(() => !document.getElementById('enabled').disabled);
  assert.equal((await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts())).length, 0);
  await page.reload();
  await page.waitForFunction(() => !document.getElementById('enabled').disabled);
  assert.equal(await toggle.isChecked(), false);
  await toggle.check();
  await page.waitForFunction(() => !document.getElementById('enabled').disabled);
  const scripts = await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  assert.equal(scripts.length, 1);
  assert.ok(scripts[0].js.some(name => name.endsWith('pagination.js')));
  assert.ok(scripts[0].css.some(name => name.endsWith('pos-lite.css')));

  // Test actual document_start registration against a completely local response.
  const pos = await context.newPage();
  await context.route(/^https?:\/\/(?:pos-example|another-pos)\.test\//, route => route.fulfill({contentType: 'text/html', body: '<!doctype html><html><body><div class="product-list">Local fixture</div></body></html>'}));
  await pos.goto('https://pos-example.test/pos/ui?config_id=999');
  await pos.waitForFunction(() => globalThis.__POS_LITE__ && globalThis.__POS_LITE_PAGINATION__);
  await pos.setViewportSize({width: 1200, height: 240});
  await pos.evaluate(() => {
    document.body.style.margin = '0';
    const list = document.querySelector('.product-list');
    list.textContent = 'Katalog produk'; list.style.cssText = 'padding:24px;font:600 18px system-ui;background:#f6f8f6;height:110px';
    window.fixtureState = {total: 1000001, page: 8299, busy: false};
    window.fixtureToolbar = __POS_LITE_PAGINATION__.toolbar(target => {
      window.lastTarget = target;
      fixtureState.page = typeof target === 'number' ? target : target === 'last' ? 16666 : target === 'next' ? fixtureState.page + 1 : fixtureState.page - 1;
      fixtureToolbar.update(fixtureState, 60);
    });
    list.after(fixtureToolbar.root); fixtureToolbar.update(fixtureState, 60);
  });
  await pos.evaluate(()=>{const native=document.createElement('div');native.className='search-more-button';native.textContent='Search more';document.body.append(native);});
  assert.equal(await pos.locator('.search-more-button').isVisible(),true);
  await pos.evaluate(()=>document.body.classList.add('pos-lite-paged'));
  assert.equal(await pos.locator('.search-more-button').isVisible(),false,'native search-more is hidden only with pagination');
  await pos.evaluate(()=>{document.body.classList.remove('pos-lite-paged');document.querySelector('.search-more-button').remove();});
  assert.equal(await pos.getByRole('button', {name: 'Halaman 8300', exact: true}).getAttribute('aria-current'), 'page');
  assert.ok(await pos.locator('.pl-numbers button').count() <= 7);
  await pos.screenshot({path: 'artifacts/raw/pagination-modern.png'});
  await pos.getByRole('spinbutton', {name: 'Nomor halaman'}).fill('1000');
  await pos.getByRole('button', {name: 'Pergi ke halaman'}).click();
  assert.equal(await pos.evaluate(() => window.lastTarget), 999);
  await pos.getByRole('spinbutton', {name: 'Nomor halaman'}).fill('123');
  await pos.getByRole('spinbutton', {name: 'Nomor halaman'}).press('Enter');
  assert.equal(await pos.evaluate(() => window.lastTarget), 122);
  await pos.getByRole('button', {name: 'Halaman terakhir'}).click();
  assert.equal(await pos.getByRole('button', {name: 'Berikutnya'}).isDisabled(), true);
  await pos.evaluate(() => {fixtureState.total = 0; fixtureState.page = 0; fixtureToolbar.update(fixtureState, 60);});
  assert.equal(await pos.getByRole('spinbutton', {name: 'Nomor halaman'}).isDisabled(), true);
  assert.match(await pos.locator('.pl-summary').textContent(), /Tidak ada produk/);
  await pos.evaluate(() => {fixtureState.total = 1000001; fixtureState.page = 8299; fixtureToolbar.update(fixtureState, 60);});
  await pos.setViewportSize({width: 390, height: 300});
  assert.equal(await pos.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await pos.screenshot({path: 'artifacts/raw/pagination-mobile.png'});
  for (const url of ['https://another-pos.test/pos/ui?config_id=42', 'http://pos-example.test/pos/web?config_id=7']) {
    await pos.goto(url);
    await pos.waitForFunction(() => globalThis.__POS_LITE__ && globalThis.__POS_LITE_PAGINATION__);
  }
  await pos.goto('https://another-pos.test/odoo/pos/ui?config_id=8');
  await pos.waitForFunction(() => globalThis.__POS_LITE__ && globalThis.__POS_LITE_PAGINATION__);
  await pos.goto('https://another-pos.test/pos/ui-unrelated');
  assert.equal(await pos.evaluate(() => Boolean(globalThis.__POS_LITE__)), false);
  assert.deepEqual(errors, []);
  console.log('Chrome MV3 loaded in isolated profile: default ON, popup persistence, OFF unregister/ON register, MAIN document_start + CSS injection, credit/version, page input click/Enter, last/empty controls and responsive width passed. Local fixture only; live Odoo UI not exercised.');
} finally {
  await context.close();
  fs.rmSync(profile, {recursive: true, force: true});
}
