// The Home button: on every screen below a tab's start (wiki page, editor, task, folder,
// No folder, idea, section, Not sorted, mind map, drawings, the drawing editor) it opens the
// start of the tab you're in. PC and phone (where Back is hidden but Home shows).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createMockGitHub } from './mockgithub.mjs';
async function loadPlaywright() {
  for (const base of [process.env.PLAYWRIGHT_DIR, '/opt/npm-tools/node_modules/'].filter(Boolean)) {
    try { return createRequire(base)('playwright'); } catch { /* try next */ }
  }
  return import('playwright');
}
const { chromium } = await loadPlaywright();
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const BASE = process.env.BASE || 'http://localhost:8123/';
const SHOTS = process.env.SHOTS || '/tmp/brr-shots/';
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
fs.mkdirSync(SHOTS, { recursive: true });

const gh = createMockGitHub();
const browser = await chromium.launch({ executablePath: fs.existsSync(CHROME) ? CHROME : undefined, args: ['--no-sandbox'] });
const errors = [];
const dlg = page => page.locator('dialog[open]').last();

async function device(name, opts) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts });
  await ctx.route('https://api.github.com/**', async route => {
    const r = route.request();
    await route.fulfill(gh.handle(r.method(), r.url(), await r.allHeaders(), r.postData()));
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`${name} console: ${m.text()}`); });
  await page.goto(BASE);
  await page.waitForSelector('.topbar');
  const form = page.locator('.welcome .connect-form');
  await form.locator('input[name=token]').fill('github_pat_test');
  await form.locator('input[name=device]').fill(name);
  await form.getByRole('button', { name: 'Test and save' }).click();
  await page.waitForFunction(() => !document.querySelector('.welcome'));
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  return page;
}
async function importFile(page, text) {
  await page.getByRole('button', { name: 'Settings' }).click();
  await dlg(page).getByRole('button', { name: 'Import from Claude' }).click();
  await dlg(page).locator('textarea').fill(text);
  await dlg(page).getByRole('button', { name: 'Preview changes', exact: true }).click();
  await dlg(page).locator('.import-list').waitFor();
  await dlg(page).locator('.modal-actions button.btn-primary').click();
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
}
const go = (page, hash) => page.evaluate(h => { location.hash = h; }, hash);
async function homeFrom(page, hash, expected, ready, shot) {
  await go(page, hash);
  await page.locator(ready).first().waitFor();
  const home = page.locator('.home-btn');
  assert.equal(await home.count(), 1, `one Home button on ${hash}`);
  assert.ok(await home.isVisible(), `Home shows on ${hash}`);
  if (shot) await page.screenshot({ path: SHOTS + shot });
  await home.click();
  await page.waitForFunction(e => location.hash === e, expected);
  await page.waitForFunction(() => !document.querySelector('.home-btn'), null, { timeout: 5000 })
    .catch(() => assert.fail(`no Home button on the start (${expected})`));
}

for (const [name, opts] of [
  ['PC', { viewport: { width: 1280, height: 860 } }],
  ['Phone', { viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
]) {
  const P = await device(name, opts);
  const phone = name === 'Phone';
  await importFile(P, read('starter-wiki.json'));
  await importFile(P, read('starter-tasks.json'));
  await importFile(P, read('starter-ideas.json'));

  /* Wiki */
  await homeFrom(P, '#/wiki/p/ostrich', '#/wiki', '.wiki-page', phone ? 'home-phone-wiki.png' : 'home-pc-wiki.png');
  await homeFrom(P, '#/wiki/g/mobs/neutral', '#/wiki', '.wiki-nav');
  await homeFrom(P, '#/wiki/e/ostrich', '#/wiki', '.wiki-nav');
  await homeFrom(P, '#/wiki/c/g/mobs', '#/wiki', '.wiki-nav');
  assert.equal(await P.locator('.back-btn').first().isVisible().catch(() => false), false);

  /* Tasks */
  await homeFrom(P, '#/tasks/t/t-natural-spawns', '#/tasks', '.wiki-nav', phone ? 'home-phone-task.png' : 'home-pc-task.png');
  await homeFrom(P, '#/tasks/f/f-mobs', '#/tasks', '.wiki-nav');
  await homeFrom(P, '#/tasks/f/none', '#/tasks', '.wiki-nav');

  /* Ideas: list, idea page, Not sorted, map, drawings */
  await homeFrom(P, '#/ideas/i/i-termite-nest-mechanics', '#/ideas', '.wiki-nav', phone ? 'home-phone-idea.png' : 'home-pc-idea.png');
  await homeFrom(P, '#/ideas/s/s-mobs', '#/ideas', '.wiki-nav');
  await homeFrom(P, '#/ideas/s/none', '#/ideas', '.wiki-nav');
  await homeFrom(P, '#/ideas/m/s-mobs', '#/ideas/m/all', '.mm-b');
  await homeFrom(P, '#/ideas/d/s-mobs', '#/ideas/d/all', '.wiki-nav');

  /* The drawing editor (app bar hidden): its own Home in the top bar */
  await go(P, '#/ideas/d/s-mobs');
  await P.locator('.dg-head .btn-primary', { hasText: 'New drawing' }).click();
  await dlg(P).locator('input[name=name]').fill('Home test');
  await dlg(P).getByRole('button', { name: 'Make drawing' }).click();
  await P.locator('.dr-pic').waitFor();
  const dHome = P.locator('.dr-home');
  assert.ok(await dHome.isVisible(), 'Home shows in the drawing editor');
  const box = await dHome.boundingBox();
  assert.ok(box.x + box.width <= (phone ? 384 : 1280), 'Home fits on screen');
  await P.screenshot({ path: SHOTS + (phone ? 'home-phone-drawing.png' : 'home-pc-drawing.png') });
  await dHome.click();
  await P.waitForFunction(() => location.hash === '#/ideas');
  await P.locator('h1', { hasText: 'All ideas' }).waitFor();
  assert.equal(await P.evaluate(() => document.body.classList.contains('dr-open')), false, 'the editor closed');
  assert.ok(await P.locator('.topbar').isVisible(), 'the app bar is back');
  assert.ok((await P.evaluate(() => JSON.parse(localStorage.getItem('brr.draw.tabs') || '{}').open || [])).length >= 1, 'the drawing stays open as a tab');

  // The phone's back gesture returns to the drawing
  if (phone) {
    await P.goBack();
    await P.locator('.dr-pic').waitFor();
  }
  console.log(`${name}: Home checks passed`);
}

console.log('errors:', errors.length ? errors : 'none');
assert.equal(errors.length, 0);
await browser.close();
console.log('ALL HOME CHECKS PASSED');
