import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchBrowser } from '../tools/browser.mjs';
import { root, startServer } from '../tools/serve.mjs';

let browser, server;
before(async () => {
  browser = await launchBrowser();
  server = await startServer();
});
after(async () => {
  await browser?.close();
  await server?.close();
});
const fixture = join(root, 'tests/fixtures/grid-4x4.png');
const action = (page, name) => page.locator('[data-do="' + name + '"]:visible');
const idle = (page) => page.locator('#concept-workspace[open]:not([aria-busy])').waitFor();
async function use(page, name) {
  await action(page, name).click();
  await idle(page);
}
async function open(page, url = server.url) {
  page.setDefaultTimeout(9000);
  await page.goto(url);
  await page.locator('#grid .tile').first().waitFor();
  await page.locator('#concept-nav').click();
  await idle(page);
}
async function create(page) {
  await use(page, 'new');
  await page.locator('#customTitle').fill('First issue');
  await page.locator('#customGroup').fill('Volume 1');
  await page.locator('#lines').fill('Cover\nFeature');
  await page.locator('#feed-choices input').nth(0).check();
  await page.locator('#feed-choices input').nth(2).check();
  const buffer = await readFile(fixture);
  await page
    .locator('#headshots')
    .setInputFiles(['A', 'B', 'C'].map((name) => ({ name: name + '.png', mimeType: 'image/png', buffer })));
  await use(page, 'create');
  assert.equal(
    await page.locator('#project-name').textContent(),
    'First issue',
    await page.locator('#body').textContent(),
  );
}
const cast = (page) => page.locator('.actor [data-do=replace]').allTextContents();
async function pick(page, ids) {
  for (const id of ids) {
    await page.locator('.portrait[data-id="' + id + '"]').click();
    await idle(page);
  }
}
test('concepts keep page labels and individual roles, without editing the feed, and reopen offline on a narrow screen', async (t) => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  await open(page);
  const feed = () => page.locator('#grid .tile').evaluateAll((items) => items.map((el) => el.dataset.id));
  const initial = await feed();
  await create(page);
  await pick(page, ['a1', 'a2']);
  await page.locator('[data-do=replace]').nth(1).click();
  await pick(page, ['a3']);
  assert.deepEqual(await cast(page), ['ALeft', 'CRight']);
  await use(page, 'notes');
  await page.locator('#direction').fill('Hold this pose.');
  await use(page, 'later');
  assert.equal(await page.locator('#pageHead h1').textContent(), 'Feature');
  await use(page, 'undo');
  assert.equal(await page.locator('#pageHead h1').textContent(), 'Cover');
  await use(page, 'notes');
  assert.equal(await page.locator('#direction').inputValue(), '');
  await page.locator('#direction').fill('From the right');
  await use(page, 'saveNotes');
  await use(page, 'ready');
  const [download] = await Promise.all([page.waitForEvent('download'), use(page, 'export')]);
  const buffer = await readFile(await download.path());
  await action(page, 'feed').click();
  assert.deepEqual(await feed(), initial);
  const phone = await browser.newContext({ offline: true, viewport: { width: 390, height: 844 } });
  t.after(() => phone.close());
  const copy = await phone.newPage();
  await open(copy, pathToFileURL(join(root, 'demo/index.html')).href);
  await copy.locator('#file').setInputFiles({ name: 'issue.zip', mimeType: 'application/zip', buffer });
  await use(copy, 'install');
  assert.deepEqual(await cast(copy), ['ALeft', 'CRight']);
  assert.equal(await copy.locator('#mobileSlot option').count(), 2);
  assert.equal(
    await copy.locator('#concept-workspace').evaluate((el) => el.scrollWidth <= el.clientWidth),
    true,
  );
  await use(copy, 'notes');
  assert.equal(await copy.locator('#direction').inputValue(), 'From the right');
  await copy.keyboard.press('Escape');
  const damaged = Buffer.from(buffer);
  damaged[Math.floor(buffer.length / 2)] ^= 1;
  await copy
    .locator('#file')
    .setInputFiles({ name: 'bad.zip', mimeType: 'application/zip', buffer: damaged });
  await copy.locator('#dialog-title').filter({ hasText: 'Could not finish' }).waitFor();
  assert.deepEqual(await cast(copy), ['ALeft', 'CRight']);
  await copy.reload();
  await copy.locator('#concept-nav').click();
  await use(copy, 'resume');
  assert.deepEqual(await cast(copy), ['ALeft', 'CRight']);
});
test('a stale tab cannot overwrite changes or lose unsaved direction text', async (t) => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const a = await context.newPage(),
    b = await context.newPage();
  await open(a);
  await create(a);
  await open(b);
  await use(b, 'resume');
  await pick(a, ['a1']);
  await use(b, 'notes');
  await b.locator('#direction').fill('Still editing');
  await use(b, 'saveNotes');
  assert.match(await b.locator('#save-error').textContent(), /another tab/);
  assert.equal(await b.locator('#direction').inputValue(), 'Still editing');
  await b.keyboard.press('Escape');
  await use(b, 'home');
  await use(b, 'resume');
  assert.deepEqual(await cast(b), ['ASolo']);
  await use(a, 'home');
  await use(a, 'remove-project');
  await use(a, 'delete');
  await use(b, 'brief');
  await b.locator('#brief').fill('Unsent brief');
  await use(b, 'saveBrief');
  assert.match(await b.locator('#save-error').textContent(), /missing/);
  assert.equal(await b.locator('#brief').inputValue(), 'Unsent brief');
});
